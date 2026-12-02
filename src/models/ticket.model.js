import { DataTypes, ValidationError, ValidationErrorItem } from "sequelize";
import { sequelize } from "../db/index.js";
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  TICKET_STATUS_TRANSITIONS,
  TICKET_STATUSES_NEEDING_AGENT,
  TICKET_PROGRESS_STEPS,
  TICKET_ASSIGNABLE_ROLES,
} from "../constants.js";

// A support ticket raised by a customer and worked on by one assigned agent.
//
// The model keeps itself consistent through hooks, so controllers only set what changed:
//   - assigning an agent checks they are an active agent/admin, stamps assignedAt and
//     moves an open ticket to "assigned"; unassigning moves it back to "open"
//   - status changes must follow TICKET_STATUS_TRANSITIONS, and resolvedAt/closedAt are stamped
//   - every create, status, agent and priority change writes a TicketActivity row,
//     which is the progress timeline the customer sees
// Pass who made the change as an option: ticket.update({ status: "resolved" }, { actorId: req.user.id })
// Hooks run on instance create/save/update only, not on bulk Ticket.update(...).

const fail = (path, message, value) => {
  throw new ValidationError(message, [new ValidationErrorItem(message, "Validation error", path, value)]);
};

const Ticket = sequelize.define(
  "Ticket",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    // Short sequential number for humans ("TKT-000042"); the UUID stays the API id.
    number: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      unique: true,
      allowNull: false,
    },
    ticketNumber: {
      type: DataTypes.VIRTUAL,
      get() {
        const n = this.getDataValue("number");
        return n ? `TKT-${String(n).padStart(6, "0")}` : null;
      },
    },
    title: {
      type: DataTypes.STRING(150),
      allowNull: false,
      validate: { len: { args: [5, 150], msg: "title must be 5-150 characters" } },
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: { len: { args: [10, 5000], msg: "description must be 10-5000 characters" } },
    },
    category: {
      type: DataTypes.ENUM(...TICKET_CATEGORIES),
      allowNull: false,
      defaultValue: "general",
    },
    priority: {
      type: DataTypes.ENUM(...TICKET_PRIORITIES),
      allowNull: false,
      defaultValue: "medium",
    },
    status: {
      type: DataTypes.ENUM(...TICKET_STATUSES),
      allowNull: false,
      defaultValue: "open",
    },
    customerId: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    assignedAgentId: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    assignedAt: { type: DataTypes.DATE, allowNull: true },
    resolvedAt: { type: DataTypes.DATE, allowNull: true },
    closedAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: "tickets",
    timestamps: true,
    indexes: [
      { fields: ["customerId", "status"] }, // "my tickets" for a customer
      { fields: ["assignedAgentId", "status"] }, // an agent's queue
      { fields: ["status", "priority"] }, // unassigned / triage lists
    ],
  }
);

// ---------- hook helpers ----------

const assertAssignableAgent = async (agentId, transaction) => {
  const agent = await sequelize.models.User.findByPk(agentId, { transaction });
  if (!agent || !agent.isActive || !TICKET_ASSIGNABLE_ROLES.includes(agent.role)) {
    fail("assignedAgentId", "assignedAgentId must be an active agent or admin", agentId);
  }
};

const stampStatusDates = (ticket) => {
  const now = new Date();
  if (ticket.status === "resolved") ticket.resolvedAt = now;
  if (ticket.status === "closed") ticket.closedAt = now;
  if (ticket.status === "in_progress") ticket.resolvedAt = null; // reopened
};

const writeActivities = async (ticket, options) => {
  const rows = (ticket._pendingActivities ?? []).map((a) => ({
    ...a,
    ticketId: ticket.id,
    actorId: options.actorId ?? null,
  }));
  ticket._pendingActivities = [];

  // Optional reason passed as an option, e.g. ticket.update({ status: "on_hold" }, { actorId, note: "Waiting for logs" }).
  // It goes on the most meaningful event of this save.
  if (options.note && rows.length) {
    const target =
      rows.find((r) => r.type === "status_changed") ?? rows.find((r) => r.type === "priority_changed") ?? rows[0];
    target.note = options.note;
  }

  if (rows.length) {
    await sequelize.models.TicketActivity.bulkCreate(rows, { transaction: options.transaction });
  }
};

// ---------- hooks ----------

Ticket.beforeCreate(async (ticket, options) => {
  // New tickets always start at the beginning of the workflow.
  ticket.status = "open";
  ticket.resolvedAt = null;
  ticket.closedAt = null;

  ticket._pendingActivities = [{ type: "created", toValue: "open" }];

  if (ticket.assignedAgentId) {
    await assertAssignableAgent(ticket.assignedAgentId, options.transaction);
    ticket.status = "assigned";
    ticket.assignedAt = new Date();
    ticket._pendingActivities.push(
      { type: "assigned", toValue: ticket.assignedAgentId },
      { type: "status_changed", fromValue: "open", toValue: "assigned" }
    );
  }
});

Ticket.beforeUpdate(async (ticket, options) => {
  const fromStatus = ticket.previous("status");
  const fromAgent = ticket.previous("assignedAgentId");
  const fromPriority = ticket.previous("priority");
  const activities = [];

  if (fromStatus === "closed") fail("status", "Closed tickets cannot be changed", fromStatus);

  // 1. Agent assignment (may move status open <-> assigned).
  let effectiveFrom = fromStatus;
  if (ticket.changed("assignedAgentId")) {
    if (ticket.assignedAgentId) {
      await assertAssignableAgent(ticket.assignedAgentId, options.transaction);
      ticket.assignedAt = new Date();
      activities.push({ type: "assigned", fromValue: fromAgent, toValue: ticket.assignedAgentId });
      if (fromStatus === "open") {
        effectiveFrom = "assigned";
        if (!ticket.changed("status")) ticket.status = "assigned";
      }
    } else {
      ticket.assignedAt = null;
      activities.push({ type: "unassigned", fromValue: fromAgent });
      // An unassigned ticket goes back to the queue unless it is being finished or closed.
      if (["assigned", "in_progress", "on_hold"].includes(fromStatus) && !ticket.changed("status")) {
        ticket.status = "open";
        effectiveFrom = "open";
      }
    }
  }

  // 2. Status change requested by a person must follow the workflow.
  if (ticket.status !== effectiveFrom) {
    const allowed = TICKET_STATUS_TRANSITIONS[effectiveFrom] ?? [];
    const isAutoUnassign = ticket.status === "open" && !ticket.assignedAgentId;
    if (!allowed.includes(ticket.status) && !isAutoUnassign) {
      fail("status", `Cannot change status from ${effectiveFrom} to ${ticket.status}`, ticket.status);
    }
  }

  if (TICKET_STATUSES_NEEDING_AGENT.includes(ticket.status) && !ticket.assignedAgentId) {
    fail("status", `A ticket must have an assigned agent to be ${ticket.status}`, ticket.status);
  }

  if (ticket.status !== fromStatus) {
    stampStatusDates(ticket);
    activities.push({ type: "status_changed", fromValue: fromStatus, toValue: ticket.status });
  }

  if (ticket.changed("priority")) {
    activities.push({ type: "priority_changed", fromValue: fromPriority, toValue: ticket.priority });
  }

  ticket._pendingActivities = activities;
});

Ticket.afterCreate(writeActivities);
Ticket.afterUpdate(writeActivities);

// ---------- instance methods ----------

Ticket.prototype.canTransitionTo = function (status) {
  return (TICKET_STATUS_TRANSITIONS[this.status] ?? []).includes(status);
};

// What the customer's "track my ticket" screen needs: where the ticket is in the
// workflow, who is handling it, and a single timeline of events and replies.
// Internal (agent-only) notes are left out unless includeInternal is true.
Ticket.prototype.getProgress = async function ({ includeInternal = false, transaction } = {}) {
  const { User, TicketActivity, TicketComment } = sequelize.models;
  const person = { model: User, attributes: ["id", "fullName", "avatar", "role"] };

  // Sequential on purpose: queries inside one transaction share a connection,
  // and pg does not allow overlapping queries on a single connection.
  const activities = await TicketActivity.findAll({
    where: { ticketId: this.id },
    include: [{ ...person, as: "actor" }],
    order: [["createdAt", "ASC"]],
    transaction,
  });
  const comments = await TicketComment.findAll({
    where: { ticketId: this.id, ...(includeInternal ? {} : { isInternal: false }) },
    include: [{ ...person, as: "author" }],
    order: [["createdAt", "ASC"]],
    transaction,
  });

  // assigned/unassigned activities store agent ids; show names instead.
  const agentIds = new Set(
    activities
      .filter((a) => a.type === "assigned" || a.type === "unassigned")
      .flatMap((a) => [a.fromValue, a.toValue])
      .filter(Boolean)
  );
  if (this.assignedAgentId) agentIds.add(this.assignedAgentId);
  const agents = agentIds.size
    ? await User.findAll({ where: { id: [...agentIds] }, attributes: person.attributes, transaction })
    : [];
  const agentById = new Map(agents.map((u) => [u.id, u]));
  const nameOf = (id) => (id ? agentById.get(id)?.fullName ?? "Former agent" : null);

  const stepStatus = this.status === "on_hold" ? "in_progress" : this.status;
  const currentStep = TICKET_PROGRESS_STEPS.indexOf(stepStatus);

  const timeline = [
    ...activities.map((a) => {
      const entry = { kind: "activity", at: a.createdAt, ...a.toJSON() };
      if (a.type === "assigned" || a.type === "unassigned") {
        entry.fromLabel = nameOf(a.fromValue);
        entry.toLabel = nameOf(a.toValue);
      }
      return entry;
    }),
    ...comments.map((c) => ({ kind: "comment", at: c.createdAt, ...c.toJSON() })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));

  const agent = this.assignedAgentId ? agentById.get(this.assignedAgentId) ?? null : null;

  return {
    ticket: this.toJSON(),
    assignedAgent: agent,
    progress: {
      steps: TICKET_PROGRESS_STEPS,
      currentStep, // index into steps
      percent: Math.round((currentStep / (TICKET_PROGRESS_STEPS.length - 1)) * 100),
      onHold: this.status === "on_hold",
    },
    timeline,
  };
};

export { Ticket };
