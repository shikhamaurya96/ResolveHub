import { Op } from "sequelize";
import { User } from "../models/user.model.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { isUUID } from "../utils/validators.js";
import { uploadFile, deleteFile } from "../utils/StorageConfig.js";
import { ACCESS_TOKEN_COOKIE } from "../constants.js";

const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
});

const sendWithToken = (res, statusCode, user, message) => {
  const accessToken = user.generateAccessToken();
  return res
    .status(statusCode)
    .cookie(ACCESS_TOKEN_COOKIE, accessToken, cookieOptions())
    .json(new ApiResponse(statusCode, { user, accessToken }, message));
};

const assertEmailAvailable = async (email, exceptUserId) => {
  const where = { email };
  if (exceptUserId) where.id = { [Op.ne]: exceptUserId };
  if (await User.findOne({ where, attributes: ["id"] })) {
    throw new ApiError(409, "Email is already registered", [{ field: "email", message: "already exists" }]);
  }
};

// POST /api/v1/users/signup
// Public. Always creates a "customer"; roles are only granted by an admin.
const signup = asyncHandler(async (req, res) => {
  const { fullName, email, password, phone } = req.validated;

  await assertEmailAvailable(email);

  const user = await User.create({ fullName, email, password, phone });
  const created = await User.findByPk(user.id); // re-read through the default scope (no hash)

  return res.status(201).json(new ApiResponse(201, { user: created }, "User registered successfully"));
});

// POST /api/v1/users/login
const login = asyncHandler(async (req, res) => {
  const { email, password } = req.validated;

  const user = await User.scope("withPassword").findOne({ where: { email } });

  // Same message for unknown email and wrong password, so emails can't be enumerated.
  if (!user || !(await user.isPasswordCorrect(password))) {
    throw new ApiError(401, "Invalid email or password");
  }
  if (!user.isActive) throw new ApiError(403, "Account is deactivated");

  return sendWithToken(res, 200, user, "Logged in successfully");
});

// GET /api/v1/users/profile
const getProfile = asyncHandler(async (req, res) => {
  return res.status(200).json(new ApiResponse(200, { user: req.user }, "Profile fetched successfully"));
});

// PATCH /api/v1/users/change-password
// Old tokens stop working (see verifyJWT); a fresh token is returned so this client stays logged in.
const changePassword = asyncHandler(async (req, res) => {
  const { oldPassword, newPassword } = req.validated;

  const user = await User.scope("withPassword").findByPk(req.user.id);

  if (!(await user.isPasswordCorrect(oldPassword))) {
    throw new ApiError(400, "Old password is incorrect", [{ field: "oldPassword", message: "is incorrect" }]);
  }
  if (oldPassword === newPassword) {
    throw new ApiError(400, "New password must be different from the old password", [
      { field: "newPassword", message: "must differ from oldPassword" },
    ]);
  }

  user.password = newPassword; // hashed by the beforeUpdate hook
  user.passwordChangedAt = new Date();
  await user.save();

  return sendWithToken(res, 200, user, "Password changed successfully");
});

// PATCH /api/v1/users/profile
// The logged-in user edits their own fullName and phone.
// Avatar has its own upload endpoint; email, role, isActive and password are not editable here.
const updateProfile = asyncHandler(async (req, res) => {
  const user = await req.user.update(req.validated);
  return res.status(200).json(new ApiResponse(200, { user }, "Profile updated successfully"));
});

// PATCH /api/v1/users/avatar  (multipart/form-data, image in field "avatar")
// multer saves the file to public/temp, uploadFile pushes it to Cloudinary and deletes the temp copy.
const updateAvatar = asyncHandler(async (req, res) => {
  const localFilePath = req.file?.path;
  if (!localFilePath) {
    throw new ApiError(400, "Avatar image is required", [{ field: "avatar", message: "is required" }]);
  }

  const uploaded = await uploadFile(localFilePath, { folder: "resolvehub/avatars", resource_type: "image" });

  const previousPublicId = req.user.avatarPublicId;
  const user = await req.user.update({ avatar: uploaded.secure_url, avatarPublicId: uploaded.public_id });

  // Remove the replaced image only after the new one is saved, so a failure never leaves the user without one.
  if (previousPublicId && previousPublicId !== uploaded.public_id) await deleteFile(previousPublicId);

  return res.status(200).json(new ApiResponse(200, { user }, "Avatar updated successfully"));
});

// DELETE /api/v1/users/avatar
const removeAvatar = asyncHandler(async (req, res) => {
  const previousPublicId = req.user.avatarPublicId;
  const user = await req.user.update({ avatar: null, avatarPublicId: null });
  if (previousPublicId) await deleteFile(previousPublicId);
  return res.status(200).json(new ApiResponse(200, { user }, "Avatar removed successfully"));
});

// PATCH /api/v1/users/:id
// Admin only: edits any user's fullName, email, phone, role and isActive.
// Passwords are never set here; users change their own via change-password.
const updateUser = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!isUUID(id)) throw new ApiError(400, "Invalid user id", [{ field: "id", message: "must be a UUID" }]);

  const updates = req.validated;

  // Stop an admin from locking themselves (and possibly everyone) out.
  if (id === req.user.id && ((updates.role && updates.role !== "admin") || updates.isActive === false)) {
    throw new ApiError(400, "Admins cannot remove their own admin role or deactivate themselves");
  }

  const user = await User.findByPk(id);
  if (!user) throw new ApiError(404, "User not found");

  if (updates.email && updates.email !== user.email) await assertEmailAvailable(updates.email, id);

  await user.update(updates);
  return res.status(200).json(new ApiResponse(200, { user }, "User updated successfully"));
});

export { signup, login, getProfile, changePassword, updateProfile, updateAvatar, removeAvatar, updateUser };
