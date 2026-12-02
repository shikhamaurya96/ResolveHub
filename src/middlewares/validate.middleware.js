import { ApiError } from "../utils/ApiError.js";

// Checks an object (body or query string) against a schema from utils/validators.js.
// Unknown fields are rejected (not silently dropped) so a client trying to set
// e.g. `role` or `password` through the wrong endpoint gets a clear 400.
const check = (input, schema) => {
  const errors = [];
  const data = {};

  for (const key of Object.keys(input)) {
    if (!schema.fields[key]) errors.push({ field: key, message: "is not an allowed field" });
  }

  for (const [field, { rule, required }] of Object.entries(schema.fields)) {
    const raw = input[field];
    if (raw === undefined || raw === "") {
      if (required) errors.push({ field, message: "is required" });
      continue;
    }
    const { value, error } = rule(raw);
    if (error) errors.push({ field, message: error });
    else data[field] = value;
  }

  if (!errors.length && schema.minFields && Object.keys(data).length < schema.minFields) {
    errors.push({
      field: null,
      message: `Provide at least one of: ${Object.keys(schema.fields).join(", ")}`,
    });
  }

  return { data, errors };
};

// Cleaned body ends up in req.validated.
const validateBody = (schema) => (req, res, next) => {
  const body = req.body ?? {};
  if (typeof body !== "object" || Array.isArray(body)) {
    return next(new ApiError(400, "Request body must be a JSON object"));
  }
  const { data, errors } = check(body, schema);
  if (errors.length) return next(new ApiError(400, "Validation failed", errors));
  req.validated = data;
  next();
};

// Cleaned query string ends up in req.validatedQuery (Express 5's req.query is read-only).
const validateQuery = (schema) => (req, res, next) => {
  const { data, errors } = check(req.query ?? {}, schema);
  if (errors.length) return next(new ApiError(400, "Invalid query parameters", errors));
  req.validatedQuery = data;
  next();
};

export { validateBody, validateQuery };
