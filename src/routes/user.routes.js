import { Router } from "express";
import {
  signup,
  login,
  getProfile,
  changePassword,
  updateProfile,
  updateAvatar,
  removeAvatar,
  updateUser,
} from "../controllers/user.controller.js";
import { verifyJWT, requirePermission } from "../middlewares/auth.middleware.js";
import { validateBody } from "../middlewares/validate.middleware.js";
import { uploadImage } from "../middlewares/multer.middleware.js";
import { schemas } from "../utils/validators.js";

const router = Router();

// Public
router.post("/signup", validateBody(schemas.signup), signup);
router.post("/login", validateBody(schemas.login), login);

// Logged-in user
router.get("/profile", verifyJWT, getProfile);
router.patch("/profile", verifyJWT, validateBody(schemas.updateProfile), updateProfile);
router.patch("/change-password", verifyJWT, validateBody(schemas.changePassword), changePassword);
// verifyJWT runs before multer so unauthenticated requests never write a file to disk.
router.patch("/avatar", verifyJWT, uploadImage.single("avatar"), updateAvatar);
router.delete("/avatar", verifyJWT, removeAvatar);

// Admins (user.manage permission). Keep after the fixed paths above so "/:id" doesn't shadow them.
router.patch("/:id", verifyJWT, requirePermission("user.manage"), validateBody(schemas.adminUpdateUser), updateUser);

export default router;
