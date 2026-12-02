import { sequelize } from "../db/index.js";
import { Op } from "sequelize";
import { Permission, RolePermission } from "../models/index.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { clearPermissionCache } from "../utils/permissions.js";
import { PERMISSIONS, USER_ROLES, LOCKED_ADMIN_PERMISSION } from "../constants.js";

const STAFF_ONLY = new Set(PERMISSIONS.filter((p) => p.staffOnly).map((p) => p.key));

const sortedKeys = (keys) => [...keys].sort();

const roleGrants = async (role, transaction) => {
  const rows = await RolePermission.findAll({ where: { role }, attributes: ["permissionKey"], raw: true, transaction });
  return sortedKeys(rows.map((r) => r.permissionKey));
};

// GET /api/v1/permissions/me  (any logged-in user)
// Lets the frontend show only the buttons the user can use.
const getMyPermissions = asyncHandler(async (req, res) => {
  return res
    .status(200)
    .json(new ApiResponse(200, { role: req.user.role, permissions: sortedKeys(req.permissions) }, "Permissions fetched successfully"));
});

// GET /api/v1/permissions  (permission.manage)
// Every permission with the roles that have it, plus each role's list.
const listPermissions = asyncHandler(async (req, res) => {
  const permissions = await Permission.findAll({
    include: [{ model: RolePermission, as: "grants", attributes: ["role"] }],
    order: [["key", "ASC"]],
  });

  const roles = Object.fromEntries(USER_ROLES.map((role) => [role, []]));
  const list = permissions.map((p) => {
    const grantedTo = p.grants.map((g) => g.role).sort();
    for (const role of grantedTo) roles[role].push(p.key);
    return { key: p.key, description: p.description, staffOnly: STAFF_ONLY.has(p.key), roles: grantedTo };
  });

  return res.status(200).json(new ApiResponse(200, { permissions: list, roles }, "Permissions fetched successfully"));
});

// PUT /api/v1/permissions/roles/:role  { permissions: ["ticket.create", ...] }  (permission.manage)
// Replaces the role's whole list: anything left out is revoked.
const setRolePermissions = asyncHandler(async (req, res) => {
  const { role } = req.params;
  const { permissions } = req.validated;

  if (!USER_ROLES.includes(role)) {
    throw new ApiError(400, `Unknown role "${role}"`, [{ field: "role", message: `must be one of: ${USER_ROLES.join(", ")}` }]);
  }
  if (role === "customer") {
    const staffOnly = permissions.filter((key) => STAFF_ONLY.has(key));
    if (staffOnly.length) {
      throw new ApiError(400, "These permissions can only be given to agents or admins", [
        { field: "permissions", message: staffOnly.join(", ") },
      ]);
    }
  }
  if (role === "admin" && !permissions.includes(LOCKED_ADMIN_PERMISSION)) {
    throw new ApiError(400, `The admin role must keep "${LOCKED_ADMIN_PERMISSION}", otherwise nobody could manage permissions`);
  }

  const { added, removed, current } = await sequelize.transaction(async (transaction) => {
    const before = await roleGrants(role, transaction);
    const added = permissions.filter((key) => !before.includes(key));
    const removed = before.filter((key) => !permissions.includes(key));

    if (removed.length) {
      await RolePermission.destroy({ where: { role, permissionKey: { [Op.in]: removed } }, transaction });
    }
    if (added.length) {
      await RolePermission.bulkCreate(
        added.map((permissionKey) => ({ role, permissionKey, grantedById: req.user.id })),
        { ignoreDuplicates: true, transaction }
      );
    }
    return { added: sortedKeys(added), removed: sortedKeys(removed), current: await roleGrants(role, transaction) };
  });

  clearPermissionCache();

  return res
    .status(200)
    .json(new ApiResponse(200, { role, permissions: current, added, removed }, `Permissions for ${role} updated successfully`));
});

export { getMyPermissions, listPermissions, setRolePermissions };
