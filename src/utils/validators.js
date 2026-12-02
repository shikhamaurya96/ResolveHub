import {
  PASSWORD_MIN_LENGTH,
  USER_ROLES,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  PERMISSION_KEYS,
} from "../constants.js";

// Each rule returns { value } (the cleaned value) or { error } (a message).

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_REGEX = /^\+?[0-9][0-9\s-]{6,19}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const isString = (v) => typeof v === "string";

export const rules = {
  fullName: (v) => {
    if (!isString(v)) return { error: "must be a string" };
    const value = v.trim().replace(/\s+/g, " ");
    if (value.length < 2 || value.length > 100) return { error: "must be 2-100 characters" };
    return { value };
  },

  email: (v) => {
    if (!isString(v)) return { error: "must be a string" };
    const value = v.trim().toLowerCase();
    if (value.length > 255 || !EMAIL_REGEX.test(value)) return { error: "must be a valid email address" };
    return { value };
  },

  // For passwords being set: length limits plus at least one letter and one digit.
  // bcrypt only uses the first 72 bytes, so longer passwords are rejected rather than silently truncated.
  newPassword: (v) => {
    if (!isString(v)) return { error: "must be a string" };
    if (v.length < PASSWORD_MIN_LENGTH) return { error: `must be at least ${PASSWORD_MIN_LENGTH} characters` };
    if (Buffer.byteLength(v, "utf8") > 72) return { error: "must be at most 72 bytes" };
    if (!/[A-Za-z]/.test(v) || !/[0-9]/.test(v)) return { error: "must contain at least one letter and one number" };
    return { value: v };
  },

  // For passwords being checked (login, old password): just a non-empty string.
  anyPassword: (v) => {
    if (!isString(v) || v.length === 0) return { error: "is required" };
    return { value: v };
  },

  phone: (v) => {
    if (v === null) return { value: null };
    if (!isString(v)) return { error: "must be a string or null" };
    const value = v.trim();
    if (!PHONE_REGEX.test(value)) return { error: "must be a valid phone number" };
    return { value };
  },

  role: (v) => (USER_ROLES.includes(v) ? { value: v } : { error: `must be one of: ${USER_ROLES.join(", ")}` }),

  isActive: (v) => (typeof v === "boolean" ? { value: v } : { error: "must be true or false" }),
};

export const isUUID = (v) => isString(v) && UUID_REGEX.test(v);

// ---------- rule builders (used by the ticket schemas) ----------

const text = (min, max) => (v) => {
  if (!isString(v)) return { error: "must be a string" };
  const value = v.trim();
  if (value.length < min || value.length > max) return { error: `must be ${min}-${max} characters` };
  return { value };
};

const oneOf = (list) => (v) =>
  list.includes(v) ? { value: v } : { error: `must be one of: ${list.join(", ")}` };

const boolean = (v) => (typeof v === "boolean" ? { value: v } : { error: "must be true or false" });

const uuid = (v) => (isUUID(v) ? { value: v.toLowerCase() } : { error: "must be a UUID" });

const uuidOrNull = (v) => (v === null ? { value: null } : uuid(v));

// Query-string numbers arrive as strings.
const intBetween = (min, max) => (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? { value: n } : { error: `must be a whole number from ${min} to ${max}` };
};

// An array of values from `list`; duplicates are dropped. An empty array is allowed.
const listOf = (list) => (v) => {
  if (!Array.isArray(v)) return { error: "must be an array" };
  const unknown = v.filter((item) => !list.includes(item));
  if (unknown.length) return { error: `unknown value(s): ${unknown.map(String).join(", ")}` };
  return { value: [...new Set(v)] };
};

export const ticketRules = {
  title: text(5, 150),
  description: text(10, 5000),
  category: oneOf(TICKET_CATEGORIES),
  priority: oneOf(TICKET_PRIORITIES),
  status: oneOf(TICKET_STATUSES),
  note: text(1, 1000),
  commentBody: text(1, 5000),
  view: oneOf(["mine", "unassigned", "all"]),
};

// Schemas map a body field to { rule, required }.
// `minFields` makes PATCH bodies with nothing to update a 400.
export const schemas = {
  signup: {
    fields: {
      fullName: { rule: rules.fullName, required: true },
      email: { rule: rules.email, required: true },
      password: { rule: rules.newPassword, required: true },
      phone: { rule: rules.phone },
    },
  },
  login: {
    fields: {
      email: { rule: rules.email, required: true },
      password: { rule: rules.anyPassword, required: true },
    },
  },
  changePassword: {
    fields: {
      oldPassword: { rule: rules.anyPassword, required: true },
      newPassword: { rule: rules.newPassword, required: true },
    },
  },
  updateProfile: {
    minFields: 1,
    fields: {
      fullName: { rule: rules.fullName },
      phone: { rule: rules.phone },
    },
  },
  adminUpdateUser: {
    minFields: 1,
    fields: {
      fullName: { rule: rules.fullName },
      email: { rule: rules.email },
      phone: { rule: rules.phone },
      role: { rule: rules.role },
      isActive: { rule: rules.isActive },
    },
  },

  // ---------- tickets ----------
  createTicket: {
    fields: {
      title: { rule: ticketRules.title, required: true },
      description: { rule: ticketRules.description, required: true },
      category: { rule: ticketRules.category },
      priority: { rule: ticketRules.priority },
    },
  },
  updateTicket: {
    minFields: 1,
    fields: {
      title: { rule: ticketRules.title },
      description: { rule: ticketRules.description },
      category: { rule: ticketRules.category },
    },
  },
  assignTicket: {
    fields: {
      agentId: { rule: uuidOrNull, required: true }, // null = unassign
    },
  },
  changeTicketStatus: {
    fields: {
      status: { rule: ticketRules.status, required: true },
      note: { rule: ticketRules.note },
    },
  },
  changeTicketPriority: {
    fields: {
      priority: { rule: ticketRules.priority, required: true },
      note: { rule: ticketRules.note },
    },
  },
  addTicketComment: {
    fields: {
      body: { rule: ticketRules.commentBody, required: true },
      isInternal: { rule: boolean },
    },
  },
  // ---------- permissions ----------
  setRolePermissions: {
    fields: {
      permissions: { rule: listOf(PERMISSION_KEYS), required: true }, // the role's full new list
    },
  },

  // Query string for GET /tickets
  listTickets: {
    fields: {
      status: { rule: ticketRules.status },
      priority: { rule: ticketRules.priority },
      category: { rule: ticketRules.category },
      view: { rule: ticketRules.view },
      assignedAgentId: { rule: uuid },
      page: { rule: intBetween(1, 10000) },
      limit: { rule: intBetween(1, 100) },
    },
  },
};
