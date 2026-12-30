// Candidate interview reminders by email and WhatsApp (Meta Cloud API), WhatsApp consent, and
// the WhatsApp delivery webhook.
//
// SIMULATED ONLY: nodemailer is an in-memory fake and the Meta Graph API is a fake endpoint
// inside this test; no email or WhatsApp message is sent. Firestore is in-memory.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { format } from "node:util";
import { after, before, beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) {
  if (/^(SMTP_|IMAP_|RECRUITMENT_EMAIL_|RECRUITMENT_TIMEZONE|GROQ_|GHL_|WHATSAPP_)/.test(name)) delete process.env[name];
}
const useSmtp = () => Object.assign(process.env, { SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_USER: "recruiting@example.test", SMTP_PASS: "Fake-Smtp-Pass-31" });
const FAKE_TOKEN = "EAAfake-token-not-real";
const APP_SECRET = "fake-app-secret";
const useWhatsapp = () => Object.assign(process.env, {
  WHATSAPP_ACCESS_TOKEN: FAKE_TOKEN, WHATSAPP_PHONE_NUMBER_ID: "1234567890", WHATSAPP_REMINDER_TEMPLATE: "interview_reminder_v1",
  WHATSAPP_TEMPLATE_LANGUAGE: "en", WHATSAPP_APP_SECRET: APP_SECRET, WHATSAPP_WEBHOOK_VERIFY_TOKEN: "fake-verify-token",
});

const transport = { sent: [] };
const fakeNodemailer = {
  createTransport() {
    return { async sendMail(message) { transport.sent.push(message); return { messageId: message.messageId }; }, async verify() { return true; }, close() {} };
  },
};
// Fake Meta Graph API.
// The provider below is a fake behind globalThis.fetch; a test machine must opt in to reach it.
process.env.ALLOW_REAL_MESSAGES = "true";
const meta = { requests: [], reply: null };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  if (String(url).startsWith("https://graph.facebook.com/")) {
    meta.requests.push({ url: String(url), headers: options.headers, body: JSON.parse(options.body) });
    const reply = meta.reply || { status: 200, body: { messaging_product: "whatsapp", messages: [{ id: `wamid.fake${meta.requests.length}` }] } };
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  }
  return realFetch(url, options);
};

let database;
let reminders;
let baseUrl;
let httpServer;
const HOUR = 60 * 60 * 1000;
const inDays = (days) => { const date = new Date(Date.now() + days * 24 * HOUR); date.setUTCHours(5, 0, 0, 0); return date.toISOString(); };

const seed = () => ({
  recruitmentJobs: { job1: { title: "Software Developer", status: "Open", createdAt: "2026-01-01T00:00:00.000Z" } },
  recruitmentCandidates: {
    ann: { name: "Ann Perera", nameSource: "cv", email: "ann@example.test", phone: "+94 77 123 4567", status: "New", createdAt: "2026-11-01T00:00:00.000Z" },
  },
  recruitmentApplications: { app1: { candidateId: "ann", jobId: "job1", status: "Shortlisted", createdAt: "2026-11-01T00:00:00.000Z" } },
  employees: {},
});
const quiet = async (work) => {
  const originals = {};
  const output = [];
  for (const method of ["log", "info", "warn", "error"]) { originals[method] = console[method]; console[method] = (...args) => output.push(format(...args)); }
  try { return { result: await work(), output: output.join("\n") }; } finally { Object.assign(console, originals); }
};
const call = async (method, path, body, headers = {}) => {
  const response = await realFetch(`${baseUrl}${path}`, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* plain text */ }
  return { status: response.status, text, json };
};
const api = (method, path, body) => call(method, `/api/recruitment${path}`, body);
const rows = (name) => Object.entries(database.dump(name)).map(([id, data]) => ({ id, ...data }));
const candidateReminders = () => rows("recruitmentReminders").filter((item) => item.audience === "candidate");
const turnOn = (flags) => api("PUT", "/reminders/settings", { offsetsMinutes: [1440, 60], hrInApp: false, hrEmail: false, candidateEmail: false, candidateWhatsapp: false, ...flags });
const schedule = async (extra = {}) => {
  const scheduledAt = inDays(3);
  const response = await api("POST", "/interviews", { candidates: [{ candidateId: "ann", applicationId: "app1" }], scheduledAt, durationMinutes: 45, mode: "Online", platform: "Custom Call Link", location: "https://meet.example.test/ann", instructions: "Bring your portfolio.", ...extra });
  assert.equal(response.status, 200, response.text);
  return { interviewId: response.json.data[0].interviewId, scheduledAt };
};
const processDue = (scheduledAt, offsetHours = 24) => quiet(() => reminders.processDueReminders({ now: Date.parse(scheduledAt) - offsetHours * HOUR }));
const grantConsent = () => api("PUT", "/candidates/ann/whatsapp-consent", { granted: true, source: "Application form" });
const signed = (payload) => {
  const body = JSON.stringify(payload);
  return { body, headers: { "Content-Type": "application/json", "X-Hub-Signature-256": `sha256=${createHmac("sha256", APP_SECRET).update(body).digest("hex")}` } };
};
const statusPayload = (id, status, extra = {}) => ({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { statuses: [{ id, status, ...extra }] } }] }] });

before(async () => {
  mock.module("nodemailer", { defaultExport: fakeNodemailer });
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed());
  const proxy = new Proxy({}, { get: (_, key) => database[key] });
  const recruitmentFirestore = createRecruitmentFirestoreService({ database: proxy, bucket: null });
  const passThroughAuth = (req, res, next) => { req.user = { uid: "hr-uid", name: "Helen HR", role: "HR", status: "Active" }; next(); };
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, { defaultExport: passThroughAuth, namedExports: { verifyToken: passThroughAuth } });
  // Sending writes an audit entry through the real database client. With no network that client
  // waits on retries and keeps this test process alive; the audit is not what is tested here.
  mock.module(new URL("../services/auditService.js", import.meta.url).href, {
    namedExports: { auditSafe: (value) => JSON.parse(JSON.stringify(value)), writeAuditEntry: async () => true, logAudit: async () => true },
  });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore } });
  reminders = await import("../services/recruitmentReminderService.js");
  const { default: router } = await import("../routes/recruitment.route.js");
  const { default: webhook } = await import("../routes/whatsappWebhook.route.js");
  const express = (await import("express")).default;
  const app = express();
  app.use("/api/webhooks/whatsapp", webhook);
  app.use(express.json());
  app.use("/api/recruitment", router);
  await new Promise((resolve) => { httpServer = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});
after(() => { globalThis.fetch = realFetch; return new Promise((resolve) => httpServer.close(resolve)); });
beforeEach(async () => {
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed());
  for (const name of Object.keys(process.env)) if (/^(SMTP_|WHATSAPP_)/.test(name)) delete process.env[name];
  transport.sent.length = 0;
  meta.requests.length = 0;
  meta.reply = null;
});

test("candidate reminders are off by default: none are created", async () => {
  await schedule();
  assert.equal(candidateReminders().length, 0);
});

test("a candidate email reminder carries the correct name and interview details and is kept in the conversation", async () => {
  useSmtp();
  await turnOn({ candidateEmail: true });
  const { scheduledAt } = await schedule();
  assert.equal(candidateReminders().length, 2);
  const { result } = await processDue(scheduledAt);
  assert.deepEqual(result.map((item) => item.status), ["Sent"]);
  const [message] = transport.sent;
  assert.equal(message.to, "ann@example.test");
  assert.equal(message.subject, "Reminder: your interview for Software Developer in 24 hours");
  for (const expected of ["Dear Ann Perera,", "Software Developer", "(Asia/Colombo)", "Interview mode: Online", "Call link: https://meet.example.test/ann", "Instructions: Bring your portfolio."]) {
    assert.ok(message.text.includes(expected), `reminder is missing "${expected}"`);
  }
  const [sent] = rows("recruitmentSentEmails");
  assert.equal(sent.emailType, "Interview reminder");
  assert.equal(sent.candidateId, "ann");
});

test("a reminder whose candidate has no confirmed name is not sent", async () => {
  useSmtp();
  database.put("recruitmentCandidates", "ann", { ...seed().recruitmentCandidates.ann, name: null, nameSource: null });
  await turnOn({ candidateEmail: true });
  const { scheduledAt } = await schedule();
  const { result } = await processDue(scheduledAt);
  assert.equal(result[0].status, "Not sent");
  assert.match(result[0].reason, /\{\{candidate_name\}\}/);
  assert.equal(transport.sent.length, 0);
});

test("WhatsApp needs recorded consent; without it nothing is sent to Meta", async () => {
  useWhatsapp();
  await turnOn({ candidateWhatsapp: true });
  const { scheduledAt } = await schedule();
  const { result } = await processDue(scheduledAt);
  assert.deepEqual([result[0].status, result[0].reason], ["Not sent", "No WhatsApp consent recorded for this candidate"]);
  assert.equal(meta.requests.length, 0);
});

test("with consent but no provider setup the reminder is Not configured", async () => {
  await grantConsent();
  await turnOn({ candidateWhatsapp: true });
  const { scheduledAt } = await schedule();
  const { result } = await processDue(scheduledAt);
  assert.equal(result[0].status, "Not configured");
  assert.match(result[0].reason, /WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_REMINDER_TEMPLATE/);
  assert.equal(meta.requests.length, 0);
  const status = (await api("GET", "/communication/status")).json.data.whatsapp;
  assert.equal(status.configured, false);
});

test("a consented, configured WhatsApp reminder uses the approved template and is Sent, not Delivered", async () => {
  useWhatsapp();
  await grantConsent();
  await turnOn({ candidateWhatsapp: true });
  const { scheduledAt } = await schedule();
  const { result, output } = await processDue(scheduledAt);
  assert.equal(result[0].status, "Sent");
  const [request] = meta.requests;
  assert.equal(request.url, "https://graph.facebook.com/v23.0/1234567890/messages");
  assert.equal(request.headers.Authorization, `Bearer ${FAKE_TOKEN}`);
  assert.equal(request.body.to, "94771234567");
  assert.equal(request.body.type, "template");
  assert.deepEqual([request.body.template.name, request.body.template.language.code], ["interview_reminder_v1", "en"]);
  const values = request.body.template.components[0].parameters.map((item) => item.text);
  assert.equal(values.length, 7);
  assert.deepEqual([values[0], values[1], values[4], values[5], values[6]], ["Ann Perera", "Software Developer", "Asia/Colombo", "Online", "https://meet.example.test/ann"]);
  const [record] = candidateReminders().filter((item) => item.status === "Sent");
  assert.equal(record.providerMessageId, "wamid.fake1");
  assert.equal(output.includes(FAKE_TOKEN), false, "token logged");
});

test("the webhook rejects unsigned or forged calls, and records Delivered and Failed from Meta only", async () => {
  useWhatsapp();
  await grantConsent();
  await turnOn({ candidateWhatsapp: true });
  const { scheduledAt } = await schedule();
  await processDue(scheduledAt);
  const [record] = candidateReminders().filter((item) => item.status === "Sent");

  assert.equal((await call("POST", "/api/webhooks/whatsapp", JSON.stringify(statusPayload(record.providerMessageId, "delivered")), { "Content-Type": "application/json" })).status, 401);
  assert.equal((await call("POST", "/api/webhooks/whatsapp", JSON.stringify(statusPayload(record.providerMessageId, "delivered")), { "Content-Type": "application/json", "X-Hub-Signature-256": "sha256=deadbeef" })).status, 401);
  assert.equal(database.dump("recruitmentReminders")[record.id].status, "Sent");

  const delivered = signed(statusPayload(record.providerMessageId, "delivered"));
  assert.equal((await call("POST", "/api/webhooks/whatsapp", delivered.body, delivered.headers)).status, 200);
  assert.equal(database.dump("recruitmentReminders")[record.id].status, "Delivered");
  const lateSent = signed(statusPayload(record.providerMessageId, "sent"));
  await call("POST", "/api/webhooks/whatsapp", lateSent.body, lateSent.headers);
  assert.equal(database.dump("recruitmentReminders")[record.id].status, "Delivered", "status moved backwards");

  const failed = signed(statusPayload(record.providerMessageId, "failed", { errors: [{ code: 131026, title: "Message undeliverable PRIVATE" }] }));
  await call("POST", "/api/webhooks/whatsapp", failed.body, failed.headers);
  const after = database.dump("recruitmentReminders")[record.id];
  assert.equal(after.status, "Failed");
  assert.equal(after.reason, "WhatsApp could not deliver the message (code 131026)");

  const handshake = await call("GET", "/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=fake-verify-token&hub.challenge=12345");
  assert.deepEqual([handshake.status, handshake.text], [200, "12345"]);
  assert.equal((await call("GET", "/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1")).status, 403);
});

test("consent is recorded with source and dates; withdrawal (by HR or a STOP reply) stops later reminders", async () => {
  useWhatsapp();
  assert.equal((await api("PUT", "/candidates/ann/whatsapp-consent", { granted: true })).status, 400, "consent needs a source");
  const granted = await grantConsent();
  assert.equal(granted.json.data.status, "granted");
  assert.equal(granted.json.data.source, "Application form");
  assert.ok(granted.json.data.grantedAt);

  const stop = signed({ entry: [{ changes: [{ value: { messages: [{ from: "94771234567", type: "text", text: { body: "STOP" } }] } }] }] });
  assert.equal((await call("POST", "/api/webhooks/whatsapp", stop.body, stop.headers)).status, 200);
  const consent = database.dump("recruitmentCandidates").ann.whatsappConsent;
  assert.equal(consent.status, "withdrawn");
  assert.ok(consent.withdrawnAt);
  assert.deepEqual(consent.history.map((item) => item.status), ["granted", "withdrawn"]);

  await turnOn({ candidateWhatsapp: true });
  const { scheduledAt } = await schedule();
  const { result } = await processDue(scheduledAt);
  assert.deepEqual([result[0].status, result[0].reason], ["Not sent", "The candidate withdrew WhatsApp consent"]);
  assert.equal(meta.requests.length, 0);
});

test("provider errors are Failed with a safe reason; local numbers are refused", async () => {
  useWhatsapp();
  await grantConsent();
  await turnOn({ candidateWhatsapp: true });
  meta.reply = { status: 401, body: { error: { code: 190, message: "Invalid OAuth access token SECRET-DETAIL" } } };
  const { scheduledAt } = await schedule();
  const { result, output } = await processDue(scheduledAt);
  assert.deepEqual([result[0].status, result[0].reason], ["Failed", "WhatsApp rejected the configured access token"]);
  assert.equal(JSON.stringify(rows("recruitmentReminders")).includes("SECRET-DETAIL"), false);
  assert.equal(output.includes("SECRET-DETAIL"), false);

  database.put("recruitmentCandidates", "ann", { ...database.dump("recruitmentCandidates").ann, phone: "0771234567" });
  meta.reply = null;
  const second = await processDue(scheduledAt, 1);
  assert.equal(second.result[0].status, "Not sent");
  assert.match(second.result[0].reason, /international format/);
});
