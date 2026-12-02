import multer from "multer";
import { UniqueConstraintError, ValidationError } from "sequelize";
import { ApiError } from "../utils/ApiError.js";
import { removeLocalFile } from "../utils/StorageConfig.js";

const MULTER_MESSAGES = {
  LIMIT_FILE_SIZE: [413, "File too large (max 5 MB)"],
  LIMIT_FILE_COUNT: [400, "Too many files (max 1)"],
  LIMIT_UNEXPECTED_FILE: [400, "Unexpected file field"],
};

const notFound = (req, res, next) => {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
};

// Every error leaves the API in the same shape:
// { success: false, statusCode, message, errors: [{ field, message }] }
// eslint-disable-next-line no-unused-vars
const errorHandler = async (err, req, res, next) => {
  let statusCode = 500;
  let message = "Internal server error";
  let errors = [];

  // If multer saved a file but the request then failed, don't leave it in public/temp.
  for (const file of [req.file, ...(Array.isArray(req.files) ? req.files : Object.values(req.files ?? {}).flat())]) {
    if (file?.path) await removeLocalFile(file.path).catch(() => {});
  }

  if (err instanceof ApiError) {
    ({ statusCode, message, errors } = err);
  } else if (err instanceof multer.MulterError) {
    [statusCode, message] = MULTER_MESSAGES[err.code] ?? [400, err.message];
    if (err.field) errors = [{ field: err.field, message: err.message }];
  } else if (err instanceof UniqueConstraintError) {
    // Backstop for races the controllers' own duplicate checks can't catch.
    statusCode = 409;
    errors = err.errors.map((e) => ({ field: e.path, message: "already exists" }));
    message = errors.some((e) => e.field === "email") ? "Email is already registered" : "Duplicate value";
  } else if (["23503", "23001"].includes(err.parent?.code)) {
    // foreign_key_violation / restrict_violation, e.g. deleting a user who still has tickets
    statusCode = 409;
    message = "This record is linked to other data and cannot be changed or deleted";
  } else if (err instanceof ValidationError) {
    // Model rules (e.g. "Cannot change status from open to resolved"): show a single rule's message directly.
    statusCode = 400;
    message = err.errors.length === 1 ? err.errors[0].message : "Validation failed";
    errors = err.errors.map((e) => ({ field: e.path, message: e.message }));
  } else if (err.type === "entity.parse.failed") {
    statusCode = 400;
    message = "Malformed JSON in request body";
  } else if (err.type === "entity.too.large") {
    statusCode = 413;
    message = "Request body too large";
  }

  if (statusCode >= 500) console.error(err);

  res.status(statusCode).json({ success: false, statusCode, message, errors });
};

export { notFound, errorHandler };
