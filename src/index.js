import "./env.js"; // must stay first: loads .env before anything reads process.env
import { app } from "./app.js";
import { connectDB, sequelize } from "./db/index.js";
import "./models/index.js"; // registers all models and their associations before sync()
import { seedPermissions } from "./utils/permissions.js";
import { isRedisConfigured } from "./queues/connection.js";
import { getEmailQueue } from "./queues/email.queue.js";
const PORT = process.env.PORT || 8000;

try {
  await connectDB();
  // Creates missing tables only; it never alters existing ones.
  // Use migrations (sequelize-cli) once the schema needs to evolve.
  await sequelize.sync();
  // Writes the permission list from constants.js and the default role grants.
  await seedPermissions();
  if (isRedisConfigured()) {
    getEmailQueue(); // connect to Redis now rather than on the first assignment
  } else {
    console.warn("REDIS_HOST / REDIS_URL is not set: background jobs are off, so assignment emails won't be sent.");
  }
  // Express 5 passes listen errors (e.g. EADDRINUSE: port already taken) to this callback.
  app.listen(PORT, (error) => {
    if (error) {
      console.error(`Failed to start server on port ${PORT}:`, error.message);
      process.exit(1);
    }
    console.log(`Server is running on port ${PORT}`);
  });
} catch (error) {
  console.error("Failed to start server:", error.message);
  process.exit(1);
}
