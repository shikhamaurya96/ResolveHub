import { DataTypes } from "sequelize";
import { sequelize } from "../db/index.js";
import { USER_ROLES } from "../constants.js";

// Which role has which permission. One row = "this role may do this".
// No row = not allowed.
const RolePermission = sequelize.define(
  "RolePermission",
  {
    role: {
      type: DataTypes.ENUM(...USER_ROLES),
      primaryKey: true,
    },
    permissionKey: {
      type: DataTypes.STRING(100),
      primaryKey: true,
    },
    // The admin who granted it; null for the defaults written on startup.
    grantedById: {
      type: DataTypes.UUID,
      allowNull: true,
    },
  },
  {
    tableName: "role_permissions",
    timestamps: true,
    updatedAt: false,
  }
);

export { RolePermission };
