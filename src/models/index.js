// Imports every model and wires up the associations between them.
// Import models from here (not from the individual files) so associations always exist.
import { User } from "./user.model.js";
import { Ticket } from "./ticket.model.js";
import { TicketActivity } from "./ticketActivity.model.js";
import { TicketComment } from "./ticketComment.model.js";
import { Permission } from "./permission.model.js";
import { RolePermission } from "./rolePermission.model.js";

// A customer raises many tickets. Customers are deactivated rather than deleted,
// so deleting a user who still has tickets is blocked (RESTRICT) to keep history intact.
User.hasMany(Ticket, { as: "raisedTickets", foreignKey: "customerId", onDelete: "RESTRICT" });
Ticket.belongsTo(User, { as: "customer", foreignKey: "customerId", onDelete: "RESTRICT" });

// An agent is assigned many tickets. If the agent is removed, their tickets go back unassigned.
User.hasMany(Ticket, { as: "assignedTickets", foreignKey: "assignedAgentId", onDelete: "SET NULL" });
Ticket.belongsTo(User, { as: "assignedAgent", foreignKey: "assignedAgentId", onDelete: "SET NULL" });

// Timeline of events; goes away with its ticket.
Ticket.hasMany(TicketActivity, { as: "activities", foreignKey: "ticketId", onDelete: "CASCADE" });
TicketActivity.belongsTo(Ticket, { as: "ticket", foreignKey: "ticketId", onDelete: "CASCADE" });
TicketActivity.belongsTo(User, { as: "actor", foreignKey: "actorId", onDelete: "SET NULL" });

// Conversation; goes away with its ticket.
Ticket.hasMany(TicketComment, { as: "comments", foreignKey: "ticketId", onDelete: "CASCADE" });
TicketComment.belongsTo(Ticket, { as: "ticket", foreignKey: "ticketId", onDelete: "CASCADE" });
TicketComment.belongsTo(User, { as: "author", foreignKey: "authorId", onDelete: "RESTRICT" });
User.hasMany(TicketComment, { as: "comments", foreignKey: "authorId", onDelete: "RESTRICT" });

// Role -> permission grants. Removing a permission removes its grants.
Permission.hasMany(RolePermission, { as: "grants", foreignKey: "permissionKey", onDelete: "CASCADE" });
RolePermission.belongsTo(Permission, { as: "permission", foreignKey: "permissionKey", onDelete: "CASCADE" });
RolePermission.belongsTo(User, { as: "grantedBy", foreignKey: "grantedById", onDelete: "SET NULL" });

export { User, Ticket, TicketActivity, TicketComment, Permission, RolePermission };
