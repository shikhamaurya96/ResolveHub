import { DataTypes } from "sequelize";
import { sequelize } from "../db/index.js";

// One action that can be allowed or denied, e.g. "ticket.assign".
// The list comes from PERMISSIONS in constants.js and is synced on startup (see utils/permissions.js).
const Permission = sequelize.define(
  "Permission",
  {
    key: {
      type: DataTypes.STRING(100),
      primaryKey: true,
    },
    description: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
  },
  {
    tableName: "permissions",
    timestamps: true,
  }
);

export { Permission };
