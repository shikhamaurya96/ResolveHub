import { DataTypes } from "sequelize";
import { sequelize } from "../db/index.js";
import { TICKET_ACTIVITY_TYPES } from "../constants.js";

// One event in a ticket's history (created, status changed, agent assigned, ...).
// Written automatically by the Ticket hooks and never edited, so it is a reliable
// audit trail and the "progress" timeline shown to the customer.
const TicketActivity = sequelize.define(
  "TicketActivity",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    ticketId: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    // Who did it; null for system actions or if that user was later removed.
    actorId: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    type: {
      type: DataTypes.ENUM(...TICKET_ACTIVITY_TYPES),
      allowNull: false,
    },
    // Old and new value for changes, e.g. status "open" -> "assigned", or agent ids.
    fromValue: { type: DataTypes.STRING, allowNull: true },
    toValue: { type: DataTypes.STRING, allowNull: true },
    note: { type: DataTypes.TEXT, allowNull: true },
  },
  {
    tableName: "ticket_activities",
    timestamps: true,
    updatedAt: false, // append-only
    indexes: [{ fields: ["ticketId", "createdAt"] }],
  }
);

export { TicketActivity };
