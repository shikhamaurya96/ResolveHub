// Redis settings for BullMQ. Either:
//   REDIS_URL  = redis://localhost:6379  (or rediss://user:password@host:port for TLS), or
//   REDIS_HOST + REDIS_PORT, plus optional REDIS_USERNAME, REDIS_PASSWORD and REDIS_TLS=true.
const env = (key) => process.env[key]?.trim() || undefined;

const isRedisConfigured = () => Boolean(env("REDIS_URL") || env("REDIS_HOST"));

// BullMQ builds its own ioredis client from these options.
const redisConnection = (options = {}) => {
  if (env("REDIS_URL")) return { url: env("REDIS_URL"), ...options };
  return {
    host: env("REDIS_HOST"),
    port: Number(env("REDIS_PORT")) || 6379,
    username: env("REDIS_USERNAME"),
    password: env("REDIS_PASSWORD"),
    ...(env("REDIS_TLS") === "true" && { tls: {} }),
    ...options,
  };
};

// While Redis is down, the client reports an error on every reconnect attempt.
// Log one line per 30 seconds instead of flooding the console.
const throttledErrorLogger = (label, intervalMs = 30_000) => {
  let lastLoggedAt = 0;
  return (err) => {
    if (Date.now() - lastLoggedAt < intervalMs) return;
    lastLoggedAt = Date.now();
    // A refused connection to "localhost" (IPv4 + IPv6) arrives as an AggregateError with an empty message.
    const detail = err.message || err.errors?.map((e) => e.message).join("; ") || err.code || String(err);
    console.error(`[${label}] Redis error: ${detail}`);
  };
};

export { isRedisConfigured, redisConnection, throttledErrorLogger };
