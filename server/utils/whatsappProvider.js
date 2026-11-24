// Meta WhatsApp Business Cloud API. Used for candidate interview reminders only, with an
// approved message template (business-initiated messages outside the 24-hour customer
// service window must use approved templates) and only for candidates with recorded consent.
//
// Settings (names only; never logged or returned):
//   WHATSAPP_ACCESS_TOKEN        system-user token with whatsapp_business_messaging
//   WHATSAPP_PHONE_NUMBER_ID     the sending phone number's id
//   WHATSAPP_REMINDER_TEMPLATE   name of the approved reminder template
//   WHATSAPP_TEMPLATE_LANGUAGE   template language code (default "en")
//   WHATSAPP_GRAPH_VERSION       Graph API version (default "v23.0")
//   WHATSAPP_APP_SECRET          app secret, to verify webhook signatures
//   WHATSAPP_WEBHOOK_VERIFY_TOKEN token for the webhook verification handshake
//
// A successful API response means Meta ACCEPTED the message ("Sent"). "Delivered" is set
// only by Meta's delivery status webhook.
import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizePhone } from "./phoneNumber.js";
import { messagingFetch } from "./runtimeEnvironment.js";

const TIMEOUT_MS = 20_000;
const env = (name) => String(process.env[name] || "").trim();

// The approved template's body must use these parameters, in this order:
// {{1}} candidate name, {{2}} job title, {{3}} date, {{4}} time, {{5}} time zone,
// {{6}} interview mode, {{7}} meeting link / address / phone.
export const REMINDER_TEMPLATE_PARAMETERS = ["candidate_name", "job_title", "interview_date", "interview_time", "timezone", "interview_mode", "meeting_link"];

export const whatsappStatus = () => {
  const required = ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_REMINDER_TEMPLATE"];
  const missing = required.filter((name) => !env(name));
  const webhookMissing = ["WHATSAPP_APP_SECRET", "WHATSAPP_WEBHOOK_VERIFY_TOKEN"].filter((name) => !env(name));
  return {
    provider: "Meta WhatsApp Business Cloud API",
    configured: missing.length === 0,
    missing,
    deliveryWebhookConfigured: webhookMissing.length === 0,
    webhookMissing,
    templateName: env("WHATSAPP_REMINDER_TEMPLATE") || null,
    templateLanguage: env("WHATSAPP_TEMPLATE_LANGUAGE") || "en",
    templateParameters: REMINDER_TEMPLATE_PARAMETERS,
  };
};

const failure = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

// Meta expects the number in international format without "+".
export const whatsappNumber = (phone) => normalizePhone(phone)?.slice(1) || null;

/**
 * Sends the approved reminder template. Returns { status: "Sent", providerMessageId }.
 * `parameters` are the body values in REMINDER_TEMPLATE_PARAMETERS order.
 */
export const sendWhatsappTemplate = async ({ phone, parameters, fetchImpl }) => {
  const status = whatsappStatus();
  if (!status.configured) throw failure("WHATSAPP_NOT_CONFIGURED", "WhatsApp is not configured");
  const to = whatsappNumber(phone);
  if (!to) throw failure("WHATSAPP_INVALID_PHONE", "The phone number is not in international format");
  if (!Array.isArray(parameters) || parameters.length !== REMINDER_TEMPLATE_PARAMETERS.length || parameters.some((value) => !String(value || "").trim())) {
    throw failure("WHATSAPP_MISSING_VALUES", "Some reminder details are missing");
  }
  const url = `https://graph.facebook.com/${env("WHATSAPP_GRAPH_VERSION") || "v23.0"}/${encodeURIComponent(env("WHATSAPP_PHONE_NUMBER_ID"))}/messages`;
  const transport = fetchImpl || messagingFetch();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await transport(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${env("WHATSAPP_ACCESS_TOKEN")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "template",
        template: {
          name: status.templateName,
          language: { code: status.templateLanguage },
          components: [{ type: "body", parameters: parameters.map((value) => ({ type: "text", text: String(value).slice(0, 1000) })) }],
        },
      }),
      signal: controller.signal,
    });
  } catch {
    throw failure("WHATSAPP_UNAVAILABLE", "WhatsApp could not be reached");
  } finally {
    clearTimeout(timer);
  }
  let payload = {};
  try { payload = await response.json(); } catch { /* body not needed */ }
  if (!response.ok) {
    const code = response.status === 401 || response.status === 403 ? "WHATSAPP_AUTH_FAILED"
      : response.status === 429 ? "WHATSAPP_RATE_LIMITED"
        : response.status >= 500 ? "WHATSAPP_UNAVAILABLE" : "WHATSAPP_REJECTED";
    const message = {
      WHATSAPP_AUTH_FAILED: "WhatsApp rejected the configured access token",
      WHATSAPP_RATE_LIMITED: "WhatsApp's sending limit was reached",
      WHATSAPP_UNAVAILABLE: "WhatsApp is not responding",
      WHATSAPP_REJECTED: "WhatsApp rejected the message (check the template name, language and parameters)",
    }[code];
    // Meta's numeric error code is safe to keep for troubleshooting; the text is not stored.
    throw failure(code, message, { providerCode: Number(payload?.error?.code) || null });
  }
  return { status: "Sent", providerMessageId: payload?.messages?.[0]?.id || null };
};

// Webhook signature: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app secret, raw body).
export const verifyWebhookSignature = (rawBody, header) => {
  const secret = env("WHATSAPP_APP_SECRET");
  if (!secret || typeof header !== "string" || !header.startsWith("sha256=")) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("hex"));
  const received = Buffer.from(header.slice(7));
  return expected.length === received.length && timingSafeEqual(expected, received);
};

export const verifyWebhookHandshake = ({ mode, token }) =>
  mode === "subscribe" && Boolean(env("WHATSAPP_WEBHOOK_VERIFY_TOKEN")) && token === env("WHATSAPP_WEBHOOK_VERIFY_TOKEN");

// Meta's message statuses mapped to reminder delivery statuses.
export const statusFromWebhook = (value) => ({ sent: "Sent", delivered: "Delivered", read: "Delivered", failed: "Failed" }[value] || null);

/**
 * Read-only connection check: reads the sending phone number's details with the token.
 * Sends nothing. Returns { displayPhoneNumber, verifiedName, qualityRating } or throws.
 */
export const verifyWhatsappConnection = async ({ fetchImpl = globalThis.fetch } = {}) => {
  const status = whatsappStatus();
  if (!status.configured) throw failure("WHATSAPP_NOT_CONFIGURED", `WhatsApp is not configured (${status.missing.join(", ")})`);
  const url = `https://graph.facebook.com/${env("WHATSAPP_GRAPH_VERSION") || "v23.0"}/${encodeURIComponent(env("WHATSAPP_PHONE_NUMBER_ID"))}?fields=display_phone_number,verified_name,quality_rating`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetchImpl(url, { headers: { Authorization: `Bearer ${env("WHATSAPP_ACCESS_TOKEN")}` }, signal: controller.signal });
  } catch {
    throw failure("WHATSAPP_UNAVAILABLE", "Meta could not be reached");
  } finally { clearTimeout(timer); }
  if (!response.ok) {
    await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) throw failure("WHATSAPP_AUTH_FAILED", "Meta refused the access token (expired, or missing whatsapp_business_management permission)");
    if (response.status === 400 || response.status === 404) throw failure("WHATSAPP_REJECTED", "Meta did not find this phone number ID for the token");
    throw failure("WHATSAPP_UNAVAILABLE", "Meta is not responding");
  }
  const payload = await response.json().catch(() => ({}));
  return { displayPhoneNumber: payload.display_phone_number || null, verifiedName: payload.verified_name || null, qualityRating: payload.quality_rating || null };
};
