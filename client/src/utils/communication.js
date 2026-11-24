// Display helpers for Bulk Send, Bulk Send History and Email Templates & Automation.

// Bulk Send is email only. Earlier campaigns that used text messages (SMS) keep their history.
export const CHANNEL_OPTIONS = [
  { id: "email", label: "Email" },
];
const LEGACY_CHANNEL_LABELS = { message: "SMS (discontinued)", both: "Email + SMS (discontinued)" };

export const RECIPIENT_GROUPS = [
  { id: "all", label: "All eligible candidates" },
  { id: "job", label: "Candidates for a job" },
  { id: "shortlisted", label: "Shortlisted candidates" },
  { id: "status", label: "Candidates with an application status" },
  { id: "manual", label: "Selected candidates" },
];

export { APPLICATION_STATUSES } from "./applicationStatus.js";

export const CAMPAIGN_FILTERS = [
  { id: "all", label: "All campaigns" },
  { id: "email", label: "Email campaigns" },
  { id: "successful", label: "Successful" },
  { id: "partial", label: "Partially successful" },
  { id: "failed", label: "Failed" },
  { id: "simulated", label: "Simulated" },
  { id: "not-configured", label: "Not configured" },
];

export const CAMPAIGN_PLACEHOLDERS = [
  "candidate_name", "job_title", "company_name", "application_date", "interview_date", "interview_time",
  "interview_mode", "meeting_link", "hr_contact",
];

export const EVENT_LABELS = {
  application_received: "Application received",
  interview_scheduled: "Interview scheduled",
  candidate_shortlisted: "Candidate shortlisted",
  candidate_rejected: "Candidate rejected",
};

const TONES = {
  Sent: "green", Delivered: "green", Completed: "green",
  Simulated: "slate",
  Failed: "red", Bounced: "red",
  "Partially successful": "amber", Sending: "amber", Queued: "amber", Pending: "amber",
  "Not sent": "amber", "Needs configuration": "amber", "Not configured": "slate",
};
export const statusTone = (status) => TONES[status] || "slate";

export const channelLabel = (channel) => CHANNEL_OPTIONS.find((option) => option.id === channel)?.label || LEGACY_CHANNEL_LABELS[channel] || channel || "";

// Client-side preview with clearly marked sample values (never used for sending).
// The canonical name for a placeholder as written: the same rules as the server
// (recruitmentTemplates.js). Aliases such as {{FirstName}} come from the template
// (template.aliases); case is ignored, so {{firstname}} is {{first_name}} too.
export const canonicalPlaceholder = (name, allowed = [], aliases = {}) => {
  if (aliases[name]) return aliases[name];
  if (allowed.includes(name)) return name;
  const lower = String(name).toLowerCase();
  const alias = Object.keys(aliases).find((key) => key.toLowerCase() === lower);
  if (alias) return aliases[alias];
  return allowed.find((item) => item.toLowerCase() === lower) || name;
};

export const renderSample = (text, sampleValues = {}, aliases = {}, allowed = Object.keys(sampleValues)) =>
  String(text || "").replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (match, name) => sampleValues[canonicalPlaceholder(name, allowed, aliases)] ?? match);

// Placeholders the template cannot fill, as written: unknown names, malformed fields such as
// {{First Name}}, and the PDF's bracket tokens such as [Company Name].
export const unknownPlaceholders = (text, allowed, aliases = {}) => {
  const value = String(text || "");
  const found = [];
  for (const match of value.matchAll(/\{\{([^{}]*)\}\}/g)) {
    const written = match[1].trim();
    if (!/^[a-zA-Z_]+$/.test(written) || !allowed.includes(canonicalPlaceholder(written, allowed, aliases))) found.push(`{{${written}}}`);
  }
  for (const token of ["[DATE/TIME]", "[Company Name]", "[Recruiter Name]", "[Phone Number]"]) {
    if (value.toLowerCase().includes(token.toLowerCase())) found.push(token);
  }
  return [...new Set(found)];
};

// "2 sent · 1 failed" style summary for one channel's counts.
export const countsSummary = (counts) => {
  if (!counts) return "—";
  const parts = [
    counts.sent && `${counts.sent} sent`,
    counts.failed && `${counts.failed} failed`,
    counts.simulated && `${counts.simulated} simulated`,
    counts.notConfigured && `${counts.notConfigured} not configured`,
    counts.notSent && `${counts.notSent} not sent`,
    counts.pending && `${counts.pending} pending`,
  ].filter(Boolean);
  return parts.join(" · ") || "—";
};

export const newConfirmationKey = () =>
  (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`).replace(/[^A-Za-z0-9-]/g, "");
