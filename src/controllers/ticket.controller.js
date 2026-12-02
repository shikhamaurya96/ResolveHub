import { Op } from "sequelize";
import { sequelize } from "../db/index.js";
import { Ticket, TicketComment, User } from "../models/index.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { isUUID } from "../utils/validators.js";
import { queueTicketAssignedEmail } from "../queues/email.queue.js";

// Who can do what is decided by permissions (constants.js PERMISSIONS, stored in
// role_permissions and editable by admins). Routes check that the role has the permission
// at all; this file checks which tickets it covers:
//   *.own      -> tickets the user raised
//   *.assigned -> tickets assigned to the user
//   *.all      -> every ticket
// By default: customers raise, edit, close and reply on their own tickets; agents work on
// tickets assigned to them; only admins see every ticket and assign tickets to agents.
//
// Workflow rules (allowed status moves, agent required, timestamps, activity log) live in
// the Ticket model hooks; this file only decides *who* may ask for a change.

const CUSTOMER_FIELDS = ["id", "fullName", "email", "avatar"];
const AGENT_FIELDS = ["id", "fullName", "avatar"];

const includePeople = [
  { model: User, as: "customer", attributes: CUSTOMER_FIELDS },
  { model: User, as: "assignedAgent", attributes: AGENT_FIELDS },
];

const isOwner = (req, ticket) => ticket.customerId === req.user.id;
const isAssignee = (req, ticket) => ticket.assignedAgentId === req.user.id;

// `action` is a permission prefix such as "ticket.status": allowed with "<action>.all",
// or with "<action>.assigned" on a ticket assigned to the user.
const canOnTicket = (req, ticket, action) =>
  req.can(`${action}.all`) || (req.can(`${action}.assigned`) && isAssignee(req, ticket));

const canView = (req, ticket) =>
  req.can("ticket.read.all") ||
  (req.can("ticket.read.assigned") && isAssignee(req, ticket)) ||
  (req.can("ticket.read.own") && isOwner(req, ticket));

// canAccess: lets an action that has its own permission (assigning) reach tickets the user can't otherwise view.
const findTicketFor = async (req, id, { transaction, lock, canAccess = false } = {}) => {
  if (!isUUID(id)) throw new ApiError(400, "Invalid ticket id", [{ field: "id", message: "must be a UUID" }]);
  const ticket = await Ticket.findByPk(id, { transaction, lock });
  if (!ticket) throw new ApiError(404, "Ticket not found");
  if (!canAccess && !canView(req, ticket)) {
    // Agents are staff, so tell them why (e.g. an admin reassigned it).
    if (req.can("ticket.read.assigned")) throw new ApiError(403, "This ticket is not assigned to you");
    // Customers get a 404, so other customers' ticket ids are never confirmed.
    throw new ApiError(404, "Ticket not found");
  }
  return ticket;
};

// Runs a change inside a transaction with the ticket row locked (SELECT ... FOR UPDATE),
// so two changes to the same ticket can't overlap, and the ticket and its activity rows are saved together.
const withLockedTicket = (req, change, { canAccess } = {}) =>
  sequelize.transaction(async (transaction) => {
    const ticket = await findTicketFor(req, req.params.id, { transaction, lock: transaction.LOCK.UPDATE, canAccess });
    return change(ticket, transaction);
  });

const sendTicket = async (res, statusCode, ticketId, message) => {
  const ticket = await Ticket.findByPk(ticketId, { include: includePeople });
  return res.status(statusCode).json(new ApiResponse(statusCode, { ticket }, message));
};

// POST /api/v1/tickets  (customer)
const createTicket = asyncHandler(async (req, res) => {
  const ticket = await sequelize.transaction((transaction) =>
    Ticket.create({ ...req.validated, customerId: req.user.id }, { transaction, actorId: req.user.id })
  );
  return sendTicket(res, 201, ticket.id, "Ticket raised successfully");
});

// GET /api/v1/tickets?status=&priority=&category=&view=&assignedAgentId=&page=&limit=
// With ticket.read.all (admins): view=all (default), mine or unassigned; assignedAgentId with view=all.
// Otherwise: the tickets the user may see: assigned to them (ticket.read.assigned)
// and/or raised by them (ticket.read.own). view=mine narrows it to the assigned ones.
const listTickets = asyncHandler(async (req, res) => {
  const { status, priority, category, view, assignedAgentId, page = 1, limit = 20 } = req.validatedQuery;
  const user = req.user;
  const where = {};
  if (status) where.status = status;
  if (priority) where.priority = priority;
  if (category) where.category = category;

  if (req.can("ticket.read.all")) {
    const effectiveView = view ?? "all";
    if (effectiveView === "mine") where.assignedAgentId = user.id;
    if (effectiveView === "unassigned") where.assignedAgentId = null;
    if (assignedAgentId) {
      if (effectiveView !== "all") throw new ApiError(400, "Use assignedAgentId only with view=all");
      where.assignedAgentId = assignedAgentId;
    }
  } else {
    if (view === "all" || view === "unassigned" || assignedAgentId) {
      throw new ApiError(403, "You can only list tickets you raised or that are assigned to you");
    }
    const scopes = [];
    if (req.can("ticket.read.assigned")) scopes.push({ assignedAgentId: user.id });
    if (req.can("ticket.read.own") && view !== "mine") scopes.push({ customerId: user.id });
    if (!scopes.length) throw new ApiError(403, "You can only list tickets you raised or that are assigned to you");
    Object.assign(where, scopes.length === 1 ? scopes[0] : { [Op.or]: scopes });
  }

  const { rows, count } = await Ticket.findAndCountAll({
    where,
    include: includePeople,
    order: [["createdAt", "DESC"]],
    limit,
    offset: (page - 1) * limit,
  });

  return res.status(200).json(
    new ApiResponse(
      200,
      { tickets: rows, pagination: { page, limit, total: count, totalPages: Math.ceil(count / limit) } },
      "Tickets fetched successfully"
    )
  );
});

// GET /api/v1/tickets/:id
const getTicket = asyncHandler(async (req, res) => {
  const ticket = await findTicketFor(req, req.params.id);
  return sendTicket(res, 200, ticket.id, "Ticket fetched successfully");
});

// GET /api/v1/tickets/:id/progress
// Progress bar + one timeline of events and replies. Internal notes only with ticket.internal_notes.
const getTicketProgress = asyncHandler(async (req, res) => {
  const ticket = await findTicketFor(req, req.params.id);
  const progress = await ticket.getProgress({ includeInternal: req.can("ticket.internal_notes") });
  return res.status(200).json(new ApiResponse(200, progress, "Ticket progress fetched successfully"));
});

// PATCH /api/v1/tickets/:id  (ticket.update.own: the person who raised it, only while it is still open)
const updateTicket = asyncHandler(async (req, res) => {
  const ticket = await withLockedTicket(req, async (ticket, transaction) => {
    if (!isOwner(req, ticket)) throw new ApiError(403, "You can only edit tickets you raised");
    if (ticket.status !== "open") {
      throw new ApiError(409, "A ticket can only be edited while it is open");
    }
    return ticket.update(req.validated, { transaction, actorId: req.user.id });
  });
  return sendTicket(res, 200, ticket.id, "Ticket updated successfully");
});

// PATCH /api/v1/tickets/:id/assign  { agentId }  (ticket.assign: admins by default)
// agentId: an active agent (or admin) to assign or reassign to; null unassigns.
// The model checks the assignee and moves the status (open <-> assigned).
// The new agent is emailed in the background (BullMQ + Resend); see queues/email.queue.js.
const assignTicket = asyncHandler(async (req, res) => {
  const { agentId } = req.validated;

  const ticket = await withLockedTicket(req, async (ticket, transaction) => {
    if (agentId === ticket.assignedAgentId) {
      throw new ApiError(409, agentId ? "Ticket is already assigned to this agent" : "Ticket is already unassigned");
    }
    return ticket.update({ assignedAgentId: agentId }, { transaction, actorId: req.user.id });
  }, { canAccess: true }); // ticket.assign (checked by the route) covers every ticket

  // Queued only now, after the commit: the worker must find the saved assignment,
  // and a rolled-back assignment must never send an email. No email when you assign yourself.
  // Not awaited: the assignment is already saved, so the response doesn't wait on Redis,
  // and a Redis problem only costs the notification.
  if (agentId && agentId !== req.user.id) {
    queueTicketAssignedEmail({
      ticketId: ticket.id,
      agentId,
      assignedAt: ticket.assignedAt,
      assignedById: req.user.id,
    }).catch((err) => {
      console.error(`Could not queue the assignment email for ticket ${ticket.id}: ${err.message}`);
    });
  }

  const message = agentId ? "Ticket assigned successfully" : "Ticket unassigned successfully";
  return sendTicket(res, 200, ticket.id, message);
});

// PATCH /api/v1/tickets/:id/status  { status, note? }
// ticket.status.assigned / ticket.status.all: any move the workflow allows.
// ticket.close.own: the person who raised it may close it, or reopen a resolved one (status: "in_progress").
const changeTicketStatus = asyncHandler(async (req, res) => {
  const { status, note } = req.validated;
  const user = req.user;

  const ticket = await withLockedTicket(req, async (ticket, transaction) => {
    if (!canOnTicket(req, ticket, "ticket.status")) {
      if (!(req.can("ticket.close.own") && isOwner(req, ticket))) {
        throw new ApiError(403, "Only the assigned agent or an admin can change this ticket's status");
      }
      const closing = status === "closed";
      const reopening = status === "in_progress" && ticket.status === "resolved";
      if (!closing && !reopening) {
        throw new ApiError(403, "You can only close your ticket or reopen it once it is resolved");
      }
    }
    if (status === ticket.status) throw new ApiError(409, `Ticket is already ${status}`);
    return ticket.update({ status }, { transaction, actorId: user.id, note });
  });

  return sendTicket(res, 200, ticket.id, "Ticket status updated successfully");
});

// PATCH /api/v1/tickets/:id/priority  { priority, note? }  (ticket.priority.assigned / ticket.priority.all)
const changeTicketPriority = asyncHandler(async (req, res) => {
  const { priority, note } = req.validated;

  const ticket = await withLockedTicket(req, async (ticket, transaction) => {
    if (!canOnTicket(req, ticket, "ticket.priority")) {
      throw new ApiError(403, "Only the assigned agent or an admin can change this ticket's priority");
    }
    if (priority === ticket.priority) throw new ApiError(409, `Ticket priority is already ${priority}`);
    return ticket.update({ priority }, { transaction, actorId: req.user.id, note });
  });

  return sendTicket(res, 200, ticket.id, "Ticket priority updated successfully");
});

// POST /api/v1/tickets/:id/comments  { body, isInternal? }
// Replies: ticket.comment.own (tickets you raised), .assigned or .all.
// Internal notes also need ticket.internal_notes.
const addComment = asyncHandler(async (req, res) => {
  const { body, isInternal = false } = req.validated;
  const user = req.user;

  const comment = await sequelize.transaction(async (transaction) => {
    const ticket = await findTicketFor(req, req.params.id, { transaction });
    const canReply = canOnTicket(req, ticket, "ticket.comment") || (req.can("ticket.comment.own") && isOwner(req, ticket));
    if (!canReply) throw new ApiError(403, "Only the assigned agent or an admin can reply on this ticket");
    if (isInternal && !req.can("ticket.internal_notes")) {
      throw new ApiError(403, "You don't have permission to add internal notes");
    }
    return TicketComment.create({ ticketId: ticket.id, authorId: user.id, body, isInternal }, { transaction });
  });

  const saved = await TicketComment.findByPk(comment.id, {
    include: [{ model: User, as: "author", attributes: ["id", "fullName", "avatar", "role"] }],
  });
  return res.status(201).json(new ApiResponse(201, { comment: saved }, "Comment added successfully"));
});

export {
  createTicket,
  listTickets,
  getTicket,
  getTicketProgress,
  updateTicket,
  assignTicket,
  changeTicketStatus,
  changeTicketPriority,
  addComment,
};
