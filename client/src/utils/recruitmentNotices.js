import { formatDateTime, fromInputValue, getUserZone } from "./userTime.js";
// Display helpers for recruitment emails sent once per record (application acknowledgement,
// interview invitation) and for the interview scheduler.

const when = (value) => {
  const date = new Date(value || "");
  return Number.isFinite(date.getTime()) ? formatDateTime(date) : "";
};

// { label, detail, tone, canSend, canResend } for an `acknowledgement` / `invitation` field.
export const noticeStatusLabel = (notice) => {
  if (!notice || !notice.status) return { label: "Not sent yet", detail: "", tone: "slate", canSend: true, canResend: false };
  switch (notice.status) {
    case "Sent":
      return { label: "Sent", detail: when(notice.at), tone: "green", canSend: false, canResend: true };
    case "Simulated":
      return { label: "Simulated (not delivered)", detail: when(notice.at), tone: "slate", canSend: false, canResend: true };
    case "Sending":
      return { label: "Sending…", detail: "", tone: "amber", canSend: false, canResend: false };
    case "Failed":
      return { label: "Failed", detail: notice.reason || "", tone: "red", canSend: true, canResend: false };
    case "Needs configuration":
      return { label: "Needs configuration", detail: notice.reason || "", tone: "amber", canSend: true, canResend: false };
    default:
      return { label: "Not sent", detail: notice.reason || "", tone: "amber", canSend: true, canResend: false };
  }
};

// "2026-11-30" + "10:30" on the signed-in user's clock -> ISO timestamp, or "" when invalid.
export const localDateTimeToIso = (date, time) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !/^\d{2}:\d{2}$/.test(time || "")) return "";
  return fromInputValue(`${date}T${time}`) || "";
};

export const browserTimeZone = () => {
  if (getUserZone()) return getUserZone();
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "local time";
  } catch {
    return "local time";
  }
};

// Eligible candidates filtered by a search term (name, email, job) and a job.
export const filterEligibleCandidates = (candidates, { search = "", jobId = "" } = {}) => {
  const term = search.trim().toLowerCase();
  return (Array.isArray(candidates) ? candidates : []).filter((candidate) => {
    if (jobId && !candidate.applications?.some((application) => application.jobId === jobId)) return false;
    if (!term) return true;
    return [candidate.name, candidate.email, ...(candidate.applications || []).map((application) => application.jobTitle)]
      .some((value) => String(value || "").toLowerCase().includes(term));
  });
};

// Which application a newly selected candidate's interview is for. Never a guess: the
// application for the job being filtered on, or the only application. With several and no
// filter match, HR must choose (CHOOSE_APPLICATION); with none, there is no job ("").
export const CHOOSE_APPLICATION = "__choose__";
export const defaultApplicationFor = (candidate, jobFilter = "") => {
  const applications = (candidate?.applications || []).filter((application) => !application.jobMissing);
  const forFilter = jobFilter && applications.find((application) => application.jobId === jobFilter);
  if (forFilter) return forFilter.applicationId;
  if (applications.length === 1) return applications[0].applicationId;
  if (applications.length > 1) return CHOOSE_APPLICATION;
  return "";
};

export const INTERVIEW_MODES = ["Online", "In person", "Phone"];

// How an online interview is held. The link is saved in the interview's "location" field, so every
// email and screen that shows the meeting link keeps working. Mirrors server/utils/interviewPlatform.js.
export const INTERVIEW_PLATFORMS = ["Zoom", "WhatsApp Call", "Custom Call Link"];
const PLATFORM_LINK_LABELS = { Zoom: "Zoom meeting link", "WhatsApp Call": "WhatsApp call link", "Custom Call Link": "Call link" };
const PLATFORM_HINTS = { Zoom: "https://zoom.us/j/…", "WhatsApp Call": "https://call.whatsapp.com/…", "Custom Call Link": "https://…" };
const ZOOM_HOST = /(^|\.)(zoom\.us|zoom\.com|zoomgov\.com)$/i;
const WHATSAPP_HOSTS = ["call.whatsapp.com", "wa.me", "api.whatsapp.com", "web.whatsapp.com", "whatsapp.com", "www.whatsapp.com"];
export const platformLinkHint = (platform) => PLATFORM_HINTS[platform] || "https://…";
export const platformOf = (interview) => {
  if (!interview || interview.mode !== "Online") return null;
  if (INTERVIEW_PLATFORMS.includes(interview.platform)) return interview.platform;
  try { return ZOOM_HOST.test(new URL(String(interview.location || "")).hostname) ? "Zoom" : null; } catch { return null; }
};
export const locationLabelFor = (mode, platform) =>
  (mode === "Online" && PLATFORM_LINK_LABELS[platform]) ||
  ({ Online: "Meeting link", "In person": "Address", Phone: "Phone number" }[mode] || "Location");
// "" when the link fits the platform, otherwise what HR should fix (the server checks the same rules).
export const meetingLinkMessage = (platform, value) => {
  const text = String(value ?? "").trim();
  if (!text) return "Enter the meeting or call link.";
  if (text.length > 500 || /\s/.test(text)) return "The link must be one web address of up to 500 characters, without spaces.";
  let url;
  try { url = new URL(text); } catch { return "The link is not a valid web address. Start it with https://"; }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:") return "The link must start with https://";
  if (url.username || url.password) return "The link must not contain a username or password.";
  if (!host.includes(".") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) return "The link must use a real web address, not an IP address.";
  if (platform === "Zoom" && !ZOOM_HOST.test(host)) return "A Zoom link must be on zoom.us (for example https://zoom.us/j/123456789). Choose Custom Call Link for another service.";
  if (platform === "WhatsApp Call" && !WHATSAPP_HOSTS.includes(host)) return "A WhatsApp Call link must be on call.whatsapp.com or wa.me. Choose Custom Call Link for another service.";
  return "";
};
// A link is only made clickable when it is a plain https address.
export const safeLink = (value) => { try { const url = new URL(String(value || "")); return url.protocol === "https:" ? url.href : ""; } catch { return ""; } };
