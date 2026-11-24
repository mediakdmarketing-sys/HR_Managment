// Candidate text messaging. The only external messaging provider in this project is
// GoHighLevel (LeadConnector) SMS. It needs GHL_TOKEN and GHL_LOCATION_ID; without them
// messaging is "Not configured" and nothing is attempted.
//
// GoHighLevel sends messages to a contact, so the number is first matched to (or created
// as) a contact, then the SMS is sent to that contact. A successful response means the
// provider ACCEPTED the message ("Sent"); it is not proof of delivery. "Delivered" would
// require the provider's delivery webhooks, which are not configured here.
//
// Errors carry a code and a safe message only; provider response bodies and the token are
// never logged or returned.
import { messagingFetch } from "./runtimeEnvironment.js";

const GHL_BASE = "https://services.leadconnectorhq.com";
const GHL_VERSION = "2021-07-28";
const TIMEOUT_MS = 20_000;
export const SMS_SEGMENT_LENGTH = 160;
export const MAX_MESSAGE_LENGTH = 1_000;

export const messagingStatus = () => {
  const missing = ["GHL_TOKEN", "GHL_LOCATION_ID"].filter((name) => !String(process.env[name] || "").trim());
  return {
    channel: "SMS",
    provider: "GoHighLevel (LeadConnector) SMS",
    configured: missing.length === 0,
    missing,
    deliveryConfirmation: false, // no delivery webhook: "Sent" means accepted by the provider
  };
};

// Country calling codes where a trunk '0' immediately after the country code is invalid in E.164
// (e.g. +94 0742224763 -> +94 742224763). Ordered longest-first for prefix matching.
const TRUNK_ZERO_INVALID_CODES = [
  "998", "996", "995", "994", "993", "992", "977", "976", "975", "974", "973", "972", "971", "970",
  "968", "967", "966", "965", "964", "963", "962", "961", "960", "886", "880", "856", "855", "853", "852",
  "598", "597", "595", "593", "591", "507", "506", "505", "504", "503", "502", "423", "421", "420",
  "389", "387", "386", "385", "381", "380", "375", "374", "373", "372", "371", "370", "359", "358",
  "357", "356", "355", "354", "353", "352", "351", "268", "267", "266", "265", "264", "263", "262",
  "261", "260", "258", "257", "256", "255", "254", "253", "252", "251", "250", "249", "248", "244",
  "243", "242", "241", "240", "239", "238", "237", "236", "235", "234", "233", "232", "231", "230",
  "229", "228", "227", "226", "225", "224", "223", "222", "221", "220", "218", "216", "213", "212",
  "98", "95", "94", "93", "92", "91", "90", "86", "84", "82", "81", "66", "65", "64", "63", "62", "61", "60",
  "58", "57", "56", "55", "54", "53", "52", "51", "49", "48", "47", "46", "45", "44", "43", "41", "40",
  "36", "34", "33", "32", "31", "30", "27", "20", "7", "1",
];

const compactPhone = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "";
  let compact = raw.replace(/[\s().-]/g, "");
  if (compact.startsWith("00")) compact = `+${compact.slice(2)}`;
  return compact;
};

export const trunkZeroCountryCode = (value) => {
  const compact = compactPhone(value);
  if (!/^\+[1-9]\d{7,14}$/.test(compact)) return null;
  const digits = compact.slice(1);
  return TRUNK_ZERO_INVALID_CODES.find((code) => digits.startsWith(`${code}0`)) || null;
};

// International format (+<country code><number>) or null. Local numbers without a country
// code and trunk-zero numbers like +940742224763 are rejected rather than guessed.
export const normalizePhone = (value) => {
  const compact = compactPhone(value);
  if (!/^\+[1-9]\d{7,14}$/.test(compact)) return null;
  if (trunkZeroCountryCode(compact)) return null;
  if (compact.startsWith("+94") && compact.length !== 12) return null;
  return compact;
};

// Candidate phone variants for read-only GoHighLevel contact lookup of legacy stored numbers.
export const legacyGhlLookupPhones = (value) => {
  const valid = normalizePhone(value);
  if (valid) return [valid];
  const compact = compactPhone(value);
  if (!/^\+[1-9]\d{7,14}$/.test(compact)) return [];
  const cc = trunkZeroCountryCode(compact);
  if (!cc) return [compact];
  const stripped = `+${cc}${compact.slice(1 + cc.length).replace(/^0+/, "")}`;
  return stripped !== compact ? [compact, stripped] : [compact];
};

export const phoneProblem = (value) => {
  if (!String(value || "").trim()) return "Missing phone number";
  const cc = trunkZeroCountryCode(value);
  if (cc) {
    // FIX: Provide clear guidance for trunk-zero errors (e.g., +940742224763 → +94742224763)
    const compact = compactPhone(value);
    return `Remove the leading 0 after +${cc} (use international format without the trunk 0, e.g. +94 74 222 4763). Current: ${compact}`;
  }
  return normalizePhone(value) ? null : "Phone number must be in international format, e.g. +94 77 123 4567";
};

export const maskPhone = (value) => {
  const phone = normalizePhone(value) || String(value || "");
  if (phone.length < 6) return phone ? "••••" : "";
  return `${phone.slice(0, 3)} ••• ••${phone.slice(-3)}`;
};

export const smsSegments = (text) => Math.max(1, Math.ceil(String(text || "").length / SMS_SEGMENT_LENGTH));

const messagingError = (code, message) => Object.assign(new Error(message), { code });

const ghlRequest = async (path, body, fetchImpl) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetchImpl(`${GHL_BASE}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${String(process.env.GHL_TOKEN).trim()}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        Version: GHL_VERSION,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    throw messagingError("MESSAGING_UNAVAILABLE", "The SMS provider could not be reached");
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    await response.text().catch(() => "");
    const code = response.status === 401 || response.status === 403 ? "MESSAGING_AUTH_FAILED"
      : response.status === 429 ? "MESSAGING_RATE_LIMITED"
        : response.status >= 500 ? "MESSAGING_UNAVAILABLE" : "MESSAGING_REJECTED";
    const message = {
      MESSAGING_AUTH_FAILED: "The SMS provider rejected the configured credentials",
      MESSAGING_RATE_LIMITED: "The SMS provider's rate limit was reached",
      MESSAGING_UNAVAILABLE: "The SMS provider is not responding",
      MESSAGING_REJECTED: "The SMS provider rejected the message",
    }[code];
    throw Object.assign(messagingError(code, message), { status: response.status });
  }
  try { return await response.json(); } catch { return {}; }
};

/**
 * Sends one SMS. Returns { status: "Sent", providerMessageId } when the provider accepted it.
 * Throws MESSAGING_NOT_CONFIGURED / MESSAGING_INVALID_PHONE / MESSAGING_* on failure.
 */
export const sendSms = async ({ phone, message, name = "", email = "", fetchImpl }) => {
  const status = messagingStatus();
  if (!status.configured) throw messagingError("MESSAGING_NOT_CONFIGURED", "SMS delivery is not configured");
  const number = normalizePhone(phone);
  if (!number) throw messagingError("MESSAGING_INVALID_PHONE", "The phone number is not in international format");
  const text = String(message || "").trim();
  if (!text || text.length > MAX_MESSAGE_LENGTH) throw messagingError("MESSAGING_INVALID_MESSAGE", "The message is empty or too long");
  const locationId = String(process.env.GHL_LOCATION_ID).trim();
  const transport = fetchImpl || messagingFetch();
  const contact = await ghlRequest("/contacts/upsert", {
    locationId, phone: number, ...(name ? { name } : {}), ...(email ? { email } : {}),
  }, transport);
  const contactId = contact?.contact?.id || contact?.id;
  if (!contactId) throw messagingError("MESSAGING_REJECTED", "The SMS provider did not return a contact");
  const sent = await ghlRequest("/conversations/messages", { type: "SMS", contactId, message: text }, transport);
  return { status: "Sent", providerMessageId: sent?.messageId || sent?.id || null, conversationId: sent?.conversationId || null, contactId };
};

/**
 * Read-only connection check: reads the configured location with the token. Sends nothing.
 * Returns { locationName } or throws MESSAGING_* with a safe message. A 401/403 means the
 * token is wrong or lacks the locations.readonly scope.
 */
export const verifyGhlConnection = async ({ fetchImpl = globalThis.fetch } = {}) => {
  const status = messagingStatus();
  if (!status.configured) throw messagingError("MESSAGING_NOT_CONFIGURED", `SMS is not configured (${status.missing.join(", ")})`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetchImpl(`${GHL_BASE}/locations/${encodeURIComponent(String(process.env.GHL_LOCATION_ID).trim())}`, {
      headers: { Authorization: `Bearer ${String(process.env.GHL_TOKEN).trim()}`, Accept: "application/json", Version: GHL_VERSION },
      signal: controller.signal,
    });
  } catch {
    throw messagingError("MESSAGING_UNAVAILABLE", "The SMS provider could not be reached");
  } finally { clearTimeout(timer); }
  if (!response.ok) {
    await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) throw messagingError("MESSAGING_AUTH_FAILED", "GoHighLevel refused the token for this location (wrong token, wrong location ID, or missing locations.readonly scope)");
    if (response.status === 404 || response.status === 400) throw messagingError("MESSAGING_REJECTED", "GoHighLevel did not find this location ID");
    if (response.status === 429) throw messagingError("MESSAGING_RATE_LIMITED", "The SMS provider's rate limit was reached; try again later");
    throw messagingError("MESSAGING_UNAVAILABLE", "The SMS provider is not responding");
  }
  const payload = await response.json().catch(() => ({}));
  return { locationName: payload?.location?.name || payload?.name || null };
};

// ---- Reading messages back (GET only; nothing is sent or changed) ----

const ghlGet = async (pathAndQuery, fetchImpl) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetchImpl(`${GHL_BASE}${pathAndQuery}`, {
      headers: { Authorization: `Bearer ${String(process.env.GHL_TOKEN).trim()}`, Accept: "application/json", Version: GHL_VERSION },
      signal: controller.signal,
    });
  } catch {
    throw messagingError("MESSAGING_UNAVAILABLE", "The SMS provider could not be reached");
  } finally { clearTimeout(timer); }
  if (!response.ok) {
    await response.text().catch(() => "");
    const code = response.status === 401 || response.status === 403 ? "MESSAGING_AUTH_FAILED"
      : response.status === 429 ? "MESSAGING_RATE_LIMITED"
        : response.status >= 500 ? "MESSAGING_UNAVAILABLE" : "MESSAGING_REJECTED";
    throw Object.assign(messagingError(code, "The SMS provider could not return the messages"), { status: response.status });
  }
  try { return await response.json(); } catch { return {}; }
};

// GoHighLevel message status -> what HR sees. Only the provider's own status says Delivered.
const STATUS_MAP = {
  delivered: "Delivered", read: "Delivered", opened: "Delivered",
  failed: "Failed", undelivered: "Failed",
  sent: "Sent", pending: "Sent", scheduled: "Sent", connected: "Sent",
};
export const smsStatusFromProvider = (status) => STATUS_MAP[String(status || "").toLowerCase()] || "Sent";

// The provider's error text for a failed message (e.g. "Error 21408 - ..."), nothing else.
const providerErrorOf = (message) => {
  const value = message?.meta?.error || message?.error || message?.meta?.errorMessage || null;
  return value ? String(value).slice(0, 300) : null;
};

/**
 * SMS messages of a contact's GoHighLevel conversation(s), oldest first:
 * [{ providerMessageId, conversationId, direction: "inbound" | "outbound", text, status,
 *    providerStatus, error, at }]. GET requests only.
 */
export const listGhlSmsMessages = async ({ contactId = null, conversationId = null, fetchImpl = globalThis.fetch }) => {
  if (!messagingStatus().configured) throw messagingError("MESSAGING_NOT_CONFIGURED", "SMS is not configured");
  const locationId = String(process.env.GHL_LOCATION_ID).trim();
  let conversationIds = conversationId ? [conversationId] : [];
  if (!conversationIds.length && contactId) {
    const found = await ghlGet(`/conversations/search?locationId=${encodeURIComponent(locationId)}&contactId=${encodeURIComponent(contactId)}`, fetchImpl);
    conversationIds = (found?.conversations || []).map((item) => item.id).filter(Boolean).slice(0, 3);
  }
  const messages = [];
  for (const id of conversationIds) {
    const page = await ghlGet(`/conversations/${encodeURIComponent(id)}/messages?limit=50`, fetchImpl);
    const list = page?.messages?.messages || page?.messages || [];
    for (const message of Array.isArray(list) ? list : []) {
      if (!/SMS/i.test(String(message.messageType || message.type || ""))) continue;
      const inbound = message.direction === "inbound";
      messages.push({
        providerMessageId: message.id,
        conversationId: id,
        direction: inbound ? "inbound" : "outbound",
        text: typeof message.body === "string" ? message.body.slice(0, 2000) : "",
        status: inbound ? "Received" : smsStatusFromProvider(message.status),
        providerStatus: message.status || null,
        error: providerErrorOf(message),
        at: message.dateAdded || null,
      });
    }
  }
  return messages.filter((item) => item.providerMessageId).sort((a, b) => String(a.at).localeCompare(String(b.at)));
};

// The GoHighLevel contact for a phone number (GET; never creates one). Null when none.
export const findGhlContactId = async ({ phone, fetchImpl = globalThis.fetch }) => {
  if (!messagingStatus().configured) return null;
  const candidates = legacyGhlLookupPhones(phone);
  if (!candidates.length) return null;
  const locationId = String(process.env.GHL_LOCATION_ID).trim();
  for (const number of candidates) {
    const found = await ghlGet(`/contacts/search/duplicate?locationId=${encodeURIComponent(locationId)}&number=${encodeURIComponent(number)}`, fetchImpl);
    if (found?.contact?.id) return found.contact.id;
  }
  return null;
};
