import jwt from "jsonwebtoken";
import { User } from "../models/user.model.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ACCESS_TOKEN_COOKIE } from "../constants.js";
import { getRolePermissions } from "../utils/permissions.js";

// Accepts the token from the httpOnly cookie or an `Authorization: Bearer <token>` header.
const verifyJWT = asyncHandler(async (req, res, next) => {
  const header = req.header("Authorization");
  const token =
    req.cookies?.[ACCESS_TOKEN_COOKIE] ||
    (header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined);

  if (!token) throw new ApiError(401, "Unauthorized: access token missing");

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    const message = err.name === "TokenExpiredError" ? "Access token expired" : "Invalid access token";
    throw new ApiError(401, message);
  }

  // Load the user on every request so role and active-status changes apply immediately.
  const user = await User.findByPk(decoded.id);
  if (!user) throw new ApiError(401, "Invalid access token");
  if (!user.isActive) throw new ApiError(403, "Account is deactivated");

  // Tokens issued before the last password change are no longer valid.
  if (user.passwordChangedAt && decoded.iat < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
    throw new ApiError(401, "Password was changed, please log in again");
  }

  req.user = user;
  // The role's permissions (cached). Controllers check scoped rules with req.can("ticket.status.assigned").
  req.permissions = await getRolePermissions(user.role);
  req.can = (key) => req.permissions.has(key);
  next();
});

const authorizeRoles = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return next(new ApiError(403, "Forbidden: insufficient permissions"));
  }
  next();
};

// Passes when the user's role has at least one of the given permissions.
// Routes use it as the first gate; controllers then check which ticket it applies to
// (e.g. "ticket.status.assigned" only works on tickets assigned to that user).
const requirePermission = (...keys) => (req, res, next) => {
  if (!req.permissions || !keys.some((key) => req.permissions.has(key))) {
    return next(new ApiError(403, "Forbidden: you don't have permission to do this"));
  }
  next();
};

export { verifyJWT, authorizeRoles, requirePermission };
