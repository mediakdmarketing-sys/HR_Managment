// Provider status for Email (SMTP), WhatsApp (Meta Cloud API) and AI
// (CV reviewer: Google Gemini, or Groq). "Configured" only means the required settings are present; a provider is shown as
// connected only after a successful read-only connection check (nothing is sent) run by HR.
// Results are kept in memory (they reset when the server restarts). Only setting NAMES and
// safe messages are returned, never values, tokens or provider response text.
import { verifyRecruitmentSmtp } from "./mailService.js";
import { getEmailSyncStatus, getRecruitmentSmtpConfig, isRecruitmentEmailConfigured, isRecruitmentSmtpConfigured } from "./recruitmentEmailService.js";
import { verifyWhatsappConnection, whatsappStatus } from "../utils/whatsappProvider.js";
import { aiSummaryModel, aiSummaryProvider } from "../utils/aiSummaryClient.js";
import { realMessagingAllowed } from "../utils/runtimeEnvironment.js";
import { clearProviderResults, getProviderResult, recordProviderResult } from "../utils/providerHealth.js";
import { aiModel, cvReviewerProvider, isAiConfigured, PROVIDER_LABELS, verifyAiConnection } from "../utils/cvReviewerClient.js";

export const resetProviderChecks = () => clearProviderResults();

const SETUP = {
  email: [
    "Recruitment → Email Settings: SMTP host, port, user and app password of the recruiting mailbox (or SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS on the server).",
    "For Gmail / Google Workspace use an app password and port 465 (TLS).",
    "Set up SPF, DKIM and DMARC for the sending domain so emails are not marked as spam.",
  ],
  whatsapp: [
    "Used only for candidate interview reminders, to candidates with recorded WhatsApp consent. Bulk Send does not send WhatsApp.",
    "Meta Business account with business verification, a WhatsApp Business Account, and a phone number registered to the Cloud API (not used in the WhatsApp app).",
    "An approved message template for reminders with 7 body parameters in this order: candidate name, job title, date, time, time zone, interview mode, meeting link/address/phone.",
    "A permanent system-user access token with whatsapp_business_messaging; set WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_REMINDER_TEMPLATE (and WHATSAPP_TEMPLATE_LANGUAGE).",
    "For delivery status: a public HTTPS webhook at /api/webhooks/whatsapp, with WHATSAPP_APP_SECRET and WHATSAPP_WEBHOOK_VERIFY_TOKEN.",
    "A payment method on the WhatsApp Business Account: Meta charges per delivered template message.",
  ],
  ai: [
    "Create a Google Gemini API key (Google AI Studio) and set GEMINI_API_KEY on the server (optional CV_REVIEW_GEMINI_MODEL, default gemini-flash-latest), then restart it.",
    "Use a paid (billing-enabled) Gemini key for real CVs: on the free tier Google may use prompts to improve its products. HR approval is needed before CVs are sent.",
    "Groq is still supported: GROQ_API_KEY (optional GROQ_MODEL). With both keys set, CV_REVIEW_PROVIDER=gemini|groq chooses one.",
    "CVs must contain readable text: scanned PDFs and Word 97-2003 (.doc) files are stored but cannot be analysed.",
  ],
};

const lastCheck = (channel) => getProviderResult(channel);
const smtpMissing = () => {
  const smtp = getRecruitmentSmtpConfig();
  return [["host", "SMTP host"], ["user", "SMTP user"], ["password", "SMTP password"]].filter(([key]) => !smtp[key]).map(([, label]) => label)
    .concat(smtp.enabled === false ? ["SMTP is switched off in Email Settings"] : []);
};

const state = (configured, check) => {
  if (!configured) return "Not configured";
  if (!check) return "Configured, not verified";
  return check.ok ? "Connected" : "Connection failed";
};

// Receiving (IMAP): judged by the mailbox poller's real results, which log in every minute.
const IMAP_FRESH_MS = 15 * 60 * 1000;
const imapState = async () => {
  const configured = isRecruitmentEmailConfigured();
  if (!configured) return { configured: false, state: "Not configured" };
  const sync = await getEmailSyncStatus().catch(() => null);
  const last = Date.parse(sync?.lastSyncCompletedAt || "");
  const fresh = Number.isFinite(last) && Date.now() - last < IMAP_FRESH_MS;
  const failed = sync?.syncStatus === "Failed";
  return {
    configured: true,
    state: !Number.isFinite(last) ? "Configured, not verified" : failed ? "Connection failed" : fresh ? "Connected" : "Configured, not verified",
    lastSyncAt: sync?.lastSyncCompletedAt || null,
    lastSuccessfulSyncAt: sync?.lastSuccessfulSyncAt || null,
    lastError: sync?.lastError || null,
    errorsLast24h: sync?.errorsLast24h ?? null,
    note: Number.isFinite(last) && !fresh ? "No mailbox poll in the last 15 minutes (is the server running?)" : null,
  };
};
// Parts that are not set up are ignored; a provider is Connected only when every set-up part is.
const combine = (states) => {
  const active = states.filter((item) => item !== "Not configured");
  if (!active.length) return "Not configured";
  if (active.includes("Connection failed")) return "Connection failed";
  return active.every((item) => item === "Connected") ? "Connected" : "Configured, not verified";
};

export const providerStatus = async () => {
  const whatsapp = whatsappStatus();
  const smtpConfigured = isRecruitmentSmtpConfigured();
  const smtpState = state(smtpConfigured, lastCheck("email"));
  const imap = await imapState();
  return {
    email: {
      provider: "SMTP sending and IMAP receiving (Email Settings)", configured: smtpConfigured, missing: smtpConfigured ? [] : smtpMissing(),
      fromAddress: getRecruitmentSmtpConfig().user || null, state: combine([smtpState, imap.state]), lastCheck: lastCheck("email"),
      smtp: { state: smtpState }, imap,
      deliveryConfirmation: false, realSendingAllowed: realMessagingAllowed(), setup: SETUP.email,
    },
    whatsapp: {
      provider: whatsapp.provider, configured: whatsapp.configured, missing: whatsapp.missing, webhookMissing: whatsapp.webhookMissing,
      deliveryWebhookConfigured: whatsapp.deliveryWebhookConfigured, use: "Candidate interview reminders only (approved template, recorded consent)",
      bulkCampaigns: false, state: state(whatsapp.configured, lastCheck("whatsapp")), lastCheck: lastCheck("whatsapp"), setup: SETUP.whatsapp,
    },
    ai: {
      provider: PROVIDER_LABELS[cvReviewerProvider()] || "Google Gemini (CV reviewer)", configured: isAiConfigured(), missing: isAiConfigured() ? [] : ["GEMINI_API_KEY"], model: aiModel(),
      summaryProvider: PROVIDER_LABELS[aiSummaryProvider()] || null, summaryModel: aiSummaryModel(),
      state: state(isAiConfigured(), lastCheck("ai")), lastCheck: lastCheck("ai"), setup: SETUP.ai,
    },
  };
};

const CHECKS = {
  email: async () => {
    const result = await verifyRecruitmentSmtp(getRecruitmentSmtpConfig());
    return `Logged in to ${result.host}:${result.port} as ${result.user}`;
  },
  whatsapp: async ({ fetchImpl }) => {
    const result = await verifyWhatsappConnection({ fetchImpl });
    return `Meta accepted the token for ${result.displayPhoneNumber || "the phone number"}${result.verifiedName ? ` (${result.verifiedName})` : ""}${result.qualityRating ? `, quality ${result.qualityRating}` : ""}`;
  },
  ai: async ({ fetchImpl }) => {
    const result = await verifyAiConnection({ fetchImpl });
    const name = PROVIDER_LABELS[result.provider] || "The AI provider";
    return result.modelAvailable === false ? `The key works, but the model ${result.model} is not available to this account` : `${name} accepted the key; model ${result.model}`;
  },
};

/**
 * Runs the read-only check for one channel and records the result. Never sends a message.
 * Returns { ok, at, message }.
 */
// Runs the read-only check for every configured provider (used at server start and every few
// hours, so the status reflects real checks without anyone clicking). Never sends anything.
export const runConfiguredProviderChecks = async ({ fetchImpl = globalThis.fetch } = {}) => {
  const configured = { email: isRecruitmentSmtpConfigured(), whatsapp: whatsappStatus().configured, ai: isAiConfigured() };
  const results = {};
  for (const [channel, ready] of Object.entries(configured)) {
    if (ready) results[channel] = await verifyProvider(channel, { fetchImpl });
  }
  return results;
};

export const verifyProvider = async (channel, { fetchImpl = globalThis.fetch } = {}) => {
  const check = CHECKS[channel];
  if (!check) throw Object.assign(new Error("Unknown provider"), { code: "INVALID_PAYLOAD" });
  const at = new Date().toISOString();
  let result;
  try {
    const message = await check({ fetchImpl });
    result = { ok: !/not available/.test(message), at, message };
  } catch (error) {
    result = { ok: false, at, message: error.failure?.reason || error.message || "The connection check failed" };
  }
  recordProviderResult(channel, result);
  return result;
};
