import { DataTypes, ValidationError, ValidationErrorItem } from "sequelize";
import { sequelize } from "../db/index.js";

// A reply on a ticket: the conversation between the customer and the support team.
// isInternal = true marks an agent-only note that customers never see.
const TicketComment = sequelize.define(
  "TicketComment",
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
    authorId: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    body: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: { len: { args: [1, 5000], msg: "body must be 1-5000 characters" } },
    },
    isInternal: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
  },
  {
    tableName: "ticket_comments",
    timestamps: true,
    indexes: [{ fields: ["ticketId", "createdAt"] }],
  }
);

// Customers cannot write internal notes, and nobody can reply on a closed ticket.
TicketComment.beforeCreate(async (comment, options) => {
  const { User, Ticket } = sequelize.models;
  // Sequential: inside a transaction both queries share one connection.
  const author = await User.findByPk(comment.authorId, { transaction: options.transaction });
  const ticket = await Ticket.findByPk(comment.ticketId, { transaction: options.transaction });

  const fail = (path, message) => {
    throw new ValidationError(message, [new ValidationErrorItem(message, "Validation error", path, null)]);
  };

  if (!author) fail("authorId", "authorId must be an existing user");
  if (!ticket) fail("ticketId", "ticketId must be an existing ticket");
  if (comment.isInternal && author.role === "customer") fail("isInternal", "Customers cannot add internal notes");
  if (ticket.status === "closed") fail("ticketId", "Closed tickets cannot receive new comments");
});

export { TicketComment };
