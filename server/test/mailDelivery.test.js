// Real mail delivery with the installed Nodemailer against a fake SMTP server on this computer:
// STARTTLS and direct TLS with full certificate checks, the app's own messages, failures and the
// recorded delivery status. Nothing leaves the machine. No ALLOW_REAL_MESSAGES here: a server on
// localhost is usable by itself.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import nodemailer from "nodemailer";
import { simpleParser } from "mailparser";
import { createDeliveringSmtpServer } from "./support/fakeMailServers.js";
import { getTestCertificate } from "./support/testCertificate.js";

process.env.NODE_ENV = "test";
for (const name of ["ALLOW_REAL_MESSAGES", "ENABLE_BACKGROUND_JOBS", "K_SERVICE", "FUNCTION_TARGET", "RENDER"]) delete process.env[name];

const certificate = getTestCertificate();
const skip = certificate ? false : "openssl is not available to create a test certificate";
const PASSWORD = "Fake-Smtp-Pass-31";
const USER = "recruiting@example.test";

let starttls;
let direct;
let mail;
let campaigns;
let emailService;
let database;
let httpServer;
let baseUrl;
const smtp = (server, secure = false) => ({ host: "localhost", port: server.port, secure, user: USER, password: PASSWORD });
const rows = (collection) => Object.entries(database.dump(collection)).map(([id, data]) => ({ id, ...data }));
const call = async (method, path, body) => {
  const reply = await fetch(`${baseUrl}/api/recruitment${path}`, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: reply.status, json: await reply.json() };
};
const seed = () => ({
  recruitmentCandidates: {
    ann: { name: "Ann Able", email: "ann@example.test", status: "New" },
    ben: { name: "Ben Bright", email: "ben@example.test", status: "New" },
  },
});

before(async () => {
  if (skip) return;
  starttls = await createDeliveringSmtpServer({ tls: certificate }).start("::");
  direct = await createDeliveringSmtpServer({ tls: certificate, directTls: true }).start("::");
  Object.assign(process.env, { SMTP_HOST: "localhost", SMTP_PORT: String(starttls.port), SMTP_USER: USER, SMTP_PASS: PASSWORD });

  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed());
  const proxy = new Proxy({}, { get: (_, name) => database[name] });
  const recruitmentFirestore = createRecruitmentFirestoreService({ database: proxy, bucket: null });
  // Sending writes an audit entry through the real database client. With no network that client
  // waits on retries and keeps this test process alive; the audit is not what is tested here.
  mock.module(new URL("../services/auditService.js", import.meta.url).href, {
    namedExports: { auditSafe: (value) => JSON.parse(JSON.stringify(value)), writeAuditEntry: async () => true, logAudit: async () => true },
  });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore } });
  const pass = (req, res, next) => { req.user = { uid: "hr-uid", id: "hr-1", name: "Helen HR", role: "HR", status: "Active" }; next(); };
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, { defaultExport: pass, namedExports: { verifyToken: pass } });

  mail = await import("../services/mailService.js");
  emailService = await import("../services/recruitmentEmailService.js");
  campaigns = await import("../services/recruitmentCampaignService.js");
  const { default: router } = await import("../routes/recruitment.route.js");
  const express = (await import("express")).default;
  const app = express();
  app.use(express.json());
  app.use("/api/recruitment", router);
  await new Promise((resolve) => { httpServer = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});
after(async () => {
  if (skip) return;
  await new Promise((resolve) => httpServer.close(resolve));
  await Promise.all([starttls.stop(), direct.stop()]);
});
beforeEach(() => {
  if (skip) return;
  for (const server of [starttls, direct]) { server.messages.length = 0; server.rules.refuse = () => null; }
});

for (const [label, secure] of [["STARTTLS", false], ["direct TLS", true]]) {
  test(`recruitment mail is delivered over ${label} with BCC kept out of the headers and threading kept`, { skip }, async () => {
    const server = secure ? direct : starttls;
    const result = await mail.sendRecruitmentMail({
      to: USER, bcc: "ann@example.test", subject: "Interview – Ünïcode", text: "Line one\n.leading dot\nLine three",
      smtp: smtp(server, secure), messageId: "<m1@example.test>", inReplyTo: "<m0@example.test>", references: ["<m0@example.test>"],
    });
    assert.equal(result.messageId, "<m1@example.test>");
    const [message] = server.messages;
    assert.equal(message.overTls, true);
    assert.equal(message.from, USER);
    assert.deepEqual(message.to.sort(), ["ann@example.test", USER].sort());
    assert.doesNotMatch(message.raw, /^Bcc:/im);
    assert.doesNotMatch(message.raw, /ann@example\.test/);
    const parsed = await simpleParser(message.raw);
    assert.equal(parsed.subject, "Interview – Ünïcode");
    assert.equal(parsed.text.trim(), "Line one\n.leading dot\nLine three");
    assert.equal(parsed.inReplyTo, "<m0@example.test>");
  });
}

test("the SMTP connection check logs in and sends nothing", { skip }, async () => {
  await mail.verifyRecruitmentSmtp(smtp(starttls));
  assert.equal(starttls.messages.length, 0);
});

test("a refused or temporarily refused recipient is reported with a safe reason", { skip }, async () => {
  const send = () => mail.sendRecruitmentMail({ to: "ann@example.test", subject: "s", text: "t", smtp: smtp(starttls) });
  starttls.rules.refuse = () => "550 5.1.1 no such user";
  await assert.rejects(send, (error) => error.failure.category === "recipient" && !error.failure.temporary && !error.message.includes(PASSWORD));
  starttls.rules.refuse = () => "451 4.3.0 try later";
  await assert.rejects(send, (error) => error.failure.category === "temporary" && error.failure.temporary);
  assert.equal(starttls.messages.length, 0);
});

test("the password reset template arrives as HTML and plain text with the link", { skip }, async () => {
  const link = "http://localhost:5173/reset-password?mode=resetPassword&oobCode=fictional";
  await mail.sendPasswordResetMail({ to: "hr@example.test", name: "Hana <Admin>", link });
  const parsed = await simpleParser(starttls.messages[0].raw);
  assert.equal(parsed.subject, "Reset your HR Portal password");
  assert.ok(parsed.text.includes(link));
  assert.ok(parsed.html.includes("Hana &lt;Admin&gt;"));
});

// HRMS itself sends no attachments; this guards the library for when it does, and for the parser
// that shares it.
test("the upgraded library carries an attachment intact", { skip }, async () => {
  const transport = nodemailer.createTransport({ host: "localhost", port: starttls.port, requireTLS: true, auth: { user: USER, pass: PASSWORD } });
  const content = Buffer.from("%PDF-1.4 fictional");
  await transport.sendMail({ from: USER, to: "ann@example.test", subject: "a", text: "t", attachments: [{ filename: "letter.pdf", content, contentType: "application/pdf" }] });
  transport.close();
  const [attachment] = (await simpleParser(starttls.messages[0].raw)).attachments;
  assert.equal(attachment.filename, "letter.pdf");
  assert.deepEqual(attachment.content, content);
});

test("manual mail records Sent or Failed", { skip }, async () => {
  const sent = await emailService.deliverRecruitmentEmail({ to: "ann@example.test", subject: "Hello", text: "Hi", user: { uid: "hr-uid", name: "Helen HR" } });
  assert.equal(sent.status, "Sent");
  starttls.rules.refuse = () => "550 5.1.1 no such user";
  const failed = await emailService.deliverRecruitmentEmail({ to: "ben@example.test", subject: "Hello", text: "Hi", user: { uid: "hr-uid", name: "Helen HR" } });
  assert.equal(failed.status, "Failed");
  assert.equal(failed.failureCategory, "recipient");
  assert.deepEqual(rows("recruitmentSentEmails").map((row) => row.status).sort(), ["Failed", "Sent"]);
});

test("a campaign tracks each recipient and a retry resends only the failure", { skip }, async () => {
  starttls.rules.refuse = (address) => (address === "ben@example.test" ? "451 4.3.0 try later" : null);
  const created = await call("POST", "/campaigns", {
    name: "Fictional update", channel: "email", recipientGroup: "all", subject: "Hello {{candidate_name}}",
    emailBody: "Dear {{candidate_name}}", messageBody: "", confirmed: true, confirmationKey: "delivery-test-key-1",
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const id = created.json.data.id;
  await campaigns.waitForCampaign(id);
  const statuses = async () => Object.fromEntries((await call("GET", `/campaigns/${id}`)).json.data.recipients.map((row) => [row.candidateId, row.emailDelivery.status]));
  assert.deepEqual(await statuses(), { ann: "Sent", ben: "Failed" });
  assert.equal(starttls.messages.length, 1);

  starttls.rules.refuse = () => null;
  assert.equal((await call("POST", `/campaigns/${id}/retry`, {})).json.data.queued, 1);
  await campaigns.waitForCampaign(id);
  assert.deepEqual(await statuses(), { ann: "Sent", ben: "Sent" });
  assert.deepEqual(starttls.messages.map((message) => message.to), [["ann@example.test"], ["ben@example.test"]]);
});
