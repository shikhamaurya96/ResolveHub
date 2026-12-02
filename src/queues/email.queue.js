import { Queue } from "bullmq";
import { QUEUE_PREFIX, EMAIL_QUEUE, EMAIL_JOBS } from "../constants.js";
import { isRedisConfigured, redisConnection, throttledErrorLogger } from "./connection.js";

// The API only adds jobs here. They are sent by the email worker,
// a separate process: `npm run worker` (src/workers/email.worker.js).

const ENQUEUE_TIMEOUT_MS = 3000;

let queue;

// Returns null when Redis isn't configured, so the API still runs without it (just no emails).
// The API calls this on startup, so the connection is ready before the first request.
const getEmailQueue = () => {
  if (!isRedisConfigured()) return null;
  if (!queue) {
    queue = new Queue(EMAIL_QUEUE, {
      prefix: QUEUE_PREFIX,
      // Adding a job fails at once if Redis drops (instead of queueing commands in memory).
      // If Redis is unreachable from the start, queueTicketAssignedEmail gives up after 3 seconds.
      connection: redisConnection({ enableOfflineQueue: false }),
      defaultJobOptions: {
        attempts: 5, // the first try plus 4 retries
        backoff: { type: "exponential", delay: 30_000 }, // retries after 30s, 1m, 2m, 4m
        removeOnComplete: { age: 24 * 60 * 60, count: 1000 }, // keep finished jobs for a day
        removeOnFail: { age: 7 * 24 * 60 * 60 }, // keep failed jobs for a week, to inspect or retry
      },
    });
    queue.on("error", throttledErrorLogger("email queue"));
  }
  return queue;
};

const withTimeout = (promise, ms, message) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

// Emails the agent that a ticket was assigned to them.
// Call it only after the assignment is committed, so the worker sees the saved ticket.
// The job id is built from the assignment time, so the same assignment is never queued twice.
const queueTicketAssignedEmail = async ({ ticketId, agentId, assignedAt, assignedById }) => {
  const emailQueue = getEmailQueue();
  if (!emailQueue) return null;
  return withTimeout(
    emailQueue.add(
      EMAIL_JOBS.TICKET_ASSIGNED,
      { ticketId, agentId, assignedById },
      { jobId: `${EMAIL_JOBS.TICKET_ASSIGNED}-${ticketId}-${new Date(assignedAt).getTime()}` }
    ),
    ENQUEUE_TIMEOUT_MS,
    `Redis did not answer within ${ENQUEUE_TIMEOUT_MS} ms`
  );
};

export { getEmailQueue, queueTicketAssignedEmail };
