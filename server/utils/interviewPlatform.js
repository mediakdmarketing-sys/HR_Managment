// How an online interview is held (Zoom, WhatsApp Call or any other call link) and the check that the
// saved link fits the chosen platform. The link itself stays in the interview's `location` field, so
// every email, reminder and screen that already shows the meeting link keeps working.
export const INTERVIEW_PLATFORMS = ["Zoom", "WhatsApp Call", "Custom Call Link"];

// Wording used in "{{location_label}}" of invitations and reminders.
export const PLATFORM_LINK_LABELS = {
  Zoom: "Zoom meeting link",
  "WhatsApp Call": "WhatsApp call link",
  "Custom Call Link": "Call link",
};

const ZOOM_HOSTS = [/(^|\.)zoom\.us$/i, /(^|\.)zoom\.com$/i, /(^|\.)zoomgov\.com$/i];
const WHATSAPP_HOSTS = new Set(["call.whatsapp.com", "wa.me", "api.whatsapp.com", "web.whatsapp.com", "whatsapp.com", "www.whatsapp.com"]);

const hostIsAddress = (host) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":") || host === "localhost";

/**
 * Returns "" when the link is acceptable for the platform, otherwise a message for HR.
 * Rules for every platform: https only, no spaces, up to 500 characters, a real host name (no IP
 * address or localhost) and no username or password inside the address.
 */
export const meetingLinkMessage = (platform, value) => {
  const text = String(value ?? "").trim();
  if (!text) return "Enter the meeting or call link.";
  if (text.length > 500 || /\s/.test(text)) return "The link must be one web address of up to 500 characters, without spaces.";
  let url;
  try { url = new URL(text); } catch { return "The link is not a valid web address. Start it with https://"; }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:") return "The link must start with https://";
  if (url.username || url.password) return "The link must not contain a username or password.";
  if (!host.includes(".") || hostIsAddress(host)) return "The link must use a real web address, not an IP address.";
  if (platform === "Zoom" && !ZOOM_HOSTS.some((rule) => rule.test(host))) return "A Zoom link must be on zoom.us (for example https://zoom.us/j/123456789). Choose Custom Call Link for another service.";
  if (platform === "WhatsApp Call" && !WHATSAPP_HOSTS.has(host)) return "A WhatsApp Call link must be on call.whatsapp.com or wa.me. Choose Custom Call Link for another service.";
  return "";
};

/** The platform an interview is held on: the saved one, or Zoom for an older interview with a Zoom link. */
export const platformOf = (interview) => {
  if (!interview || interview.mode !== "Online") return null;
  if (INTERVIEW_PLATFORMS.includes(interview.platform)) return interview.platform;
  try {
    const host = new URL(String(interview.location || "")).hostname;
    return ZOOM_HOSTS.some((rule) => rule.test(host)) ? "Zoom" : null;
  } catch { return null; }
};

/** Throws INVALID_PAYLOAD when the platform or the link of an Online interview is not acceptable. */
export const assertInterviewMeeting = (interview) => {
  const bad = (message) => { throw Object.assign(new Error(message), { code: "INVALID_PAYLOAD" }); };
  const { platform, mode, location } = interview;
  if (platform !== undefined && platform !== null && !INTERVIEW_PLATFORMS.includes(platform)) {
    bad(`Interview platform must be one of: ${INTERVIEW_PLATFORMS.join(", ")}`);
  }
  if (mode === "Online" && platform && String(location ?? "").trim()) {
    const message = meetingLinkMessage(platform, location);
    if (message) bad(message);
  }
};
