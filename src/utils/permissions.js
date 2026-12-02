import { sequelize } from "../db/index.js";
import { Permission, RolePermission } from "../models/index.js";
import { PERMISSIONS, PERMISSION_KEYS, LOCKED_ADMIN_PERMISSION } from "../constants.js";

// Each role's permissions are cached in memory, because verifyJWT needs them on every request.
// A change made through the API clears the cache right away on this server. The TTL makes
// other servers (if you run more than one) pick up the change within a minute.
const CACHE_TTL_MS = 60 * 1000;
const cache = new Map(); // role -> { keys: Set<string>, expiresAt }

const getRolePermissions = async (role) => {
  const hit = cache.get(role);
  if (hit && hit.expiresAt > Date.now()) return hit.keys;

  const rows = await RolePermission.findAll({ where: { role }, attributes: ["permissionKey"], raw: true });
  const keys = new Set(rows.map((r) => r.permissionKey));
  cache.set(role, { keys, expiresAt: Date.now() + CACHE_TTL_MS });
  return keys;
};

const clearPermissionCache = () => cache.clear();

// Runs on startup, after sequelize.sync():
// - adds permissions that are new in constants.js and gives them to their defaultRoles,
// - updates descriptions,
// - removes permissions that were deleted from constants.js (their grants go with them).
// Grants an admin changed through the API are left alone, so restarts never undo them.
const seedPermissions = async () => {
  await sequelize.transaction(async (transaction) => {
    const existing = await Permission.findAll({ attributes: ["key"], raw: true, transaction });
    const existingKeys = new Set(existing.map((p) => p.key));

    await Permission.bulkCreate(
      PERMISSIONS.map(({ key, description }) => ({ key, description })),
      { updateOnDuplicate: ["description", "updatedAt"], transaction }
    );

    const grants = PERMISSIONS.filter((p) => !existingKeys.has(p.key)).flatMap((p) =>
      p.defaultRoles.map((role) => ({ role, permissionKey: p.key }))
    );
    grants.push({ role: "admin", permissionKey: LOCKED_ADMIN_PERMISSION });
    await RolePermission.bulkCreate(grants, { ignoreDuplicates: true, transaction });

    const removed = [...existingKeys].filter((key) => !PERMISSION_KEYS.includes(key));
    if (removed.length) await Permission.destroy({ where: { key: removed }, transaction });
  });
  clearPermissionCache();
};

export { getRolePermissions, clearPermissionCache, seedPermissions };
