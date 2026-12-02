import { Resend } from "resend";

// Sends email through Resend (https://resend.com).
// RESEND_API_KEY: an API key with "Sending access".
// EMAIL_FROM: an address on a domain verified in Resend, e.g. "ResolveHub <support@yourdomain.com>".
// Without EMAIL_FROM, Resend's test sender is used, which only delivers to your own Resend account email.

const DEFAULT_FROM = "ResolveHub <onboarding@resend.dev>";

const MAIL_REQUIRED_ENV = ["RESEND_API_KEY"];

// Resend errors that fail the same way on every try, so retrying would not help.
// Anything else (rate_limit_exceeded, application_error, internal_server_error,
// concurrent_idempotent_requests, network failures) is worth retrying later.
const PERMANENT_ERRORS = new Set([
  "validation_error", // e.g. sending to someone other than yourself with the test sender
  "missing_required_field",
  "invalid_from_address",
  "invalid_parameter",
  "invalid_attachment",
  "invalid_idempotency_key",
  "invalid_idempotent_request", // same idempotency key, different email
  "missing_api_key",
  "invalid_api_key",
  "restricted_api_key",
  "invalid_access",
  "invalid_region",
  "not_found",
  "method_not_allowed",
  "security_error",
  "daily_quota_exceeded", // won't clear within the retry window; retry the failed job later by hand
  "monthly_quota_exceeded",
]);

class EmailError extends Error {
  constructor({ name, message, statusCode }) {
    super(message || "Email could not be sent");
    this.name = name || "application_error";
    this.statusCode = statusCode ?? null;
  }
}

let client;
const getClient = () => (client ??= new Resend(process.env.RESEND_API_KEY.trim()));

const emailFrom = () => process.env.EMAIL_FROM?.trim() || DEFAULT_FROM;

// Returns the Resend email id. Throws EmailError on failure: the Resend SDK returns
// { data, error } instead of throwing, and BullMQ only retries a job when it throws.
// idempotencyKey: Resend sends at most one email per key (for 24 hours), so retrying
// a job that already sent its email doesn't send it again.
const sendEmail = async ({ to, subject, html, text, idempotencyKey }) => {
  const { data, error } = await getClient().emails.send(
    { from: emailFrom(), to, subject, html, text },
    idempotencyKey ? { idempotencyKey } : {}
  );
  if (error) throw new EmailError(error);
  return data.id;
};

const isPermanentEmailError = (err) => err instanceof EmailError && PERMANENT_ERRORS.has(err.name);

export { sendEmail, isPermanentEmailError, emailFrom, MAIL_REQUIRED_ENV, DEFAULT_FROM };
