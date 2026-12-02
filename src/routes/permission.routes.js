import { Router } from "express";
import { getMyPermissions, listPermissions, setRolePermissions } from "../controllers/permission.controller.js";
import { verifyJWT, requirePermission } from "../middlewares/auth.middleware.js";
import { validateBody } from "../middlewares/validate.middleware.js";
import { schemas } from "../utils/validators.js";

const router = Router();

router.use(verifyJWT);

router.get("/me", getMyPermissions);
router.get("/", requirePermission("permission.manage"), listPermissions);
router.put(
  "/roles/:role",
  requirePermission("permission.manage"),
  validateBody(schemas.setRolePermissions),
  setRolePermissions
);

export default router;
