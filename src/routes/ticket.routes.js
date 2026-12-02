import { Router } from "express";
import {
  createTicket,
  listTickets,
  getTicket,
  getTicketProgress,
  updateTicket,
  assignTicket,
  changeTicketStatus,
  changeTicketPriority,
  addComment,
} from "../controllers/ticket.controller.js";
import { verifyJWT, requirePermission } from "../middlewares/auth.middleware.js";
import { validateBody, validateQuery } from "../middlewares/validate.middleware.js";
import { schemas } from "../utils/validators.js";

const router = Router();

// Every ticket route needs a logged-in user. requirePermission passes when the role has
// any of the listed permissions; the controller then checks which tickets it covers
// (own / assigned / all).
router.use(verifyJWT);

const canRead = requirePermission("ticket.read.all", "ticket.read.assigned", "ticket.read.own");

router
  .route("/")
  .post(requirePermission("ticket.create"), validateBody(schemas.createTicket), createTicket)
  .get(canRead, validateQuery(schemas.listTickets), listTickets);

router
  .route("/:id")
  .get(canRead, getTicket)
  .patch(requirePermission("ticket.update.own"), validateBody(schemas.updateTicket), updateTicket);

router.get("/:id/progress", canRead, getTicketProgress);

// Only roles with ticket.assign (admins by default) can assign tickets to agents.
router.patch("/:id/assign", requirePermission("ticket.assign"), validateBody(schemas.assignTicket), assignTicket);

router.patch(
  "/:id/status",
  requirePermission("ticket.status.all", "ticket.status.assigned", "ticket.close.own"),
  validateBody(schemas.changeTicketStatus),
  changeTicketStatus
);
router.patch(
  "/:id/priority",
  requirePermission("ticket.priority.all", "ticket.priority.assigned"),
  validateBody(schemas.changeTicketPriority),
  changeTicketPriority
);

router.post(
  "/:id/comments",
  requirePermission("ticket.comment.all", "ticket.comment.assigned", "ticket.comment.own"),
  validateBody(schemas.addTicketComment),
  addComment
);

export default router;
