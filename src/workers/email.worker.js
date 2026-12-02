import "../env.js"; // must stay first: loads .env before anything reads process.env
import { Worker, UnrecoverableError } from "bullmq";
import { connectDB, sequelize } from "../db/index.js";
import "../models/index.js";
import { QUEUE_PREFIX, EMAIL_QUEUE, EMAIL_JOBS } from "../constants.js";
import { isRedisConfigured, redisConnection, throttledErrorLogger } from "../queues/connection.js";
import { isPermanentEmailError, emailFrom, MAIL_REQUIRED_ENV, DEFAULT_FROM } from "../utils/mailer.js";
import { sendTicketAssignedEmail } from "../jobs/ticketAssignedEmail.job.js";

// Sends the emails the API queues. Run it next to the API: `npm run worker`.
// You can run several copies; BullMQ gives each job to only one of them.

const handlers = {
  [EMAIL_JOBS.TICKET_ASSIGNED]: sendTicketAssignedEmail,
};

const missing = MAIL_REQUIRED_ENV.filter((key) => !process.env[key]?.trim());
if (!isRedisConfigured()) missing.unshift("REDIS_HOST (or REDIS_URL)");
if (missing.length) {
  console.error(`Email worker can't start. Missing environment variables: ${missing.join(", ")}`);
  process.exit(1);
}
if (emailFrom() === DEFAULT_FROM) {
  console.warn(
    `EMAIL_FROM is not set: using Resend's test sender (${DEFAULT_FROM}), which only delivers to your own Resend account email.`
  );
}

try {
  await connectDB();
} catch (error) {
  console.error("Email worker can't connect to the database:", error.message);
  process.exit(1);
}

const processEmailJob = async (job) => {
  const handler = handlers[job.name];
  if (!handler) throw new UnrecoverableError(`Unknown email job "${job.name}"`);
  try {
    return await handler(job);
  } catch (err) {
    // e.g. Resend rejected the address: fail now instead of retrying 4 more times.
    if (isPermanentEmailError(err)) throw new UnrecoverableError(`${err.name}: ${err.message}`);
    throw err; // anything else (network, rate limit, Resend 5xx, database) is retried with backoff
  }
};

const worker = new Worker(EMAIL_QUEUE, processEmailJob, {
  prefix: QUEUE_PREFIX,
  connection: redisConnection(),
  concurrency: Number(process.env.EMAIL_WORKER_CONCURRENCY) || 5,
  // Resend allows 2 requests per second by default; raise EMAIL_MAX_SEND_RATE if your plan allows more.
  limiter: { max: Number(process.env.EMAIL_MAX_SEND_RATE) || 2, duration: 1000 },
});

worker.on("completed", (job, result) => {
  const outcome = result?.skipped ? `skipped (${result.skipped})` : `sent (Resend id ${result?.emailId})`;
  console.log(`[email worker] ${job.name} ${job.id}: ${outcome}`);
});

worker.on("failed", (job, err) => {
  if (!job) return console.error(`[email worker] job failed: ${err.message}`);
  const willRetry = !(err instanceof UnrecoverableError) && job.attemptsMade < (job.opts.attempts ?? 1);
  console.error(
    `[email worker] ${job.name} ${job.id} failed (attempt ${job.attemptsMade}/${job.opts.attempts ?? 1}` +
      `${willRetry ? ", will retry" : ", giving up"}): ${err.message}`
  );
});

worker.on("error", throttledErrorLogger("email worker"));

await worker.waitUntilReady();
console.log(`Email worker is running (queue "${EMAIL_QUEUE}")`);

// Let jobs in progress finish before exiting (e.g. on deploy or Ctrl+C).
const shutdown = async (signal) => {
  console.log(`[email worker] ${signal} received, finishing current jobs...`);
  await worker.close();
  await sequelize.close();
  process.exit(0);
};
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
