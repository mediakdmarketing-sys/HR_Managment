// Provider status and read-only connection checks for SMTP, Meta WhatsApp
// and Groq. Every provider is a fake (nodemailer and fetch are replaced); nothing is sent and
// no real service is contacted. "Connected" is only shown after a successful check.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) {
  if (/^(SMTP_|GHL_|WHATSAPP_|GROQ_|RECRUITMENT_EMAIL_|IMAP_)/.test(name)) delete process.env[name];
}
const SECRETS = { GHL_TOKEN: "ghl-secret-token-123", WHATSAPP_ACCESS_TOKEN: "meta-secret-token-456", GROQ_API_KEY: "gsk_secret_key_789", SMTP_PASS: "smtp-secret-pass-000" };

const smtp = { verifyError: null, verified: 0, sent: 0 };
mock.module("nodemailer", { defaultExport: { createTransport: () => ({
  verify: async () => { smtp.verified += 1; if (smtp.verifyError) throw smtp.verifyError; return true; },
  sendMail: async () => { smtp.sent += 1; return {}; },
  close() {},
}) } });
// The mailbox poller's sync status record, as Firestore would return it.
const sync = { rows: [] };
mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore: { list: async () => sync.rows } } });

const requests = [];
const replies = {};
const fakeFetch = async (url, options = {}) => {
  requests.push({ url: String(url), method: options.method || "GET", headers: options.headers || {} });
  const match = Object.keys(replies).find((prefix) => String(url).startsWith(prefix));
  const reply = match ? replies[match] : { status: 404, body: {} };
  return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200 });
};

let service;
before(async () => { service = await import("../services/providerStatusService.js"); });
after(() => mock.reset());
beforeEach(() => {
  for (const name of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "GHL_TOKEN", "GHL_LOCATION_ID", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_REMINDER_TEMPLATE", "GROQ_API_KEY", "GEMINI_API_KEY", "CV_REVIEW_PROVIDER"]) delete process.env[name];
  service.resetProviderChecks();
  requests.length = 0;
  for (const key of Object.keys(replies)) delete replies[key];
  Object.assign(smtp, { verifyError: null, verified: 0, sent: 0 });
  for (const name of ["RECRUITMENT_EMAIL_HOST", "RECRUITMENT_EMAIL_USER", "RECRUITMENT_EMAIL_PASSWORD"]) delete process.env[name];
  sync.rows = [];
});

test("without settings every provider is Not configured and names what is missing", async () => {
  const status = await service.providerStatus();
  assert.equal(status.email.state, "Not configured");
  assert.deepEqual(status.email.missing, ["SMTP host", "SMTP user", "SMTP password"]);
  assert.equal(status.sms, undefined, "SMS no longer exists as a provider");
  assert.deepEqual(status.whatsapp.missing, ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_REMINDER_TEMPLATE"]);
  assert.equal(status.whatsapp.bulkCampaigns, false);
  assert.match(status.whatsapp.use, /interview reminders only/);
  assert.deepEqual(status.ai.missing, ["GEMINI_API_KEY"]);
  for (const channel of ["email", "whatsapp", "ai"]) {
    assert.ok(status[channel].setup.length > 0, `${channel} has setup guidance`);
    const result = await service.verifyProvider(channel, { fetchImpl: fakeFetch });
    assert.equal(result.ok, false);
  }
  assert.equal(requests.length, 0, "a provider was contacted without settings");
});

test("settings present is only 'Configured, not verified'; a successful check is 'Connected'", async () => {
  Object.assign(process.env, { WHATSAPP_ACCESS_TOKEN: SECRETS.WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID: "123", WHATSAPP_REMINDER_TEMPLATE: "interview_reminder", GROQ_API_KEY: SECRETS.GROQ_API_KEY, SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_USER: "hr@example.test", SMTP_PASS: SECRETS.SMTP_PASS });
  const before = await service.providerStatus();
  for (const channel of ["email", "whatsapp", "ai"]) assert.equal(before[channel].state, "Configured, not verified", channel);

  replies["https://graph.facebook.com/v23.0/123"] = { body: { display_phone_number: "+94 11 000 0000", verified_name: "KD", quality_rating: "GREEN" } };
  replies["https://api.groq.com/openai/v1/models"] = { body: { data: [{ id: "llama-3.3-70b-versatile" }] } };
  const results = {};
  for (const channel of ["email", "whatsapp", "ai"]) results[channel] = await service.verifyProvider(channel, { fetchImpl: fakeFetch });
  assert.deepEqual(Object.values(results).map((result) => result.ok), [true, true, true]);
  assert.match(results.whatsapp.message, /quality GREEN/);
  const after = await service.providerStatus();
  for (const channel of ["email", "whatsapp", "ai"]) assert.equal(after[channel].state, "Connected", channel);

  // Only reads were made; nothing was sent.
  assert.equal(smtp.sent, 0);
  assert.equal(smtp.verified, 1);
  assert.ok(requests.every((request) => request.method === "GET"), "a check sent a message");
  assert.equal(requests.some((request) => /messages|conversations|chat\/completions/.test(request.url)), false);
  const visible = JSON.stringify({ status: after, results });
  for (const secret of Object.values(SECRETS)) assert.equal(visible.includes(secret), false, "a secret was returned");
});

test("failed checks are 'Connection failed' with a safe reason", async () => {
  Object.assign(process.env, { GROQ_API_KEY: SECRETS.GROQ_API_KEY, SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_USER: "hr@example.test", SMTP_PASS: SECRETS.SMTP_PASS });
  replies["https://api.groq.com/openai/v1/models"] = { body: { data: [{ id: "some-other-model" }] } };
  smtp.verifyError = Object.assign(new Error(`535-5.7.8 Username and Password not accepted ${SECRETS.SMTP_PASS}`), { code: "EAUTH", responseCode: 535, response: "535-5.7.8 Username and Password not accepted" });
  await assert.rejects(service.verifyProvider("sms", { fetchImpl: fakeFetch }), /Unknown provider/);
  const ai = await service.verifyProvider("ai", { fetchImpl: fakeFetch });
  const email = await service.verifyProvider("email", { fetchImpl: fakeFetch });
  assert.equal(ai.ok, false);
  assert.match(ai.message, /model llama-3.3-70b-versatile is not available/);
  assert.equal(email.ok, false);
  assert.match(email.message, /refused the login.*SMTP 535 5\.7\.8/);
  const status = await service.providerStatus();
  assert.equal(status.email.state, "Connection failed");
  for (const secret of Object.values(SECRETS)) assert.equal(JSON.stringify({ status, ai, email }).includes(secret), false);
});

test("an unknown provider is refused", async () => {
  await assert.rejects(service.verifyProvider("fax"), /Unknown provider/);
});

const useImap = () => Object.assign(process.env, { RECRUITMENT_EMAIL_HOST: "imap.example.test", RECRUITMENT_EMAIL_USER: "hr@example.test", RECRUITMENT_EMAIL_PASSWORD: "imap-secret-111" });
const syncRecord = (value) => { sync.rows = [{ key: "email_sync_status", value }]; };

test("receiving (IMAP) is judged by the mailbox poller's real results", async () => {
  useImap();
  const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
  syncRecord({ syncStatus: "Success", lastSyncCompletedAt: minutesAgo(1), lastSuccessfulSyncAt: minutesAgo(1), totalErrorCount: 554, recentErrors: [{ at: minutesAgo(30), count: 2, detail: "UID9: timeout" }] });
  let status = await service.providerStatus();
  assert.equal(status.email.imap.state, "Connected");
  assert.equal(status.email.imap.errorsLast24h, 2, "recent errors are counted separately from the total");
  syncRecord({ syncStatus: "Success", lastSyncCompletedAt: minutesAgo(60) });
  status = await service.providerStatus();
  assert.equal(status.email.imap.state, "Configured, not verified");
  assert.match(status.email.imap.note, /No mailbox poll in the last 15 minutes/);
  syncRecord({ syncStatus: "Failed", lastSyncCompletedAt: minutesAgo(1), lastError: "IMAP connection failed: Invalid credentials" });
  status = await service.providerStatus();
  assert.equal(status.email.imap.state, "Connection failed");
  assert.equal(status.email.state, "Connection failed");
  assert.equal(JSON.stringify(status).includes("imap-secret-111"), false);
});

test("email is Connected only when the SMTP check and IMAP receiving both work", async () => {
  useImap();
  Object.assign(process.env, { SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_USER: "hr@example.test", SMTP_PASS: SECRETS.SMTP_PASS });
  syncRecord({ syncStatus: "Success", lastSyncCompletedAt: new Date().toISOString() });
  assert.equal((await service.providerStatus()).email.state, "Configured, not verified", "SMTP not yet checked");
  const results = await service.runConfiguredProviderChecks({ fetchImpl: fakeFetch });
  assert.deepEqual(Object.keys(results), ["email"], "only configured providers are checked");
  assert.equal(smtp.sent, 0);
  const status = await service.providerStatus();
  assert.equal(status.email.smtp.state, "Connected");
  assert.equal(status.email.state, "Connected");
});
