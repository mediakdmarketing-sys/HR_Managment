import { formatDate, formatDateTime, formatTime, userDateOf } from "./userTime.js";
// Presentation helpers for the recruitment mailbox. Data comes from GET /recruitment/mail.

export const MAIL_BOXES = [
  { id: "inbox", label: "Inbox" },
  { id: "sent", label: "Sent" },
  { id: "trash", label: "Trash" },
];

export const MAIL_FILTERS = {
  inbox: [
    { id: "all", label: "All mail" },
    { id: "unread", label: "Unread" },
    { id: "read", label: "Read" },
    { id: "attachments", label: "With attachments" },
    { id: "needs-review", label: "Needs review" },
    { id: "replied", label: "Replied" },
    { id: "not-replied", label: "Not replied" },
  ],
  sent: [
    { id: "all", label: "All sent" },
    { id: "delivered", label: "Delivered" },
    { id: "failed", label: "Failed" },
    { id: "simulated", label: "Simulated (not sent)" },
  ],
  trash: [{ id: "all", label: "Everything in Trash" }],
};

export const filtersForBox = (box) => MAIL_FILTERS[box] || MAIL_FILTERS.inbox;

const displayAddress = (name, email) => {
  const cleanName = String(name || "").trim();
  const cleanEmail = String(email || "").trim();
  if (cleanName && cleanEmail && cleanName.toLowerCase() !== cleanEmail.toLowerCase()) return `${cleanName} <${cleanEmail}>`;
  return cleanName || cleanEmail;
};

// Who a list row is "about": the sender for received mail, the recipient for sent mail.
export const mailCounterparty = (mail) => {
  if (!mail) return "";
  // A linked candidate's confirmed name is shown instead of the sender's account display name.
  if (mail.kind === "received") return mail.candidateName || mail.fromName || mail.fromEmail || "Unknown sender";
  return `To: ${mail.toName || mail.toEmail || "unknown recipient"}`;
};

export const mailFromLine = (mail) =>
  mail.kind === "received"
    ? displayAddress(mail.fromName, mail.fromEmail) || "Unknown sender"
    : displayAddress(mail.fromName ? (mail.fromIsIdentity ? mail.fromName : `${mail.fromName} (HRMS)`) : "", mail.fromEmail) || "HRMS";

export const mailToLine = (mail) =>
  mail.kind === "received"
    ? mail.toEmail || "Recruitment mailbox"
    : displayAddress(mail.toName, mail.toEmail) || "Unknown recipient";

// Mirrors the server's subject rule so the composer shows exactly what will be sent.
export const replySubject = (subject) => {
  const clean = String(subject || "").trim();
  if (!clean) return "Re: (no subject)";
  return /^re:/i.test(clean) ? clean : `Re: ${clean}`;
};

export const replyRecipient = (mail) => {
  if (!mail || mail.kind === "legacy-sent") return "";
  return mail.kind === "received" ? mail.fromEmail || "" : mail.toEmail || "";
};

export const canReply = (mail) => Boolean(mail && mail.kind !== "legacy-sent" && !mail.deletedAt && replyRecipient(mail));

// Badge for a message's delivery or processing state; null when there is nothing to flag.
export const mailBadge = (mail) => {
  if (!mail) return null;
  if (mail.kind === "received") {
    if (mail.processingStatus === "Failed") return { label: "Processing failed", tone: "red" };
    if (mail.processingStatus === "Needs Review") return { label: "Needs review", tone: "amber" };
    // Kept for HR, but nothing was started for them.
    if (mail.processingStatus === "Imported") return { label: "Earlier message", tone: "slate" };
    if (mail.processingStatus === "Not recruitment") return { label: "Not an application", tone: "slate" };
    if (mail.lastRepliedAt) return { label: "Replied", tone: "teal" };
    return null;
  }
  if (mail.simulated || mail.status === "Simulated") return { label: "Simulated — not sent", tone: "slate" };
  if (mail.status === "Failed") return { label: "Failed", tone: "red" };
  if (mail.status === "Sending") return { label: "Sending", tone: "amber" };
  if (mail.status === "Sent" || mail.status === "Delivered") return { label: "Sent", tone: "green" };
  return mail.status ? { label: mail.status, tone: "slate" } : null;
};

export const formatFileSize = (bytes) => {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round((size / 1024) * 10) / 10} KB`;
  return `${Math.round((size / (1024 * 1024)) * 10) / 10} MB`;
};

export const formatMailDate = (value, now = new Date()) => {
  const date = new Date(value || "");
  if (!Number.isFinite(date.getTime())) return "";
  const sameDay = userDateOf(date) === userDateOf(now);
  return sameDay
    ? formatTime(date, { hour: "2-digit", minute: "2-digit" })
    : formatDate(date, { day: "numeric", month: "short", year: userDateOf(date).slice(0, 4) === userDateOf(now).slice(0, 4) ? undefined : "numeric" });
};

export const formatMailDateTime = (value) => {
  const date = new Date(value || "");
  return Number.isFinite(date.getTime()) ? formatDateTime(date) : "";
};

export const emptyMessage = (box, { search, filter }) => {
  if (search || (filter && filter !== "all")) return "No emails match your search or filter.";
  if (box === "sent") return "No emails have been sent from the HRMS yet.";
  if (box === "trash") return "Trash is empty.";
  return "No recruitment emails received yet.";
};

const mailTime = (mail) => Date.parse(mail?.date || mail?.sentAt || mail?.receivedAt || "") || 0;
export const mailKey = (mail) => `${mail.kind}-${mail.id}`;

/**
 * A conversation for the reader: each message once, oldest to newest, with the newest marked
 * `latest`. Only the newest and the message HR opened start expanded; older ones collapse.
 */
export const conversationMessages = (thread, selected) => {
  const seen = new Set();
  const unique = (Array.isArray(thread) ? thread : []).filter((mail) => {
    if (!mail?.id) return false;
    const key = mailKey(mail);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const ordered = unique.map((mail, index) => ({ mail, index }))
    .sort((a, b) => mailTime(a.mail) - mailTime(b.mail) || a.index - b.index)
    .map(({ mail }) => mail);
  const latestKey = ordered.length ? mailKey(ordered[ordered.length - 1]) : null;
  const selectedKey = selected ? mailKey(selected) : null;
  return ordered.map((mail) => ({
    mail,
    key: mailKey(mail),
    latest: mailKey(mail) === latestKey,
    selected: mailKey(mail) === selectedKey,
    incoming: mail.kind === "received",
    initiallyOpen: mailKey(mail) === latestKey || mailKey(mail) === selectedKey,
  }));
};

// ---- mailbox check status and results ----

// Colours for the status words the server reports for each mailbox.
export const SYNC_STATUS_TONES = {
  Synced: "bg-emerald-50 text-emerald-800",
  Connected: "bg-sky-50 text-sky-800",
  Syncing: "bg-amber-50 text-amber-800",
  Error: "bg-red-50 text-red-700",
  Disabled: "bg-slate-100 text-slate-500",
  "Not synced": "bg-slate-100 text-slate-600",
};
export const syncStatusTone = (status) => SYNC_STATUS_TONES[status] || SYNC_STATUS_TONES["Not synced"];

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

// What a "Check mailbox" answer says, for the message shown to HR. `labelOf(id)` names a mailbox.
// Success is only claimed when every mailbox that was checked finished without an error.
export const summariseMailboxCheck = (result, labelOf = (id) => id) => {
  const checked = Array.isArray(result?.mailboxes) ? result.mailboxes : [result].filter(Boolean);
  const lines = checked.map((item) => {
    const name = labelOf(item.mailboxId);
    if (item.skipped) {
      if (item.reason === "locked") return { ok: true, text: `${name}: a check is already running.` };
      if (item.reason === "disabled") return { ok: true, text: `${name}: incoming mail is switched off.` };
      return { ok: true, text: `${name}: incoming mail is not set up.` };
    }
    if (item.success === false) return { ok: false, text: `${name}: ${item.error || "the check failed."}` };
    const saved = Number(item.processedCount) || 0;
    return { ok: true, text: `${name}: checked, ${saved ? `${plural(saved, "message")} saved` : "no new messages"}.` };
  });
  return { ok: lines.every((line) => line.ok), lines, text: lines.map((line) => line.text).join(" ") || "No mailbox was checked." };
};
