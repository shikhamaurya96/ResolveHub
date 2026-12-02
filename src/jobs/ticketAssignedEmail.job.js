import { Ticket, User } from "../models/index.js";
import { ticketAssignedEmail } from "../emails/ticketAssigned.email.js";
import { sendEmail } from "../utils/mailer.js";

// Job data: { ticketId, agentId, assignedById }.
// The ticket is re-read when the job runs, not when it was queued, so the email shows
// current details, and nothing is sent if the ticket was reassigned in the meantime.
const sendTicketAssignedEmail = async (job) => {
  const { ticketId, agentId, assignedById } = job.data;

  const ticket = await Ticket.findByPk(ticketId, {
    include: [
      { model: User, as: "customer", attributes: ["id", "fullName"] },
      { model: User, as: "assignedAgent", attributes: ["id", "fullName", "email", "isActive"] },
    ],
  });
  if (!ticket) return { skipped: "ticket no longer exists" };
  if (ticket.assignedAgentId !== agentId) return { skipped: "ticket was reassigned before the email was sent" };

  const agent = ticket.assignedAgent;
  if (!agent?.isActive) return { skipped: "agent is deactivated" };

  const assignedBy = assignedById ? await User.findByPk(assignedById, { attributes: ["fullName"] }) : null;

  const email = ticketAssignedEmail({
    ticket,
    agent,
    customer: ticket.customer,
    assignedBy,
    appUrl: process.env.APP_URL?.trim(),
  });
  // The job id is unique per assignment, so a retry after a successful send isn't sent twice.
  const emailId = await sendEmail({ to: agent.email, ...email, idempotencyKey: job.id });
  return { emailId };
};

export { sendTicketAssignedEmail };
