// The email an agent gets when a ticket is assigned to them.
// Returns { subject, html, text }; every value from users is HTML-escaped.

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const label = (value) => String(value ?? "").replace(/_/g, " ");

const excerpt = (text, max = 500) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);

const ticketAssignedEmail = ({ ticket, agent, customer, assignedBy, appUrl }) => {
  const number = ticket.ticketNumber;
  const link = appUrl ? `${appUrl.replace(/\/+$/, "")}/tickets/${ticket.id}` : null;
  const description = excerpt(ticket.description);
  const by = assignedBy?.fullName ? ` by ${assignedBy.fullName}` : "";

  const subject = `[${number}] Assigned to you: ${ticket.title}`;

  const details = [
    ["Ticket", number],
    ["Title", ticket.title],
    ["Priority", label(ticket.priority)],
    ["Category", label(ticket.category)],
    ["Customer", customer?.fullName ?? "Unknown"],
  ];

  const text = [
    `Hi ${agent.fullName},`,
    "",
    `A ticket has been assigned to you${by}.`,
    "",
    ...details.map(([k, v]) => `${k}: ${v}`),
    "",
    "Description:",
    description,
    ...(link ? ["", `Open the ticket: ${link}`] : []),
    "",
    "— ResolveHub",
  ].join("\n");

  const rows = details
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#666">${escapeHtml(k)}</td><td style="padding:4px 0"><strong>${escapeHtml(v)}</strong></td></tr>`
    )
    .join("");

  const html = `<!doctype html>
<html><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;line-height:1.5">
  <p>Hi ${escapeHtml(agent.fullName)},</p>
  <p>A ticket has been assigned to you${escapeHtml(by)}.</p>
  <table style="border-collapse:collapse;margin:8px 0 16px">${rows}</table>
  <p style="margin:0 0 4px;color:#666">Description</p>
  <p style="white-space:pre-wrap;margin:0 0 16px;padding:12px;background:#f5f5f5;border-radius:6px">${escapeHtml(description)}</p>
  ${link ? `<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 16px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px">Open ticket ${escapeHtml(number)}</a></p>` : ""}
  <p style="color:#888;font-size:12px">— ResolveHub</p>
</body></html>`;

  return { subject, html, text };
};

export { ticketAssignedEmail };
