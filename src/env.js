// Imported first by every entry point so process.env is populated before any
// other module (e.g. the Sequelize connection) reads it.
import dotenv from "dotenv";
import { fileURLToPath } from "url";

// <project>/.env, resolved from this file so the server can be started from any directory.
dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });

const REQUIRED = ["DB_NAME", "DB_USER", "DB_PASSWORD", "JWT_SECRET"];
const missing = REQUIRED.filter((key) => !process.env[key]);

if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(", ")}`);
  process.exit(1);
}
