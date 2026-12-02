this application provides the api for tracking and resolving customer tickets

## Stack

Express 5, Sequelize 6 with PostgreSQL (`pg`), bcrypt, jsonwebtoken, dotenv, cors, cookie-parser, multer and Cloudinary for file uploads, BullMQ + Redis for background jobs, Resend for email. ES modules.

## Setup

1. Create `.env` with `PORT`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `JWT_SECRET` (`openssl rand -hex 32`), `JWT_EXPIRY`, `CORS_ORIGIN`, and for uploads `CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (from the Cloudinary dashboard), and for emails `REDIS_HOST`, `REDIS_PORT`, `RESEND_API_KEY`, optional `EMAIL_FROM` and `APP_URL` (see [Background jobs and email](#background-jobs-and-email)).
2. Start Postgres. For local development:
   ```bash
   docker run -d --name resolvehub-postgres -p 5432:5432 \
     -e POSTGRES_DB=resolvehub -e POSTGRES_USER=resolvehub -e POSTGRES_PASSWORD=<DB_PASSWORD> \
     -v resolvehub-pgdata:/var/lib/postgresql/data postgres:16
   ```
3. Start Redis. For local development:
   ```bash
   docker run -d --name resolvehub-redis -p 6379:6379 redis:7-alpine
   ```
4. `npm install`, then `npm run dev` for the API and `npm run dev:worker` for the email worker (a second terminal). On start the app runs `sequelize.sync()`, which creates missing tables but never alters existing ones. Use migrations (sequelize-cli) once the schema needs to change.
5. Create the first admin: sign up normally, then `npm run make-admin -- you@example.com`.

## Layout

```
src/
  index.js              API entry: load env, connect, sync, seed permissions, connect the queue, listen
  env.js                dotenv + required-variable check (imported first)
  app.js                express app, middleware, routes
  constants.js
  db/index.js           Sequelize instance + connectDB
  models/               index.js (associations), user, ticket, ticketActivity, ticketComment, permission, rolePermission
  controllers/          user, ticket, permission
  routes/               user, ticket, permission
  middlewares/          auth (verifyJWT, requirePermission, authorizeRoles), validate, multer (upload, uploadImage), error
  utils/                ApiError, ApiResponse, asyncHandler, validators, permissions (seed + cache), StorageConfig (Cloudinary), mailer (Resend)
  queues/               connection (Redis), email.queue (adds jobs; used by the API)
  workers/email.worker.js   worker entry: runs the email jobs (npm run worker)
  jobs/                 job handlers, e.g. ticketAssignedEmail
  emails/               email templates (subject, html, text)
  scripts/makeAdmin.js
```

## User API (`/api/v1/users`)

| Method | Path | Auth | Body |
|---|---|---|---|
| POST | `/signup` | public | `fullName`, `email`, `password`, optional `phone` |
| POST | `/login` | public | `email`, `password` → `{ user, accessToken }` + httpOnly `accessToken` cookie |
| GET | `/profile` | logged in | none |
| PATCH | `/profile` | logged in | any of `fullName`, `phone` (`null` clears phone) |
| PATCH | `/avatar` | logged in | `multipart/form-data`, image in field `avatar` (JPEG/PNG/WEBP/GIF, max 5 MB) |
| DELETE | `/avatar` | logged in | none |
| PATCH | `/change-password` | logged in | `oldPassword`, `newPassword` → new token |
| PATCH | `/:id` | `user.manage` (admins) | any of `fullName`, `email`, `phone`, `role`, `isActive` |

Send the token as `Authorization: Bearer <token>` or rely on the cookie.

Behaviour worth knowing:

- **Signup** always creates a `customer`. Emails are lowercased, so duplicates are caught regardless of case (409).
- **Passwords**: 8 to 72 bytes, at least one letter and one number. They are hashed with bcrypt in a model hook. The hash is excluded by the model's default scope and stripped in `toJSON`, so it never appears in a response.
- **Login** gives the same 401 for an unknown email and a wrong password. A deactivated account gets 403.
- **change-password** checks the old password and rejects reusing it. Tokens issued before the change stop working; the response carries a fresh token.
- **Profile updates** cover only `fullName` and `phone`; the avatar has its own upload endpoint. Changing email needs a verification flow that doesn't exist yet, so only an admin can change it. Role and status are admin-only too.
- **`PATCH /:id` needs `user.manage`** (admins by default). It can change `role` and `isActive`, which are privilege fields. If any logged-in user could edit any id, that would be an IDOR hole, and users already edit themselves via `/profile`. It never sets passwords. An admin cannot demote or deactivate their own account, which prevents lockout. Role and active status are re-read from the database on every request, so changes apply at once.
- **Unknown body fields are rejected** with 400 rather than silently ignored.

## Tickets (models)

A customer raises a ticket, an agent is assigned to it, and the customer follows its progress.

| Model / table | What it holds |
|---|---|
| `Ticket` / `tickets` | `ticketNumber` (`TKT-000042`, computed from a sequential `number`), `title`, `description`, `category`, `priority`, `status`, `customerId`, `assignedAgentId`, `assignedAt`, `resolvedAt`, `closedAt` |
| `TicketActivity` / `ticket_activities` | Append-only timeline: `created`, `status_changed`, `assigned`, `unassigned`, `priority_changed`, with `fromValue`/`toValue` and the `actorId` who did it |
| `TicketComment` / `ticket_comments` | The conversation. `isInternal: true` marks an agent-only note that customers never see |

Associations (`src/models/index.js`): `customer.getRaisedTickets()`, `agent.getAssignedTickets()`, `ticket.customer`, `ticket.assignedAgent`, `ticket.activities`, `ticket.comments`. On delete:
- Deleting a user who has raised tickets or written comments is blocked. The API returns 409; deactivate the user instead.
- Deleting an agent unassigns their tickets.
- Deleting a ticket removes its activity and comments.

**Status workflow** (`TICKET_STATUS_TRANSITIONS` in `constants.js`):

```
open ──assign agent──▶ assigned ──▶ in_progress ⇄ on_hold
  │                       │              │
  └──────▶ closed ◀── resolved ◀─────────┘
                          └──reopen──▶ in_progress
```

The model's hooks enforce the rules, so controllers only set what changed:
- New tickets always start `open` (or `assigned` if created with an agent).
- Assigning an agent checks that they are an active `agent` or `admin`, sets `assignedAt`, and moves `open` to `assigned`. Unassigning moves the ticket back to `open`.
- `assigned`, `in_progress`, `on_hold` and `resolved` need an agent. Any move outside the workflow is a 400.
- `resolvedAt` and `closedAt` are set automatically; reopening clears `resolvedAt`. Closed tickets can't be changed or commented on.
- Every change writes a `TicketActivity` row. Pass who made it: `ticket.update({ status: "resolved" }, { actorId: req.user.id })`.
- Hooks run on instance `create`/`update`/`save`, not on bulk `Ticket.update(...)`.
- Only staff can add internal comments.

**Customer progress:** `await ticket.getProgress()` returns:
- the ticket
- the assigned agent (name and avatar only)
- `progress: { steps, currentStep, percent, onHold }`
- one `timeline` merging activity and comments, oldest first, with agent names instead of ids

Internal notes are left out unless you pass `getProgress({ includeInternal: true })`, which is for agent and admin views.

## Permissions

Access is checked with permissions, not hard-coded roles. Users still have one `role`, and each role has a set of permissions stored in the database.

| Model / table | What it holds |
|---|---|
| `Permission` / `permissions` | One row per action, e.g. `ticket.assign`, with a description |
| `RolePermission` / `role_permissions` | One row per (`role`, `permissionKey`) that is allowed, plus `grantedById` |

The list of permissions lives in `PERMISSIONS` in `constants.js`. On startup, `seedPermissions()` adds new ones with their default roles, updates descriptions, and removes deleted ones. It never re-adds a grant an admin removed, so changes made through the API survive restarts.

Scopes: `.own` = tickets the user raised, `.assigned` = tickets assigned to the user, `.all` = every ticket.

| Permission | customer | agent | admin |
|---|:-:|:-:|:-:|
| `ticket.create` | ✓ | | |
| `ticket.read.own` | ✓ | | |
| `ticket.update.own` (edit while open) | ✓ | | |
| `ticket.close.own` (close, or reopen a resolved ticket) | ✓ | | |
| `ticket.comment.own` | ✓ | | |
| `ticket.read.assigned` | | ✓ | |
| `ticket.status.assigned` | | ✓ | |
| `ticket.priority.assigned` | | ✓ | |
| `ticket.comment.assigned` | | ✓ | |
| `ticket.internal_notes` (read and write) | | ✓ | ✓ |
| `ticket.read.all` (including the unassigned queue) | | | ✓ |
| `ticket.assign` (assign, reassign, unassign) | | | ✓ |
| `ticket.status.all` | | | ✓ |
| `ticket.priority.all` | | | ✓ |
| `ticket.comment.all` | | | ✓ |
| `user.manage` | | | ✓ |
| `permission.manage` | | | ✓ |

How it is checked:
- `verifyJWT` loads the role's permissions into `req.permissions` and adds `req.can("key")`. They are cached in memory for 60 seconds, and the cache is cleared whenever an admin changes them.
- Routes use `requirePermission("a", "b")`, which passes if the role has any of them.
- Controllers then check the scope, e.g. `ticket.status.assigned` only works on tickets assigned to that user.

### Permission API (`/api/v1/permissions`)

| Method | Path | Who | Body |
|---|---|---|---|
| GET | `/me` | logged in | none → `{ role, permissions }`, so the frontend can show only allowed actions |
| GET | `/` | `permission.manage` | none → every permission with its roles, plus each role's list |
| PUT | `/roles/:role` | `permission.manage` | `permissions`: the role's **full** new list; anything left out is revoked. Returns `added` and `removed` |

Safety rules:
- Staff-only permissions (all agent and admin ones above) can't be given to `customer` (400).
- The `admin` role must keep `permission.manage`, so nobody can lock everyone out (400).
- Unknown roles or permission keys return 400.

## Ticket API (`/api/v1/tickets`)

Every route needs a logged-in user. "Who" shows the default roles; it really depends on the permissions in brackets.

| Method | Path | Who | Body / query |
|---|---|---|---|
| POST | `/` | customer (`ticket.create`) | `title`, `description`, optional `category`, `priority` |
| GET | `/` | all (`ticket.read.*`) | `?status=&priority=&category=&page=&limit=`, plus `view` (see below) |
| GET | `/:id` | anyone who can see it | none |
| GET | `/:id/progress` | anyone who can see it | none. Returns the progress bar and timeline; internal notes only with `ticket.internal_notes` |
| PATCH | `/:id` | customer who raised it, only while `open` (`ticket.update.own`) | any of `title`, `description`, `category` |
| PATCH | `/:id/assign` | **admin only** (`ticket.assign`) | `agentId` (UUID, or `null` to unassign) |
| PATCH | `/:id/status` | assigned agent or admin; customer can only close, or reopen a resolved ticket | `status`, optional `note` |
| PATCH | `/:id/priority` | assigned agent or admin | `priority`, optional `note` |
| POST | `/:id/comments` | owning customer, assigned agent, admin | `body`, optional `isInternal` (needs `ticket.internal_notes`) |

**Who sees what**
- A customer sees only their own tickets. Any other ticket id returns **404**, so a customer can't confirm that other tickets exist.
- An agent sees only tickets assigned to them. Any other ticket returns **403** "This ticket is not assigned to you".
- An admin sees everything, including unassigned tickets.

**Lists**
- Customers get their own tickets. Agents get tickets assigned to them (`view=mine` is the same).
- `view=all`, `view=unassigned` and `assignedAgentId` need `ticket.read.all` (403 otherwise).
- Admins use `view=all` (default), `mine` or `unassigned`, and can filter by `assignedAgentId`.
- Results come newest first, 20 per page by default (100 max), with `pagination: { page, limit, total, totalPages }`.

**Changes are safe under concurrency.** Each change runs in a transaction that locks the ticket row (`SELECT ... FOR UPDATE`), so two changes to the same ticket never overlap. A ticket and its activity rows are always saved together.

**Error codes**
- 400: invalid input, or a move the workflow doesn't allow (e.g. "Cannot change status from in_progress to open").
- 403: missing permission, or the permission doesn't cover this ticket.
- 404: ticket not found, or not visible to a customer.
- 409: no-op or wrong state, such as setting the status it already has, assigning the same agent again, or editing a ticket that is no longer open.

The optional `note` on status and priority changes is saved on the activity entry and shown in the customer's timeline.

## File uploads

1. `middlewares/multer.middleware.js` saves the file to `public/temp` under a random name. `upload` accepts any file type; `uploadImage` accepts images only. Both allow one file of up to 5 MB.
2. `utils/StorageConfig.js` → `uploadFile(localPath, options)` pushes it to Cloudinary (folder `resolvehub/...`) and **always deletes the temp file**, whether the upload succeeds or fails. `deleteFile(publicId)` removes an asset.
3. If the request fails after multer saved a file, the error middleware deletes it.

A new avatar replaces the old one: the old Cloudinary image is deleted after the new URL is saved, using `avatarPublicId`. Size, count and type errors come back as 413 or 400 in the usual error shape.

To add uploads to another route, e.g. ticket attachments: `router.post("/", verifyJWT, upload.single("attachment"), handler)`, then call `uploadFile(req.file.path)` in the handler. Put `verifyJWT` before multer so unauthenticated requests never write to disk.

Every error has the same shape:

```json
{ "success": false, "statusCode": 400, "message": "Validation failed", "errors": [{ "field": "email", "message": "must be a valid email address" }] }
```

## Background jobs and email

When a ticket is assigned to an agent, the agent gets an email. The email is sent by a background job, so the assign request doesn't wait for it.

```
PATCH /tickets/:id/assign ──commit──▶ queue "email" (Redis) ──▶ email worker ──▶ Resend ──▶ agent
          (API process)                                         (npm run worker)
```

Two processes run side by side:

| Process | Command | What it does |
|---|---|---|
| API | `npm start` / `npm run dev` | Saves the assignment, then adds a `ticket-assigned` job to the `email` queue |
| Worker | `npm run worker` / `npm run dev:worker` | Takes jobs from the queue and sends them with Resend. You can run several; each job goes to one worker |

### Environment variables

| Variable | Used by | Notes |
|---|---|---|
| `REDIS_HOST`, `REDIS_PORT` | API and worker | Plus optional `REDIS_USERNAME`, `REDIS_PASSWORD`, `REDIS_TLS=true`. Or set `REDIS_URL` instead (`redis://…`, or `rediss://…` for TLS). If none is set, the API logs a warning on start and sends no emails |
| `RESEND_API_KEY` | worker | An API key with sending access |
| `EMAIL_FROM` | worker | Optional. An address on a domain verified in Resend, e.g. `ResolveHub <support@yourdomain.com>`. Without it, Resend's test sender `onboarding@resend.dev` is used, which **only delivers to your own Resend account email** |
| `APP_URL` | worker | Optional. Frontend URL; adds an "Open ticket" link (`APP_URL/tickets/:id`) |
| `EMAIL_MAX_SEND_RATE` | worker | Optional, default 2. Max emails per second (Resend's default limit is 2 requests/second) |
| `EMAIL_WORKER_CONCURRENCY` | worker | Optional, default 5. Jobs processed at once |

The worker won't start without Redis settings and `RESEND_API_KEY`. BullMQ's keys in Redis start with `resolvehub:`, so a Redis shared with other apps is fine.

### How the job behaves

- **Queued after the commit.** The worker always finds the saved assignment, and a rolled-back assignment never sends an email.
- **The response doesn't wait for Redis.** The job is added in the background. If Redis is down, the assignment still succeeds (200) and the API logs "Could not queue the assignment email…".
- **No email when an admin assigns a ticket to themselves.**
- **The job carries ids only** (`ticketId`, `agentId`, `assignedById`). The worker re-reads the ticket, so the email shows current details. It is skipped if the ticket was reassigned before it ran, the ticket was deleted, or the agent was deactivated.
- **Retries:** up to 5 attempts with exponential backoff (30s, 1m, 2m, 4m) for network errors, Resend rate limits and Resend 5xx errors.
- **No retry for permanent errors** such as `validation_error` (e.g. the test sender emailing someone else), `invalid_from_address` or `invalid_api_key`: the job fails at once. Quota errors (`daily_quota_exceeded`) aren't retried automatically either; retry the failed job once the quota resets.
- **Never sent twice:** the job id is `ticket-assigned-<ticketId>-<assignedAt>`, so the same assignment is queued only once. It is also sent to Resend as the idempotency key, so a retry after a successful send doesn't send the email again (Resend keeps keys for 24 hours).
- **Kept in Redis:** completed jobs for a day, failed jobs for a week, so you can inspect or retry them.
- **Graceful shutdown:** on Ctrl+C or SIGTERM the worker finishes its current jobs before exiting.

To add another email: add a job name to `EMAIL_JOBS` in `constants.js`, a template in `src/emails/`, a handler in `src/jobs/`, register it in `handlers` in `email.worker.js`, and a `queue…Email()` function in `email.queue.js`.
