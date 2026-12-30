// Recruitment communication: Inbox / Sent separation, compose / forward, Bulk Send campaigns
// (email, SMS, both), campaign history and retry, and the four automated emails.
//
// SIMULATED ONLY: nodemailer and ImapFlow are in-memory fakes, and the SMS provider
// No email is sent. (Text messaging by SMS was removed; campaigns are email only.)
// "Sent" here means the fake SMTP server or fake SMS provider accepted the message.
// Firestore and Storage are in-memory; auth is a stub (see recruitmentCommunicationAuth.test.js
// for the real HR check).
import assert from "node:assert/strict";
import { format } from "node:util";
import { after, before, beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) {
  if (/^(SMTP_|IMAP_|RECRUITMENT_EMAIL_|RECRUITMENT_CREDENTIALS_KEY|RECRUITMENT_TIMEZONE|MAIL_FROM|GROQ_|GHL_)/.test(name)) delete process.env[name];
}
// No pause between campaign emails in tests (pacing has its own test).
process.env.RECRUITMENT_EMAILS_PER_MINUTE = "0";
const MAILBOX = "recruiting@example.test";
Object.assign(process.env, { RECRUITMENT_EMAIL_HOST: "imap.example.test", RECRUITMENT_EMAIL_USER: MAILBOX, RECRUITMENT_EMAIL_PASSWORD: "Fake-Imap-Pass-42" });
const useSmtp = () => Object.assign(process.env, { SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_USER: MAILBOX, SMTP_PASS: "Fake-Smtp-Pass-31" });

// ---- fakes ----
const transport = { created: [], sent: [], failFor: new Set() };
const fakeNodemailer = {
  createTransport(options) {
    transport.created.push(options);
    return {
      async sendMail(message) {
        if (transport.failFor.has(message.to) || transport.failFor.has(message.bcc)) throw Object.assign(new Error("550 mailbox unavailable"), { code: "EENVELOPE" });
        transport.sent.push(message);
        return { messageId: message.messageId };
      },
      async verify() { return true; },
      close() {},
    };
  },
};
const imapState = { messages: [] };
class FakeImapFlow {
  on() { return this; }
  async connect() {}
  async getMailboxLock() { return { release() {} }; }
  async search() { return imapState.messages.map((_, index) => index + 1); }
  async fetchOne(uid) { return { uid, source: imapState.messages[uid - 1] }; }
  async logout() {}
  close() {}
}
const bucket = { file: () => ({ save: async () => {}, getSignedUrl: async () => ["https://storage.example.test/x"] }) };

// Any call to the former SMS provider would be recorded here; the SMS feature no longer exists, so the
// tests assert that nothing ever reaches it.
const sms = { requests: [] };
process.env.ALLOW_REAL_MESSAGES = "true";
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  if (String(url).startsWith("https://services.leadconnectorhq.com/")) {
    sms.requests.push({ url: String(url) });
    return new Response("{}", { status: 500 });
  }
  return realFetch(url, options);
};

const mime = ({ id, from, subject, text = "Hello", date = "Mon, 23 Nov 2026 09:00:00 +0000" }) => Buffer.from([
  `Message-ID: <${id}@candidate.example.test>`, `From: ${from}`, `To: ${MAILBOX}`, `Subject: ${subject}`, `Date: ${date}`,
  "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", text, "",
].join("\r\n"));

let database;
let emailService;
let campaigns;
let baseUrl;
let httpServer;

const seed = () => ({
  recruitmentJobs: {
    job1: { title: "Software Developer", normalizedTitle: "software developer", status: "Open", createdAt: "2026-01-01T00:00:00.000Z" },
    job2: { title: "Graphic Designer", normalizedTitle: "graphic designer", status: "Open", createdAt: "2026-01-01T00:00:00.000Z" },
  },
});
const seedPeople = () => {
  const put = (id, name, email, phone, status, application) => {
    database.put("recruitmentCandidates", id, { name, email, phone, status, createdAt: "2026-11-01T00:00:00.000Z" });
    if (application) database.put("recruitmentApplications", `app-${id}`, { candidateId: id, ...application, appliedAt: "2026-11-20T09:00:00.000Z", createdAt: "2026-11-20T09:00:00.000Z" });
  };
  put("ann", "Ann Able", "ann@example.test", "+94 77 123 4567", "New", { jobId: "job1", status: "Shortlisted" });
  put("ben", "Ben Bright", "ben@example.test", "", "New", { jobId: "job1", status: "To Be Reviewed" });
  put("cal", "Cal Clear", "", "+94 71 765 4321", "New", { jobId: "job2", status: "To Be Reviewed" });
  put("dan", "Dan Dot", "dan@", "0771234567", "New", { jobId: "job1", status: "To Be Reviewed" });
  put("eve", "Eve Ended", "eve@example.test", "+94 70 000 0001", "Rejected", { jobId: "job1", status: "Rejected" });
  put("fay", "Fay Free", "fay@example.test", "+44 7700 900123", "New", null);
};

const captureOutput = async (work) => {
  const chunks = [];
  const originals = {};
  for (const method of ["log", "info", "warn", "error", "debug"]) {
    originals[method] = console[method];
    console[method] = (...args) => { chunks.push(format(...args)); };
  }
  try { return { result: await work(), output: chunks.join("\n") }; }
  finally { Object.assign(console, originals); }
};
const poll = async (...messages) => {
  imapState.messages = messages;
  await captureOutput(() => emailService.pollRecruitmentEmails());
};
const call = async (method, path, body) => {
  const response = await realFetch(`${baseUrl}/api/recruitment${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
};
const rows = (collection) => Object.entries(database.dump(collection)).map(([id, data]) => ({ id, ...data }));
let keyCounter = 0;
// A fresh HR user id per test so the per-user email rate limit (20 a minute) is not shared
// across tests.
let testUid = "hr-uid-0";
const key = () => `test-key-${++keyCounter}-${Date.now()}`;
const campaign = (overrides = {}) => ({
  name: "November update", channel: "email", recipientGroup: "all",
  subject: "Hello {{candidate_name}}", emailBody: "Dear {{candidate_name}}, an update from {{company_name}}.",
  ...overrides,
});
const launch = async (body, options = {}) => {
  const response = await call("POST", "/campaigns", { ...body, confirmed: true, confirmationKey: options.key || key(), dryRun: options.dryRun === true });
  if (response.json?.data?.id) await campaigns.waitForCampaign(response.json.data.id);
  return response;
};
const enable = async (kind) => {
  const template = (await call("GET", "/templates")).json.data.find((item) => item.kind === kind);
  return call("PUT", `/templates/${kind}`, { name: template.name, enabled: true, subject: template.subject, body: template.body });
};

before(async () => {
  mock.module("nodemailer", { defaultExport: fakeNodemailer });
  mock.module("imapflow", { namedExports: { ImapFlow: FakeImapFlow } });
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed());
  const proxy = new Proxy({}, { get: (_, name) => database[name] });
  const recruitmentFirestore = createRecruitmentFirestoreService({ database: proxy, bucket });
  const passThroughAuth = (req, res, next) => { req.user = { uid: testUid, id: "hr-1", name: "Helen HR", role: "HR", status: "Active" }; next(); };
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, { defaultExport: passThroughAuth, namedExports: { verifyToken: passThroughAuth } });
  // Sending writes an audit entry through the real database client. With no network that client
  // waits on retries and keeps this test process alive; the audit is not what is tested here.
  mock.module(new URL("../services/auditService.js", import.meta.url).href, {
    namedExports: { auditSafe: (value) => JSON.parse(JSON.stringify(value)), writeAuditEntry: async () => true, logAudit: async () => true },
  });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore } });
  emailService = await import("../services/recruitmentEmailService.js");
  campaigns = await import("../services/recruitmentCampaignService.js");
  const { default: recruitmentRouter } = await import("../routes/recruitment.route.js");
  const express = (await import("express")).default;
  const app = express();
  app.use(express.json());
  app.use("/api/recruitment", recruitmentRouter);
  await new Promise((resolve) => { httpServer = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});
after(() => { globalThis.fetch = realFetch; return new Promise((resolve) => httpServer.close(resolve)); });
beforeEach(async () => {
  testUid = `hr-uid-${++keyCounter}`;
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed());
  for (const name of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"]) delete process.env[name];
  Object.assign(transport, { created: [], sent: [], failFor: new Set() });
  sms.requests.length = 0;
});

// ==================================================================== Inbox / Sent

test("incoming mail is only in Inbox; replies are one Sent row per conversation and mark the email Replied", async () => {
  useSmtp();
  await poll(mime({ id: "in1", from: "Jane <jane@example.test>", subject: "Application for Software Developer", text: "Hello, my name is Jane Perera and I am applying." }));
  assert.equal((await call("GET", "/mail?box=sent")).json.data.length, 0, "incoming mail appeared in Sent");
  const [email] = (await call("GET", "/mail?box=inbox")).json.data;
  assert.equal(email.kind, "received");
  assert.equal(email.candidateName, "Jane Perera", "candidate name comes from the email text, not the sender display name");
  assert.equal(email.jobTitle, "Software Developer");
  assert.equal(email.applicationStatus, "Pending");
  assert.equal(email.lastRepliedAt, null);
  assert.deepEqual((await call("GET", "/mail?box=inbox&filter=not-replied")).json.data.map((row) => row.id), [email.id]);

  await call("POST", `/mail/received/${email.id}/reply`, { body: "Thanks!" });
  await call("POST", `/mail/received/${email.id}/reply`, { body: "One more thing." });
  const sent = (await call("GET", "/mail?box=sent")).json.data;
  assert.equal(sent.length, 1, "each reply became its own Sent row");
  assert.equal(sent[0].sentCount, 2);
  assert.equal(sent[0].inConversation, true);
  assert.equal(sent[0].emailType, "Manual email");
  assert.equal(rows("recruitmentSentEmails").length, 2, "both replies are stored");
  const inbox = (await call("GET", "/mail?box=inbox&filter=replied")).json.data;
  assert.deepEqual(inbox.map((row) => row.id), [email.id]);
  assert.ok(inbox[0].lastRepliedAt);
  assert.equal((await call("GET", "/mail?box=inbox&filter=not-replied")).json.data.length, 0);
  const thread = (await call("GET", `/mail/received/${email.id}`)).json.data;
  assert.deepEqual(thread.thread.map((item) => item.kind), ["received", "sent", "sent"]);
  assert.equal(thread.related.jobTitle, "Software Developer");
});

test("compose sends an individual email that appears in Sent with its type; invalid addresses are refused", async () => {
  useSmtp();
  seedPeople();
  assert.equal((await call("POST", "/mail/compose", { to: "not-an-email", subject: "Hi", body: "x" })).status, 400);
  assert.equal((await call("POST", "/mail/compose", { candidateId: "cal", subject: "Hi", body: "x" })).status, 400, "candidate without email");
  const sent = await call("POST", "/mail/compose", { candidateId: "ann", subject: "Quick question", body: "Are you available?", jobId: "job1" });
  assert.equal(sent.status, 200, sent.text);
  assert.equal(sent.json.data.status, "Sent");
  assert.equal(transport.sent[0].to, "ann@example.test");
  const [row] = (await call("GET", "/mail?box=sent")).json.data;
  assert.equal(row.toName, "Ann Able");
  assert.equal(row.jobTitle, "Software Developer");
  assert.equal(row.emailType, "Manual email");
  const simulated = await call("POST", "/mail/compose", { to: "fay@example.test", subject: "Test", body: "x", dryRun: true });
  assert.equal(simulated.json.data.status, "Simulated");
  assert.equal(transport.sent.length, 1);
});

test("forward sends the original text to another address and links a reply to a candidate", async () => {
  useSmtp();
  seedPeople();
  await poll(mime({ id: "f1", from: "Unknown <other.address@example.test>", subject: "Re: my application", text: "Tuesday works for me." }));
  const [email] = (await call("GET", "/mail?box=inbox")).json.data;
  assert.equal((await call("POST", `/mail/received/${email.id}/forward`, { to: "bad" })).status, 400);
  const forwarded = await call("POST", `/mail/received/${email.id}/forward`, { to: "manager@example.test", note: "FYI" });
  assert.equal(forwarded.status, 200, forwarded.text);
  const message = transport.sent[0];
  assert.equal(message.to, "manager@example.test");
  assert.equal(message.subject, "Fwd: Re: my application");
  assert.match(message.text, /^FYI\n\n---------- Forwarded message ----------/);
  assert.match(message.text, /Tuesday works for me\./);
  assert.equal(rows("recruitmentSentEmails")[0].emailType, "Forward");

  const linked = await call("POST", `/mail/received/${email.id}/candidate`, { candidateId: "ann" });
  assert.equal(linked.status, 200);
  assert.equal(database.dump("recruitmentEmailReplies")[email.id].candidateId, "ann");
  assert.equal((await call("POST", `/mail/received/${email.id}/candidate`, { candidateId: "nobody" })).status, 404);
});

// ==================================================================== campaigns: preview

test("preview lists eligible recipients per channel and explains every exclusion without writing", async () => {
  seedPeople();
  const preview = await call("POST", "/campaigns/preview", { ...campaign({ channel: "email" }), dryRun: true });
  assert.equal(preview.status, 200, preview.text);
  const byId = Object.fromEntries(preview.json.data.recipients.map((item) => [item.candidateId, item]));
  assert.deepEqual(Object.keys(byId).sort(), ["ann", "ben", "cal", "dan", "fay"], "rejected candidate excluded from 'all'");
  assert.equal(byId.cal.emailDecision.reason, "Missing email address");
  assert.equal(byId.dan.emailDecision.reason, "Invalid email address");
  assert.equal(byId.ann.emailDecision.eligible, true);
  assert.equal("messageDecision" in byId.ann, false, "no message channel exists any more");
  assert.deepEqual(preview.json.data.summary, { selected: 5, eligible: 3, excluded: 2, emailCount: 3, deliveryAttempts: 3 });
  assert.equal(preview.json.data.sample.email.subject, "Hello Ann Able");
  assert.equal(rows("recruitmentCampaigns").length, 0, "preview wrote a campaign");
  assert.equal(JSON.stringify(preview.json.data).includes("+94 77 123 4567"), false, "full phone number exposed in preview");
});

test("placeholders without a value exclude only the affected recipients; unknown placeholders are refused", async () => {
  seedPeople();
  const preview = await call("POST", "/campaigns/preview", { ...campaign({ emailBody: "Your application for {{job_title}}" }), dryRun: true });
  const fay = preview.json.data.recipients.find((item) => item.candidateId === "fay");
  assert.equal(fay.emailDecision.eligible, false);
  assert.match(fay.emailDecision.reason, /Missing information for \{\{job_title\}\}/);
  assert.equal(preview.json.data.recipients.find((item) => item.candidateId === "ann").emailDecision.eligible, true);
  const unknown = await call("POST", "/campaigns/preview", campaign({ emailBody: "Salary {{salary}}" }));
  assert.equal(unknown.status, 400);
  assert.match(unknown.json.message, /Unknown placeholder: \{\{salary\}\}/);
  const noName = await call("POST", "/campaigns/preview", campaign({ name: "" }));
  assert.equal(noName.status, 400);
});

test("recipient groups: job, shortlisted, status and manual selection without duplicates", async () => {
  seedPeople();
  const ids = async (overrides) => (await call("POST", "/campaigns/preview", { ...campaign(overrides), dryRun: true })).json.data.recipients.map((item) => item.candidateId).sort();
  assert.deepEqual(await ids({ recipientGroup: "job", jobId: "job1" }), ["ann", "ben", "dan"]);
  assert.deepEqual(await ids({ recipientGroup: "shortlisted" }), ["ann"]);
  assert.deepEqual(await ids({ recipientGroup: "status", applicationStatus: "To Be Reviewed" }), ["ben", "cal", "dan"]);
  assert.deepEqual(await ids({ recipientGroup: "manual", candidateIds: ["fay", "ann", "ann", "fay"] }), ["ann", "fay"]);
  assert.equal((await call("POST", "/campaigns/preview", campaign({ recipientGroup: "job" }))).status, 400, "job group needs a job");
});

// ==================================================================== campaigns: sending

test("an email campaign sends once per eligible recipient, stays out of Sent Mail, and is created only once per confirmation", async () => {
  useSmtp();
  seedPeople();
  assert.equal((await call("POST", "/campaigns", { ...campaign(), confirmationKey: key() })).status, 400, "needs explicit confirmation");
  const confirmationKey = key();
  const first = await launch(campaign(), { key: confirmationKey });
  assert.equal(first.status, 201, first.text);
  const again = await launch(campaign(), { key: confirmationKey });
  assert.equal(again.status, 200);
  assert.equal(again.json.data.created, false);
  assert.equal(again.json.data.id, first.json.data.id);
  assert.deepEqual(transport.sent.map((message) => message.to).sort(), ["ann@example.test", "ben@example.test", "fay@example.test"]);
  assert.equal(transport.sent.find((message) => message.to === "ann@example.test").subject, "Hello Ann Able");
  assert.equal((await call("GET", "/mail?box=sent")).json.data.length, 0, "campaign emails leaked into Sent Mail");

  const detail = (await call("GET", `/campaigns/${first.json.data.id}`)).json.data;
  assert.equal(detail.status, "Completed", "excluded recipients are not delivery failures");
  assert.deepEqual(detail.counts.email, { sent: 3, failed: 0, simulated: 0, notSent: 2, notConfigured: 0, pending: 0 });
  assert.deepEqual(detail.totals, { selected: 5, eligible: 3, excluded: 2 });
  assert.equal(detail.createdByName, "Helen HR");
  const dan = detail.recipients.find((item) => item.candidateId === "dan");
  assert.equal(dan.emailDelivery.status, "Not sent");
  assert.equal(dan.emailDelivery.reason, "Invalid email address");
});

test("email deliveries are reported per recipient, including partial failures", async () => {
  useSmtp();
  seedPeople();
  transport.failFor.add("ben@example.test");
  const response = await launch(campaign({ channel: "email" }));
  assert.equal(response.status, 201, response.text);
  const detail = (await call("GET", `/campaigns/${response.json.data.id}`)).json.data;
  const status = Object.fromEntries(detail.recipients.map((item) => [item.candidateId, item.emailDelivery?.status]));
  assert.deepEqual(status, { ann: "Sent", ben: "Failed", cal: "Not sent", dan: "Not sent", fay: "Sent" });
  assert.equal(detail.status, "Partially successful", "a campaign with failures was reported as successful");
  assert.deepEqual([detail.counts.email.sent, detail.counts.email.failed], [2, 1]);
  assert.equal(detail.recipients.every((item) => item.messageDelivery === undefined || item.messageDelivery === null), true);
  assert.equal(sms.requests.length, 0, "the former SMS provider was contacted");
});

test("QA B-8: a text-message (SMS) campaign is refused, whatever the channel name, and nothing is sent", async () => {
  useSmtp();
  seedPeople();
  for (const channel of ["message", "both", "sms"]) {
    const preview = await call("POST", "/campaigns/preview", campaign({ channel }));
    assert.equal(preview.status, 400, channel);
    const response = await launch(campaign({ channel }));
    assert.equal(response.status, 400, channel);
  }
  assert.equal(rows("recruitmentCampaigns").length, 0);
  assert.equal(sms.requests.length, 0);
  assert.equal(transport.sent.length, 0);
});

test("retry resends failed deliveries only and records each attempt", async () => {
  useSmtp();
  seedPeople();
  transport.failFor.add("ben@example.test");
  const { json } = await launch(campaign({ channel: "email" }));
  const id = json.data.id;
  const sentBefore = transport.sent.length;
  transport.failFor.clear();
  const retry = await call("POST", `/campaigns/${id}/retry`, {});
  assert.equal(retry.json.data.queued, 1);
  await campaigns.waitForCampaign(id);
  assert.equal(transport.sent.length, sentBefore + 1, "retry resent more than the failed email");
  assert.equal(transport.sent.at(-1).to, "ben@example.test");
  assert.equal(sms.requests.length, 0);
  const detail = (await call("GET", `/campaigns/${id}`)).json.data;
  const ben = detail.recipients.find((item) => item.candidateId === "ben");
  assert.equal(ben.emailDelivery.status, "Sent");
  assert.equal(ben.emailDelivery.attempts, 2);
  assert.deepEqual(ben.emailDelivery.history.map((item) => item.status), ["Failed", "Sent"]);
  assert.equal(detail.retries.length, 1);
  assert.equal(detail.retries[0].byName, "Helen HR");
  assert.equal(detail.status, "Completed");
  const nothing = await call("POST", `/campaigns/${id}/retry`, {});
  assert.equal(nothing.json.data.queued, 0);
});

test("a dry-run campaign is Simulated and contacts nobody", async () => {
  seedPeople();
  const response = await launch(campaign({ channel: "email" }), { dryRun: true });
  const detail = (await call("GET", `/campaigns/${response.json.data.id}`)).json.data;
  assert.equal(detail.status, "Simulated");
  assert.equal(detail.dryRun, true);
  assert.equal(transport.created.length, 0);
  assert.equal(sms.requests.length, 0);
  assert.equal(detail.recipients.find((item) => item.candidateId === "ann").emailDelivery.status, "Simulated");
});

test("concurrent processing of one campaign delivers each recipient and channel once", async () => {
  useSmtp();
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed(), { latencyMs: 3 });
  seedPeople();
  const response = await call("POST", "/campaigns", { ...campaign(), confirmed: true, confirmationKey: key() });
  const id = response.json.data.id;
  await Promise.all([campaigns.processCampaign(id), campaigns.processCampaign(id), campaigns.waitForCampaign(id)]);
  assert.deepEqual(transport.sent.map((message) => message.to).sort(), ["ann@example.test", "ben@example.test", "fay@example.test"]);
});

test("a campaign interrupted before processing is resumed", async () => {
  useSmtp();
  seedPeople();
  const response = await call("POST", "/campaigns", { ...campaign({ recipientGroup: "manual", candidateIds: ["ann"] }), confirmed: true, confirmationKey: key() });
  await campaigns.waitForCampaign(response.json.data.id);
  const sent = transport.sent.length;
  // Simulate a restart that left a delivery pending.
  const recipientId = `${response.json.data.id}_ann`;
  const stored = database.dump("recruitmentCampaignRecipients")[recipientId];
  database.put("recruitmentCampaignRecipients", recipientId, { ...stored, emailDelivery: { ...stored.emailDelivery, status: "Pending" } });
  database.put("recruitmentCampaigns", response.json.data.id, { ...database.dump("recruitmentCampaigns")[response.json.data.id], status: "Sending" });
  assert.equal(await campaigns.resumeCampaigns(), 1);
  assert.equal(transport.sent.length, sent + 1);
});

test("history lists campaigns with filters, stores no phone numbers and keeps older logs separately", async () => {
  useSmtp();
  seedPeople();
  await launch(campaign({ name: "Email one" }));
  await launch(campaign({ name: "Email dry", channel: "email" }), { dryRun: true });
  const names = async (filter) => (await call("GET", `/campaigns?filter=${filter}`)).json.data.map((item) => item.name).sort();
  assert.deepEqual(await names("all"), ["Email dry", "Email one"]);
  assert.deepEqual(await names("email"), ["Email dry", "Email one"]);
  assert.deepEqual(await names("simulated"), ["Email dry"]);
  assert.deepEqual(await names("successful"), ["Email one"]);
  const [listed] = (await call("GET", "/campaigns?filter=successful")).json.data;
  assert.equal("emailBody" in listed, false, "list returns message bodies");
  const recipient = (await call("GET", `/campaigns/${listed.id}?showContacts=true`)).json.data.recipients.find((item) => item.candidateId === "ann");
  assert.equal(recipient.phone, undefined, "a new campaign stored a phone number");
  database.put("recruitmentBulkSends", "old1", { channel: "Email", status: "DryRun", subject: "Old", createdAt: "2026-11-01T00:00:00.000Z" });
  const legacy = (await call("GET", "/campaigns/legacy")).json.data;
  assert.equal(legacy[0].status, "Simulated");
});

// ==================================================================== automations

test("shortlisting sends one email per genuine transition; re-saving or editing other fields sends nothing", async () => {
  useSmtp();
  seedPeople();
  await enable("candidate_shortlisted");
  const patch = (payload) => call("PATCH", "/data/recruitmentApplications/app-ben", payload);
  const first = await patch({ status: "Shortlisted" });
  assert.equal(first.status, 200, first.text);
  assert.equal(first.json.automation[0].status, "Sent");
  assert.equal(transport.sent.length, 1);
  assert.equal(transport.sent[0].to, "ben@example.test");
  assert.equal(transport.sent[0].subject, "Your application for Software Developer has been shortlisted");
  assert.match(transport.sent[0].text, /^Dear Ben Bright,/);

  await patch({ status: "Shortlisted" });
  await patch({ notes: "Strong portfolio" });
  assert.equal(transport.sent.length, 1, "email repeated without a status change");

  // Reopened and shortlisted again: a new transition, so a new event and email.
  await patch({ status: "To Be Reviewed" });
  await patch({ status: "Shortlisted" });
  assert.equal(transport.sent.length, 2);
  const events = rows("recruitmentEvents").filter((event) => event.type === "candidate_shortlisted");
  assert.deepEqual(events.map((event) => event.id).sort(), ["app-ben_candidate_shortlisted_1", "app-ben_candidate_shortlisted_2"]);
  assert.ok(events.every((event) => event.status === "Sent" && event.delivery.recipient === "ben@example.test" && event.attempts === 1));
  const sentRow = (await call("GET", "/mail?box=sent")).json.data[0];
  assert.equal(sentRow.emailType, "Candidate shortlisted");
});

test("automations are off by default and record why nothing was sent", async () => {
  useSmtp();
  seedPeople();
  const response = await call("PATCH", "/data/recruitmentApplications/app-ben", { status: "Rejected" });
  assert.equal(response.json.automation[0].status, "Not sent");
  const [event] = rows("recruitmentEvents");
  assert.equal(event.delivery.reason, 'The "Candidate rejected" automation is turned off');
  assert.equal(transport.sent.length, 0);
});

test("parallel identical status changes produce one rejection email", async () => {
  useSmtp();
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed(), { latencyMs: 3 });
  seedPeople();
  await enable("candidate_rejected");
  await Promise.all([1, 2, 3].map(() => call("PATCH", "/data/recruitmentApplications/app-ben", { status: "Rejected" })));
  assert.equal(rows("recruitmentEvents").length, 1);
  assert.equal(transport.sent.length, 1);
  assert.match(transport.sent[0].text, /we will not be progressing with your application/);
});

test("missing email, failed delivery and retry for automated emails", async () => {
  useSmtp();
  seedPeople();
  await enable("candidate_rejected");
  // No usable email: not attempted.
  await call("PATCH", "/data/recruitmentApplications/app-dan", { status: "Rejected" });
  const dan = rows("recruitmentEvents").find((event) => event.applicationId === "app-dan");
  assert.equal(dan.status, "Not sent");
  assert.equal(dan.delivery.reason, "Missing or invalid candidate email address");
  assert.equal(transport.created.length, 0);

  // Provider failure, then a retry that succeeds, then a retry that is refused.
  transport.failFor.add("ben@example.test");
  await call("PATCH", "/data/recruitmentApplications/app-ben", { status: "Rejected" });
  const ben = rows("recruitmentEvents").find((event) => event.applicationId === "app-ben");
  assert.equal(ben.status, "Failed");
  transport.failFor.clear();
  const retry = await call("POST", `/automation/events/${ben.id}/retry`, {});
  assert.equal(retry.json.data.status, "Sent");
  assert.equal(database.dump("recruitmentEvents")[ben.id].attempts, 2);
  const again = await call("POST", `/automation/events/${ben.id}/retry`, {});
  assert.equal(again.json.data.status, "Skipped");
  assert.equal(transport.sent.length, 1);

  const deliveries = (await call("GET", "/automation/deliveries")).json.data;
  const record = deliveries.find((item) => item.id === ben.id);
  assert.deepEqual([record.eventType, record.status, record.attempts, record.recipient, record.jobTitle, record.candidateName],
    ["candidate_rejected", "Sent", 2, "ben@example.test", "Software Developer", "Ben Bright"]);
  assert.equal("body" in record, false);
});

test("a template that names data the event cannot supply is refused", async () => {
  const response = await call("PUT", "/templates/candidate_shortlisted", { name: "x", enabled: true, subject: "Hi", body: "Your interview is on {{interview_date}}" });
  assert.equal(response.status, 400);
  assert.match(response.json.message, /Unknown placeholder: \{\{interview_date\}\}/);
});

test("templates: rename, version, restore default and HR contact", async () => {
  const saved = await call("PUT", "/templates/candidate_rejected", { name: "Polite rejection", enabled: false, subject: "About {{job_title}}", body: "Dear {{candidate_name}}\n{{hr_contact}}" });
  assert.equal(saved.json.data.name, "Polite rejection");
  assert.equal(saved.json.data.version, 1);
  const restored = await call("POST", "/templates/candidate_rejected/restore");
  assert.equal(restored.json.data.version, 2);
  assert.equal(restored.json.data.subject, "Your application for {{job_title}} at {{company_name}}");
  assert.equal(restored.json.data.enabled, false, "restoring wording never switches an automation on");
  const settings = await call("PUT", "/automation/settings", { hrContact: "hr@example.test | +94 11 000 0000" });
  assert.equal(settings.json.data.hrContact, "hr@example.test | +94 11 000 0000");
  const info = (await call("GET", "/automation/settings")).json.data;
  assert.match(info.sampleValues.candidate_name, /^\[Sample\]/, "previews are clearly marked as sample data");
  const list = (await call("GET", "/templates")).json.data;
  assert.ok(list.every((template) => template.enabled === false), "an automation was switched on by default");
});

test("rescheduling marks the sent invitation outdated; resend uses the new details; incomplete details are refused", async () => {
  useSmtp();
  seedPeople();
  const scheduled = await call("POST", "/interviews", {
    candidates: [{ candidateId: "ann", applicationId: "app-ann" }], scheduledAt: "2026-12-01T05:00:00.000Z",
    durationMinutes: 30, mode: "Online", platform: "Custom Call Link", location: "https://meet.example.test/one", sendInvitation: true,
  });
  const interviewId = scheduled.json.data[0].interviewId;
  assert.equal(scheduled.json.data[0].invitation.status, "Sent");
  await call("PATCH", `/data/recruitmentInterviews/${interviewId}`, { scheduledAt: "2026-12-02T08:30:00.000Z" });
  assert.equal(database.dump("recruitmentInterviews")[interviewId].invitation.outdated, true);
  assert.equal(transport.sent.length, 1, "a reschedule silently sent an invitation");
  const resend = await call("POST", `/interviews/${interviewId}/invitation`, { resend: true });
  assert.equal(resend.json.data.status, "Sent");
  assert.match(transport.sent[1].text, /Wednesday, 2 December 2026/);
  assert.equal(database.dump("recruitmentInterviews")[interviewId].invitation.outdated, false);

  const noPlace = await call("POST", "/interviews", {
    candidates: [{ candidateId: "ben", applicationId: "app-ben" }], scheduledAt: "2026-12-03T05:00:00.000Z",
    durationMinutes: 30, mode: "In person", sendInvitation: true,
  });
  assert.equal(noPlace.json.data[0].invitation.status, "Not sent");
  assert.match(noPlace.json.data[0].invitation.reason, /Missing interview details: meeting link, address or phone number/);
  assert.equal(transport.sent.length, 2);
});

test("an acknowledgement for an application without a CV does not mention a CV and is recorded fully", async () => {
  useSmtp();
  await enable("application_acknowledgement");
  await poll(mime({ id: "ack1", from: "Jane <jane@example.test>", subject: "Application for Graphic Designer", text: "Hello,\nPlease consider my application.\n\nKind regards,\nJane Perera" }));
  assert.equal(transport.sent.length, 1);
  assert.equal(/\bCV\b|attachment/i.test(transport.sent[0].text), false, "acknowledgement claims a CV was received");
  const [application] = rows("recruitmentApplications");
  assert.deepEqual(
    [application.acknowledgement.status, application.acknowledgement.eventType, application.acknowledgement.recipient, application.acknowledgement.attempts],
    ["Sent", "application_received", "jane@example.test", 1],
  );
  assert.equal(application.acknowledgement.templateVersion, 1);
});

test("communication status reports providers by name only", async () => {
  useSmtp();
  const status = (await call("GET", "/communication/status")).json.data;
  assert.equal(status.email.configured, true);
  assert.equal(status.message, undefined, "SMS is no longer a provider");
  assert.equal(status.whatsapp.configured, false);
});

// ==================================================================== Bulk interview email (PDF)

const invitationTemplate = async () => (await call("GET", "/templates")).json.data.find((item) => item.kind === "bulk_interview_invitation");
const invitation = async (overrides = {}) => {
  const template = await invitationTemplate();
  return campaign({
    name: "Interview invitations", campaignType: "interview_invitation", channel: "email", recipientGroup: "manual",
    jobId: "job1", candidateIds: ["ann", "ben"], proposedInterviewAt: "2026-12-01T04:30:00.000Z",
    subject: template.subject, emailBody: template.body, ...overrides,
  });
};
const raw = (headers, text) => Buffer.from([...headers, "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", text, ""].join("\r\n"));

test("interview invitations: one email per candidate, company address in To, only that candidate in BCC", async () => {
  useSmtp();
  seedPeople();
  const template = await invitationTemplate();
  assert.equal(template.subject, "You Have Been Shortlisted for an Interview");
  assert.equal(template.enabled, false, "bulk template must not switch on any automation");
  const preview = (await call("POST", "/campaigns/preview", await invitation())).json.data;
  assert.deepEqual(preview.addressing, { from: MAILBOX, to: MAILBOX, bccCount: 2, bccPerEmail: 1 });
  assert.match(preview.sample.email.body, /Helen HR/, "recruiter name comes from the signed-in user");

  const response = await launch(await invitation());
  assert.equal(response.status, 201);
  assert.equal(transport.sent.length, 2);
  for (const message of transport.sent) {
    assert.equal(message.to, MAILBOX, "To must be the company address");
    assert.equal(typeof message.bcc, "string", "exactly one BCC address");
    assert.ok(["ann@example.test", "ben@example.test"].includes(message.bcc));
    assert.equal(message.cc, undefined);
    const other = message.bcc === "ann@example.test" ? /ben@example\.test|Ben Bright/ : /ann@example\.test|Ann Able/;
    assert.equal(other.test(JSON.stringify(message)), false, "another candidate is named in the email");
    assert.match(message.subject, /Shortlisted for an Interview/);
  }
  assert.match(transport.sent.find((message) => message.bcc === "ann@example.test").text, /Hello Ann,/);
  assert.match(transport.sent[0].text, /Software Developer/);
  assert.equal(new Set(transport.sent.map((message) => message.messageId)).size, 2, "each email has its own Message-ID");
});

test("sending interview invitations never changes the application status or starts automations", async () => {
  useSmtp();
  seedPeople();
  await enable("candidate_shortlisted");
  await enable("candidate_rejected");
  await launch(await invitation());
  const ann = database.dump("recruitmentApplications")["app-ann"];
  const ben = database.dump("recruitmentApplications")["app-ben"];
  assert.equal(ann.status, "Shortlisted");
  assert.equal(ben.status, "To Be Reviewed");
  assert.equal(rows("recruitmentEvents").length, 0, "an automation event was created");
  assert.equal(transport.sent.length, 2, "only the two invitations were sent");
  assert.equal(ann.interviewEmail.status, "Sent");
  assert.ok(ann.interviewEmail.sentAt);
  assert.equal(ann.interviewEmail.campaignId, rows("recruitmentCampaigns")[0].id);
  assert.equal(rows("recruitmentSentEmails").length, 0, "campaign emails are not individual Sent Mail rows");
});

test("interview email status: Failed when SMTP refuses, Simulated in a dry run, never Sent without SMTP", async () => {
  useSmtp();
  seedPeople();
  transport.failFor.add("ben@example.test");
  await launch(await invitation());
  const apps = database.dump("recruitmentApplications");
  assert.equal(apps["app-ann"].interviewEmail.status, "Sent");
  assert.equal(apps["app-ben"].interviewEmail.status, "Failed");
  assert.equal(apps["app-ben"].interviewEmail.reason, "The recipient's mail server rejected the address; it may not exist or may be mistyped (SMTP 550)");
  assert.equal(apps["app-ben"].status, "To Be Reviewed");

  await launch(await invitation({ candidateIds: ["ann"] }), { dryRun: true });
  assert.equal(database.dump("recruitmentApplications")["app-ann"].interviewEmail.status, "Simulated");
  assert.equal(transport.sent.length, 1, "a dry run contacted somebody");

  for (const name of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"]) delete process.env[name];
  await launch(await invitation({ candidateIds: ["ben"] }));
  assert.notEqual(database.dump("recruitmentApplications")["app-ben"].interviewEmail.status, "Sent");
  assert.equal(transport.sent.length, 1);
});

test("the interview invitation is email only and needs a valid proposed time", async () => {
  seedPeople();
  assert.equal((await call("POST", "/campaigns/preview", await invitation({ channel: "both" }))).status, 400);
  assert.equal((await call("POST", "/campaigns/preview", await invitation({ proposedInterviewAt: "next week" }))).status, 400);
});

test("a reply to an interview invitation is linked to the candidate and the campaign", async () => {
  useSmtp();
  seedPeople();
  await launch(await invitation({ candidateIds: ["ann"] }));
  const messageId = transport.sent[0].messageId;
  await poll(raw([
    "Message-ID: <reply1@candidate.example.test>", "From: Ann <ann@example.test>", `To: ${MAILBOX}`,
    "Subject: Re: You Have Been Shortlisted for an Interview", "Date: Tue, 24 Nov 2026 09:00:00 +0000",
    `In-Reply-To: ${messageId}`, `References: ${messageId}`,
  ], "Yes, the proposed time works for me."));
  const [reply] = rows("recruitmentEmailReplies");
  assert.equal(reply.candidateId, "ann");
  const [recipient] = rows("recruitmentCampaignRecipients");
  assert.ok(recipient.respondedAt);
  assert.equal(recipient.replyEmailId, reply.id);
  const application = database.dump("recruitmentApplications")["app-ann"];
  assert.ok(application.interviewEmail.respondedAt);
  assert.equal(application.status, "Shortlisted", "a reply must not change the application status");
});

test("a bounce for an interview invitation marks the delivery Bounced and the interview email Failed", async () => {
  useSmtp();
  seedPeople();
  await launch(await invitation({ candidateIds: ["ann"] }));
  const messageId = transport.sent[0].messageId;
  await poll(raw([
    "Message-ID: <bounce1@mx.example.test>", "From: Mail Delivery Subsystem <mailer-daemon@mx.example.test>", `To: ${MAILBOX}`,
    "Subject: Delivery Status Notification (Failure)", "Date: Tue, 24 Nov 2026 09:00:00 +0000",
  ], `Your message was not delivered.\r\n\r\nMessage-ID: ${messageId}\r\nSubject: You Have Been Shortlisted for an Interview`));
  const [recipient] = rows("recruitmentCampaignRecipients");
  assert.equal(recipient.emailDelivery.status, "Bounced");
  assert.equal(database.dump("recruitmentApplications")["app-ann"].interviewEmail.status, "Failed");
  const [stored] = rows("recruitmentCampaigns");
  assert.equal(stored.counts.email.failed, 1);
  assert.equal(stored.counts.email.sent, 0);
  assert.equal(rows("recruitmentCandidates").length, 6, "the bounce created a candidate");
});

test("campaign emails are paced to the configured rate", async () => {
  useSmtp();
  seedPeople();
  process.env.RECRUITMENT_EMAILS_PER_MINUTE = "1200"; // one email every 50 ms
  const times = [];
  const original = fakeNodemailer.createTransport;
  fakeNodemailer.createTransport = (options) => {
    const instance = original(options);
    const send = instance.sendMail;
    instance.sendMail = async (message) => { times.push(Date.now()); return send(message); };
    return instance;
  };
  try {
    await launch(await invitation({ candidateIds: ["ann", "ben"] }));
  } finally {
    fakeNodemailer.createTransport = original;
    process.env.RECRUITMENT_EMAILS_PER_MINUTE = "0";
  }
  assert.equal(times.length, 2);
  assert.ok(times[1] - times[0] >= 45, `emails were ${times[1] - times[0]} ms apart`);
});

test("applicant ranking uses real AI scores only; unanalysed applicants are listed without a rank", async () => {
  seedPeople();
  database.put("recruitmentAiResults", "ai-ann", { candidateId: "ann", jobId: "job1", status: "Completed", score: 72, analyzedAt: "2026-11-21T00:00:00.000Z" });
  database.put("recruitmentAiResults", "ai-ben", { candidateId: "ben", jobId: null, status: "Completed", score: 40, analyzedAt: "2026-11-21T00:00:00.000Z",
    result: { jobMatches: [{ jobTitle: "Graphic Designer", matchScore: 40 }, { jobTitle: "Software Developer", matchScore: 88 }] } });
  database.put("recruitmentAiResults", "ai-dan", { candidateId: "dan", jobId: "job1", status: "Failed", score: null, createdAt: "2026-11-21T00:00:00.000Z" });
  const response = await call("GET", "/jobs/job1/ranking");
  assert.equal(response.status, 200);
  const { job, applicants } = response.json.data;
  assert.equal(job.title, "Software Developer");
  assert.deepEqual(applicants.map((row) => [row.candidateId, row.rank, row.score]), [
    ["ben", 1, 88], ["ann", 2, 72], ["dan", null, null], ["eve", null, null],
  ]);
  assert.equal(applicants.find((row) => row.candidateId === "dan").analysisStatus, "Failed");
  assert.equal(applicants.find((row) => row.candidateId === "eve").analysisStatus, "Not analysed");
  assert.equal(applicants.find((row) => row.candidateId === "dan").hasValidEmail, false);
  assert.equal(applicants.find((row) => row.candidateId === "ann").applicationStatus, "Shortlisted");
  assert.equal((await call("GET", "/jobs/missing/ranking")).status, 404);
});

test("ranking shows each applicant's interview email status", async () => {
  useSmtp();
  seedPeople();
  await launch(await invitation({ candidateIds: ["ann"] }));
  const { applicants } = (await call("GET", "/jobs/job1/ranking")).json.data;
  assert.equal(applicants.find((row) => row.candidateId === "ann").interviewEmail.status, "Sent");
  assert.equal(applicants.find((row) => row.candidateId === "ben").interviewEmail, null);
});

test("a candidate's communication history lists received, sent and bulk emails newest first, without bodies", async () => {
  useSmtp();
  seedPeople();
  await poll(mime({ id: "hist1", from: "Ann <ann@example.test>", subject: "Question about the role", text: "Hello, my name is Ann Able." }));
  const received = rows("recruitmentEmailReplies").find((row) => row.subject === "Question about the role");
  assert.equal(received.candidateId, "ann", "the email was matched to Ann by address");
  const replied = await call("POST", `/mail/received/${received.id}/reply`, { body: "Thanks, Ann." });
  assert.equal(replied.status, 200, replied.text);
  await launch(await invitation({ candidateIds: ["ann"] }));
  const response = await call("GET", "/candidates/ann/communications");
  assert.equal(response.status, 200);
  const items = response.json.data;
  const types = items.map((item) => item.type);
  assert.ok(types.includes("Email received"), JSON.stringify(types));
  assert.ok(types.includes("Interview invitation (bulk)"));
  assert.ok(items.some((item) => item.direction === "out" && item.link?.kind === "sent"));
  assert.equal(items.find((item) => item.type === "Interview invitation (bulk)").status, "Sent");
  assert.equal(JSON.stringify(items).includes("Thanks, Ann."), false, "history must not include bodies");
  const dates = items.map((item) => item.at);
  assert.deepEqual(dates, [...dates].sort().reverse());
  assert.equal((await call("GET", "/candidates/nobody/communications")).status, 404);
});

// ==================================================================== Version 1 completion audit

test("interview invitations validate addresses, ignore duplicate selections and send once per confirmation", async () => {
  useSmtp();
  seedPeople();
  const body = await invitation({ candidateIds: ["ann", "ann", "cal", "dan"] });
  const preview = (await call("POST", "/campaigns/preview", body)).json.data;
  assert.equal(preview.recipients.length, 3, "a duplicate selection was not removed");
  const reasons = Object.fromEntries(preview.recipients.map((row) => [row.candidateId, row.emailDecision.reason]));
  assert.deepEqual(reasons, { ann: null, cal: "Missing email address", dan: "Invalid email address" });
  assert.deepEqual(preview.addressing, { from: MAILBOX, to: MAILBOX, bccCount: 1, bccPerEmail: 1 });
  assert.equal(preview.summary.emailCount, 1);

  const confirmation = key();
  const first = await launch(body, { key: confirmation });
  const second = await launch(body, { key: confirmation });
  assert.equal(first.json.data.created, true);
  assert.equal(second.json.data.created, false, "the same confirmation started a second send");
  assert.equal(transport.sent.length, 1, "duplicate or invalid recipients were emailed");
  assert.equal(transport.sent[0].bcc, "ann@example.test");
  const recipients = Object.fromEntries(rows("recruitmentCampaignRecipients").map((row) => [row.candidateId, row.emailDelivery.status]));
  assert.deepEqual(recipients, { ann: "Sent", cal: "Not sent", dan: "Not sent" });
  const apps = database.dump("recruitmentApplications");
  assert.equal(apps["app-dan"].interviewEmail, undefined, "an excluded candidate got an interview email status");
});

test("per-candidate results are listed with reasons, and retry resends only the failed candidate", async () => {
  useSmtp();
  seedPeople();
  transport.failFor.add("ben@example.test");
  const launched = await launch(await invitation());
  const id = launched.json.data.id;
  const detail = (await call("GET", `/campaigns/${id}`)).json.data;
  assert.equal(detail.status, "Partially successful");
  assert.equal(detail.counts.email.sent, 1);
  assert.equal(detail.counts.email.failed, 1);
  const byId = Object.fromEntries(detail.recipients.map((row) => [row.candidateId, row.emailDelivery]));
  assert.equal(byId.ann.status, "Sent");
  assert.equal(byId.ben.status, "Failed");
  assert.equal(byId.ben.reason, "The recipient's mail server rejected the address; it may not exist or may be mistyped (SMTP 550)");
  assert.equal(JSON.stringify(detail).includes("Fake-Smtp-Pass-31"), false, "SMTP password exposed");

  transport.failFor.clear();
  const retried = await call("POST", `/campaigns/${id}/retry`, {});
  assert.equal(retried.status, 200);
  await campaigns.waitForCampaign(id);
  assert.equal(transport.sent.length, 2, "the successful candidate was emailed again");
  assert.equal(transport.sent[1].bcc, "ben@example.test");
  assert.equal(transport.sent[1].to, MAILBOX);
  const apps = database.dump("recruitmentApplications");
  assert.equal(apps["app-ben"].interviewEmail.status, "Sent");
  assert.ok(apps["app-ben"].interviewEmail.sentAt);
  assert.equal(apps["app-ben"].status, "To Be Reviewed", "retry changed the application status");
  assert.equal((await call("GET", `/campaigns/${id}`)).json.data.status, "Completed");
});

test("the recorded send time appears in the ranking and in the candidate history", async () => {
  useSmtp();
  seedPeople();
  const before = new Date().toISOString();
  await launch(await invitation({ candidateIds: ["ann"] }));
  const after = new Date().toISOString();
  const { applicants } = (await call("GET", "/jobs/job1/ranking")).json.data;
  const sentAt = applicants.find((row) => row.candidateId === "ann").interviewEmail.sentAt;
  assert.ok(sentAt >= before && sentAt <= after, `sentAt ${sentAt} is not the send time`);
  const history = (await call("GET", "/candidates/ann/communications")).json.data;
  const entry = history.find((item) => item.type === "Interview invitation (bulk)");
  assert.ok(entry.at >= before && entry.at <= after, "history has no send time");
  assert.equal(entry.subject, "You Have Been Shortlisted for an Interview");
});

// ==================================================================== PDF §9 placeholders

const PDF_BODY = [
  "Hello {{FirstName}} {{LastName}} ({{FullName}}),",
  "Position: {{Position}}",
  "Proposed Interview Time: {{InterviewDate}} at {{InterviewTime}}",
  "{{CompanyName}}",
  "{{RecruiterName}}",
  "{{RecruiterPhone}}",
].join("\n");

test("the bulk interview template saves with every PDF placeholder; other templates still refuse ones they cannot fill", async () => {
  const saved = await call("PUT", "/templates/bulk_interview_invitation", { name: "Invite", enabled: false, subject: "Interview for {{Position}} at {{CompanyName}}", body: PDF_BODY });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.json.data.body, PDF_BODY);
  assert.equal(saved.json.data.enabled, false);
  const listed = (await call("GET", "/templates")).json.data.find((item) => item.kind === "bulk_interview_invitation");
  assert.deepEqual(
    Object.keys(listed.aliases).filter((name) => /^[A-Z]/.test(name)).sort(),
    ["CompanyName", "FirstName", "FullName", "InterviewDate", "InterviewTime", "LastName", "Position", "RecruiterName", "RecruiterPhone"],
  );
  const lower = await call("PUT", "/templates/bulk_interview_invitation", { name: "Invite", enabled: false, subject: "Hi {{firstname}}", body: "{{POSITION}} {{ InterviewDate }}" });
  assert.equal(lower.status, 200, "case or spacing variants were refused");

  const wrongKind = await call("PUT", "/templates/candidate_rejected", { name: "x", enabled: false, subject: "s", body: "Regards, {{RecruiterName}}" });
  assert.equal(wrongKind.status, 400);
  assert.match(wrongKind.json.message, /Unknown placeholder: \{\{RecruiterName\}\}/);
  const malformed = await call("PUT", "/templates/bulk_interview_invitation", { name: "x", enabled: false, subject: "s", body: "Hello {{First Name}}" });
  assert.equal(malformed.status, 400);
  assert.match(malformed.json.message, /Unknown placeholder: \{\{First Name\}\}/);
  const bracket = await call("PUT", "/templates/bulk_interview_invitation", { name: "x", enabled: false, subject: "s", body: "Thank you,\n[Company Name]" });
  assert.equal(bracket.status, 400);
  assert.match(bracket.json.message, /Replace \[Company Name\] with \{\{CompanyName\}\}/);
});

test("every PDF placeholder is filled from each candidate's own data in each separate email", async () => {
  useSmtp();
  seedPeople();
  database.put("settings", "letterCompany", { name: "KD Test Company" });
  assert.equal((await call("PUT", "/automation/settings", { hrContact: "", recruiterPhone: "+94 11 222 3333" })).status, 200);
  const body = await invitation({ subject: "Interview for {{Position}} at {{CompanyName}}", emailBody: PDF_BODY, proposedInterviewAt: "2026-12-01T04:30:00.000Z" });

  const preview = (await call("POST", "/campaigns/preview", body)).json.data;
  assert.equal(preview.summary.emailCount, 2);
  assert.equal(preview.sample.email.body.includes("{{"), false, "the preview kept a placeholder");

  await launch(body);
  assert.equal(transport.sent.length, 2);
  const byBcc = Object.fromEntries(transport.sent.map((message) => [message.bcc, message]));
  const expected = {
    "ann@example.test": ["Hello Ann Able (Ann Able),", "Ben", "Bright"],
    "ben@example.test": ["Hello Ben Bright (Ben Bright),", "Ann", "Able"],
  };
  for (const [address, [greeting, ...others]] of Object.entries(expected)) {
    const message = byBcc[address];
    assert.equal(message.subject, "Interview for Software Developer at KD Test Company");
    assert.equal(message.text, [
      greeting,
      "Position: Software Developer",
      "Proposed Interview Time: Tuesday, 1 December 2026 at 10:00 am",
      "KD Test Company",
      "Helen HR",
      "+94 11 222 3333",
    ].join("\n"));
    for (const other of others) assert.equal(message.text.includes(other), false, `${address} received another candidate's details`);
    assert.equal(/\{\{|\}\}|\[Sample\]/.test(`${message.subject}\n${message.text}`), false, "placeholder or sample value sent");
  }
});

test("missing values: the candidate is left out with the placeholder as written; an empty recruiter phone line is dropped", async () => {
  useSmtp();
  seedPeople();
  database.put("recruitmentCandidates", "nan", { name: "", email: "nan@example.test", status: "New", createdAt: "2026-11-01T00:00:00.000Z" });
  database.put("recruitmentApplications", "app-nan", { candidateId: "nan", jobId: "job1", status: "Shortlisted", appliedAt: "2026-11-20T09:00:00.000Z" });
  const body = await invitation({ candidateIds: ["ann", "nan"], emailBody: PDF_BODY });

  const preview = (await call("POST", "/campaigns/preview", body)).json.data;
  const nan = preview.recipients.find((row) => row.candidateId === "nan");
  assert.equal(nan.emailDecision.eligible, false);
  assert.match(nan.emailDecision.reason, /^Missing information for \{\{FirstName\}\}/);

  const noTime = (await call("POST", "/campaigns/preview", { ...body, candidateIds: ["ann"], proposedInterviewAt: null })).json.data;
  assert.equal(noTime.recipients[0].emailDecision.reason, "Missing information for {{InterviewDate}}, {{InterviewTime}}");

  await launch(body);
  assert.equal(transport.sent.length, 1, "a candidate with missing values was emailed");
  assert.equal(transport.sent[0].bcc, "ann@example.test");
  assert.equal(transport.sent[0].text.endsWith("Helen HR"), true, "the empty {{RecruiterPhone}} line was not dropped");
  assert.equal(transport.sent[0].text.includes("{{"), false);
});

test("unknown, malformed or bracket placeholders stop a Bulk Send before anyone is considered", async () => {
  useSmtp();
  seedPeople();
  for (const [text, message] of [
    ["Hi {{Salary}}", /Unknown placeholder: \{\{Salary\}\}/],
    ["Hi {{First Name}}", /Unknown placeholder: \{\{First Name\}\}/],
    ["Time: [DATE/TIME]", /Replace \[DATE\/TIME\] with \{\{InterviewDate\}\} at \{\{InterviewTime\}\}/],
  ]) {
    const response = await call("POST", "/campaigns/preview", await invitation({ emailBody: text }));
    assert.equal(response.status, 400, text);
    assert.match(response.json.message, message);
  }
  const general = await call("POST", "/campaigns/preview", campaign({ emailBody: "Hi {{FirstName}} from {{CompanyName}}" }));
  assert.equal(general.status, 200, "PDF names are accepted in a general Bulk Send email too");
  assert.equal(transport.sent.length, 0);
});

test("a delivery whose text still holds a placeholder is never sent", async () => {
  useSmtp();
  const timestamp = new Date().toISOString();
  database.put("recruitmentCampaigns", "c_guard", {
    name: "Guard", channel: "email", channels: { email: true, message: false }, campaignType: "interview_invitation",
    dryRun: false, status: "Queued", counts: {}, createdAt: timestamp,
  });
  database.put("recruitmentCampaignRecipients", "c_guard_x", {
    campaignId: "c_guard", candidateId: "x", name: "X", email: "x@example.test", applicationId: null,
    emailDelivery: { status: "Pending", attempts: 0, history: [], subject: "Hello", body: "Dear {{FirstName}}" },
    messageDelivery: null, createdAt: timestamp,
  });
  await campaigns.processCampaign("c_guard");
  assert.equal(transport.sent.length, 0, "an email with a placeholder was sent");
  const recipient = database.dump("recruitmentCampaignRecipients").c_guard_x;
  assert.equal(recipient.emailDelivery.status, "Failed");
  assert.equal(recipient.emailDelivery.reason, "The email still contains a placeholder, so it was not sent");
});
