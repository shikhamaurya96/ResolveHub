export const API_PREFIX = "/api/v1";

export const USER_ROLES = ["customer", "agent", "admin"];

export const PASSWORD_MIN_LENGTH = 8;

export const ACCESS_TOKEN_COOKIE = "accessToken";

// ---------- Tickets ----------

export const TICKET_CATEGORIES = ["general", "billing", "technical", "account", "feature_request"];

export const TICKET_PRIORITIES = ["low", "medium", "high", "urgent"];

export const TICKET_STATUSES = ["open", "assigned", "in_progress", "on_hold", "resolved", "closed"];

// Which status a ticket may move to next, when a person changes it.
// Assigning or unassigning an agent moves open <-> assigned automatically (see ticket.model.js).
export const TICKET_STATUS_TRANSITIONS = {
  open: ["assigned", "closed"],
  assigned: ["in_progress", "on_hold", "resolved", "closed"],
  in_progress: ["on_hold", "resolved", "closed"],
  on_hold: ["in_progress", "resolved", "closed"],
  resolved: ["closed", "in_progress"], // in_progress = reopened because the fix didn't work
  closed: [], // final
};

// Statuses that only make sense while an agent is handling the ticket.
export const TICKET_STATUSES_NEEDING_AGENT = ["assigned", "in_progress", "on_hold", "resolved"];

// The progress bar a customer sees. on_hold is shown on the in_progress step.
export const TICKET_PROGRESS_STEPS = ["open", "assigned", "in_progress", "resolved", "closed"];

// Roles that can be assigned tickets.
export const TICKET_ASSIGNABLE_ROLES = ["agent", "admin"];

export const TICKET_ACTIVITY_TYPES = ["created", "status_changed", "assigned", "unassigned", "priority_changed"];

// ---------- Permissions ----------
// Every action that is checked before it runs. On startup these are written to the
// `permissions` table, and each one's defaultRoles go into `role_permissions` the first
// time it appears. After that, an admin can change which role has which permission
// through the API (PUT /api/v1/permissions/roles/:role).
//
// Scopes: "own" = tickets the user raised, "assigned" = tickets assigned to the user,
// "all" = every ticket. staffOnly permissions can never be given to the customer role.
export const PERMISSIONS = [
  // Customers
  { key: "ticket.create", description: "Raise a ticket", defaultRoles: ["customer"] },
  { key: "ticket.read.own", description: "View tickets you raised and track their progress", defaultRoles: ["customer"] },
  { key: "ticket.update.own", description: "Edit the title, description or category of your ticket while it is open", defaultRoles: ["customer"] },
  { key: "ticket.close.own", description: "Close your ticket, or reopen it once it is resolved", defaultRoles: ["customer"] },
  { key: "ticket.comment.own", description: "Reply on tickets you raised", defaultRoles: ["customer"] },

  // Agents: only tickets assigned to them
  { key: "ticket.read.assigned", description: "View tickets assigned to you", defaultRoles: ["agent"], staffOnly: true },
  { key: "ticket.status.assigned", description: "Change the status of tickets assigned to you", defaultRoles: ["agent"], staffOnly: true },
  { key: "ticket.priority.assigned", description: "Change the priority of tickets assigned to you", defaultRoles: ["agent"], staffOnly: true },
  { key: "ticket.comment.assigned", description: "Reply on tickets assigned to you", defaultRoles: ["agent"], staffOnly: true },
  { key: "ticket.internal_notes", description: "Read and write internal notes that customers never see", defaultRoles: ["agent", "admin"], staffOnly: true },

  // Admins: every ticket
  { key: "ticket.read.all", description: "View every ticket, including unassigned ones", defaultRoles: ["admin"], staffOnly: true },
  { key: "ticket.assign", description: "Assign tickets to agents, reassign or unassign them", defaultRoles: ["admin"], staffOnly: true },
  { key: "ticket.status.all", description: "Change the status of any ticket", defaultRoles: ["admin"], staffOnly: true },
  { key: "ticket.priority.all", description: "Change the priority of any ticket", defaultRoles: ["admin"], staffOnly: true },
  { key: "ticket.comment.all", description: "Reply on any ticket", defaultRoles: ["admin"], staffOnly: true },
  { key: "user.manage", description: "Update any user's details, role or active status", defaultRoles: ["admin"], staffOnly: true },
  { key: "permission.manage", description: "View and change which role has which permission", defaultRoles: ["admin"], staffOnly: true },
];

export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);

// The admin role always keeps this, so nobody can lock everyone out of permission management.
export const LOCKED_ADMIN_PERMISSION = "permission.manage";

// ---------- Background jobs (BullMQ + Redis) ----------

// All of this app's BullMQ keys in Redis start with this, so a Redis shared with other apps stays tidy.
export const QUEUE_PREFIX = "resolvehub";

export const EMAIL_QUEUE = "email";

export const EMAIL_JOBS = {
  TICKET_ASSIGNED: "ticket-assigned",
};
