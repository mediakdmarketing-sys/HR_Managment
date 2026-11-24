// Mailbox (Inbox / Sent / Trash, conversations, replies, attachments) end to end through the
// HTTP API. SIMULATED DELIVERY ONLY: nodemailer and ImapFlow are in-memory fakes, so no
// mailbox is contacted and no email is sent. "Sent" in these tests means the fake SMTP
// transport accepted the message. Firestore and Storage are in-memory fakes; auth is a stub.
import assert from "node:assert/strict";
import { format } from "node:util";
import { after, before, beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) {
  if (/^(SMTP_|IMAP_|RECRUITMENT_EMAIL_|RECRUITMENT_CREDENTIALS_KEY|MAIL_FROM|GROQ_|GHL_)/.test(name)) delete process.env[name];
}
const MAILBOX = "recruiting@example.test";
const SMTP_PASSWORD = "Fake-Smtp-Pass-31";
Object.assign(process.env, {
  RECRUITMENT_EMAIL_HOST: "imap.example.test",
  RECRUITMENT_EMAIL_USER: MAILBOX,
  RECRUITMENT_EMAIL_PASSWORD: "Fake-Imap-Pass-42",
});
const useSmtp = () => Object.assign(process.env, {
  SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_USER: MAILBOX, SMTP_PASS: SMTP_PASSWORD,
});

// ---- fakes ----
const transport = { created: [], sent: [], failWith: null };
const fakeNodemailer = {
  createTransport(options) {
    transport.created.push(options);
    return {
      async sendMail(message) {
        if (transport.failWith) throw transport.failWith;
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
  async connect() { this.usable = true; }
  async getMailboxLock() { return { release() {} }; }
  async search() { return imapState.messages.map((_, index) => index + 1); }
  async fetchOne(uid) { return { uid, source: imapState.messages[uid - 1] }; }
  async logout() { this.usable = false; }
  close() { this.usable = false; }
}
const signedUrlCalls = [];
const storedFiles = new Map();
const bucket = {
  file: (path) => ({
    save: async (bytes) => { storedFiles.set(path, bytes); },
    getSignedUrl: async (options) => { signedUrlCalls.push({ path, options }); return [`https://storage.example.test/${encodeURIComponent(path)}?signed`]; },
  }),
};

const mime = ({ id, from, to = MAILBOX, subject, text, attachments = [], inReplyTo, references, date = "Mon, 23 Nov 2026 09:00:00 +0000" }) => {
  const boundary = "fixture-boundary";
  const parts = [`Content-Type: text/plain; charset=utf-8\r\n\r\n${text}`];
  for (const file of attachments) {
    parts.push([
      `Content-Type: ${file.contentType}; name="${file.filename}"`,
      `Content-Disposition: attachment; filename="${file.filename}"`,
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(file.content).toString("base64"),
    ].join("\r\n"));
  }
  return Buffer.from([
    `Message-ID: ${id}`,
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Date: ${date}`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`] : []),
    ...(references ? [`References: ${references}`] : []),
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    ...parts.map((part) => `--${boundary}\r\n${part}`),
    `--${boundary}--`,
    "",
  ].join("\r\n"));
};

const PRIVATE_BODY = "Private-body-marker-7731: my notice period is two months.";
const application = () => mime({
  id: "<app-1@candidate.example.test>",
  from: "Jane Applicant <jane@candidate.example.test>",
  subject: "Application for Software Developer",
  text: `Hello, please find my CV attached. ${PRIVATE_BODY} ${"More detail. ".repeat(30)}`,
  attachments: [
    { filename: "jane_cv.txt", contentType: "text/plain", content: "Jane Applicant\nSkills: JavaScript, React" },
    { filename: "portfolio.zip", contentType: "application/zip", content: "PK fake zip" },
  ],
});

let database;
let emailService;
let baseUrl;
let httpServer;

const seed = () => ({
  recruitmentJobs: {
    job1: { title: "Software Developer", normalizedTitle: "software developer", status: "Open", createdAt: "2026-01-01T00:00:00.000Z" },
  },
});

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
  const { result, output } = await captureOutput(() => emailService.pollRecruitmentEmails());
  assert.equal(result.errorCount, 0, `poll errors: ${result.error}\n${output}`);
  return { result, output };
};
const call = async (method, path, body) => {
  const response = await fetch(`${baseUrl}/api/recruitment${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
};
const rows = (collection) => Object.entries(database.dump(collection)).map(([id, data]) => ({ id, ...data }));
const received = () => rows("recruitmentEmailReplies");
const sentEmails = () => rows("recruitmentSentEmails");

before(async () => {
  mock.module("nodemailer", { defaultExport: fakeNodemailer });
  mock.module("imapflow", { namedExports: { ImapFlow: FakeImapFlow } });
  // Sending writes an audit entry through the real database client. With no network that client
  // waits on retries and keeps this test process alive; the audit is not what is tested here.
  mock.module(new URL("../services/auditService.js", import.meta.url).href, {
    namedExports: { auditSafe: (value) => JSON.parse(JSON.stringify(value)), writeAuditEntry: async () => true, logAudit: async () => true },
  });
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed());
  const proxy = new Proxy({}, { get: (_, key) => database[key] });
  const recruitmentFirestore = createRecruitmentFirestoreService({ database: proxy, bucket });
  const passThroughAuth = (req, res, next) => {
    req.user = { uid: "hr-uid", id: "hr-1", name: "Helen HR", role: "HR", status: "Active" };
    next();
  };
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, {
    defaultExport: passThroughAuth,
    namedExports: { verifyToken: passThroughAuth },
  });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, {
    namedExports: { recruitmentFirestore },
  });
  emailService = await import("../services/recruitmentEmailService.js");
  const { default: recruitmentRouter } = await import("../routes/recruitment.route.js");
  const express = (await import("express")).default;
  const app = express();
  app.use(express.json());
  app.use("/api/recruitment", recruitmentRouter);
  await new Promise((resolve) => { httpServer = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(() => new Promise((resolve) => httpServer.close(resolve)));

beforeEach(async () => {
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed());
  for (const name of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"]) delete process.env[name];
  Object.assign(transport, { created: [], sent: [], failWith: null });
  signedUrlCalls.length = 0;
  storedFiles.clear();
});

test("a received email stores its recipient, thread and every attachment's details", async () => {
  await poll(application());
  const [email] = received();
  assert.equal(email.fromEmail, "jane@candidate.example.test");
  assert.equal(email.toEmail, MAILBOX);
  assert.deepEqual(email.toEmails, [MAILBOX]);
  assert.match(email.threadId, /^t_[0-9a-f]{32}$/);
  assert.equal(email.attachments.length, 2);
  const cv = email.attachments.find((item) => item.fileName === "jane_cv.txt");
  const zip = email.attachments.find((item) => item.fileName === "portfolio.zip");
  assert.ok(cv.attachmentId, "the stored CV is linked to the email");
  assert.ok(database.dump("recruitmentAttachments")[cv.attachmentId], "linked attachment record exists");
  assert.equal(zip.attachmentId, null);
  assert.match(zip.note, /only PDF, DOCX and TXT/);
  assert.equal(storedFiles.size, 1, "only the validated CV file is stored");
});

test("the inbox list has no message bodies; opening an email returns the body and conversation", async () => {
  await poll(application());
  const list = await call("GET", "/mail?box=inbox");
  assert.equal(list.status, 200);
  const [item] = list.json.data;
  assert.equal(item.kind, "received");
  assert.equal(item.subject, "Application for Software Developer");
  assert.equal(item.fromEmail, "jane@candidate.example.test");
  assert.equal(item.isRead, false);
  assert.equal("body" in item, false, "list must not include the full body");
  assert.ok(item.preview.length <= 140);
  assert.equal(item.attachments.length, 2);

  const opened = await call("GET", `/mail/received/${item.id}`);
  assert.equal(opened.status, 200);
  assert.ok(opened.json.data.message.body.includes(PRIVATE_BODY));
  assert.equal(opened.json.data.thread.length, 1);
});

test("read and unread are stored and filterable", async () => {
  await poll(application());
  const [{ id }] = received();
  assert.equal((await call("PATCH", `/mail/received/${id}/read`, { isRead: true })).status, 200);
  assert.equal(received()[0].isRead, true);
  assert.equal((await call("GET", "/mail?box=inbox&filter=unread")).json.data.length, 0);
  assert.equal((await call("PATCH", `/mail/received/${id}/read`, { isRead: false })).status, 200);
  assert.equal(received()[0].isRead, false);
  assert.equal((await call("GET", "/mail?box=inbox&filter=unread")).json.data.length, 1);
  assert.equal((await call("PATCH", `/mail/received/${id}/read`, { isRead: "yes" })).status, 400);
  assert.equal((await call("PATCH", "/mail/received/missing/read", { isRead: true })).status, 404);
});

test("delete moves an email to Trash without removing it, and restore brings it back", async () => {
  await poll(application());
  const [{ id }] = received();
  const trashed = await call("POST", `/mail/received/${id}/trash`);
  assert.equal(trashed.status, 200);
  assert.ok(received()[0].deletedAt, "record kept with deletedAt");
  assert.equal(received()[0].deletedBy, "hr-uid");
  assert.equal(received()[0].body.includes(PRIVATE_BODY), true, "original content preserved");
  assert.equal((await call("GET", "/mail?box=inbox")).json.data.length, 0);
  assert.deepEqual((await call("GET", "/mail?box=trash")).json.data.map((row) => row.id), [id]);

  const restored = await call("POST", `/mail/received/${id}/restore`);
  assert.equal(restored.status, 200);
  assert.equal(received()[0].deletedAt, null);
  assert.equal((await call("GET", "/mail?box=inbox")).json.data.length, 1);
  assert.equal((await call("GET", "/mail?box=trash")).json.data.length, 0);
});

test("the generic data API cannot hard-delete, fabricate or rewrite received emails", async () => {
  await poll(application());
  const [{ id }] = received();
  const removed = await call("DELETE", `/data/recruitmentEmailReplies/${id}`);
  assert.equal(removed.status, 400);
  assert.equal(received().length, 1, "email still exists");
  const created = await call("POST", "/data/recruitmentEmailReplies", { candidateId: null, isRead: false });
  assert.equal(created.status, 400);
  for (const payload of [{ body: "edited" }, { subject: "edited" }, { fromEmail: "x@example.test" }, { deletedAt: null }]) {
    assert.equal((await call("PATCH", `/data/recruitmentEmailReplies/${id}`, payload)).status, 400, Object.keys(payload)[0]);
  }
  assert.equal((await call("PATCH", `/data/recruitmentEmailReplies/${id}`, { isRead: true })).status, 200);
});

test("a reply goes to the original sender with threading headers and appears in Sent and the conversation", async () => {
  useSmtp();
  await poll(application());
  const [original] = received();
  const response = await call("POST", `/mail/received/${original.id}/reply`, {
    body: "Thank you, Jane. Are you free on Tuesday?",
    to: "attacker@example.test", // ignored: the recipient comes from the stored email
  });
  assert.equal(response.status, 200, response.text);
  assert.equal(response.json.data.status, "Sent");
  assert.equal(response.json.data.delivered, true);

  assert.equal(transport.sent.length, 1, "one message accepted by the fake SMTP transport");
  const [message] = transport.sent;
  assert.equal(message.to, "jane@candidate.example.test");
  assert.equal(message.subject, "Re: Application for Software Developer");
  assert.equal(message.inReplyTo, "<app-1@candidate.example.test>");
  assert.deepEqual(message.references, ["<app-1@candidate.example.test>"]);
  assert.match(message.messageId, /^<[0-9a-f-]+@example\.test>$/);

  const [sent] = sentEmails();
  assert.equal(sent.toEmail, "jane@candidate.example.test");
  assert.equal(sent.toName, "Jane Applicant");
  assert.equal(sent.candidateId, original.candidateId);
  assert.equal(sent.threadId, original.threadId);
  assert.equal(sent.inReplyToEmailId, original.id);
  assert.equal(sent.providerMessageId, message.messageId);
  assert.equal(sent.status, "Sent");
  assert.equal(sent.deliveryMode, "smtp");
  assert.equal(sent.sentByName, "Helen HR");
  // QA R4-7: the From name shown is the one in the real header, not the staff member who pressed send.
  assert.ok(sent.fromDisplayName, "the sender identity name is stored");
  const [listed] = (await call("GET", "/mail?box=sent")).json.data;
  assert.equal(listed.fromName, sent.fromDisplayName);
  assert.equal(listed.fromIsIdentity, true);
  assert.equal(listed.sentByName, "Helen HR");
  assert.ok(received()[0].lastRepliedAt);
  assert.equal(received()[0].isRead, true);

  const sentBox = (await call("GET", "/mail?box=sent")).json.data;
  assert.equal(sentBox.length, 1, "the send-history log is not listed a second time");
  assert.equal(sentBox[0].toEmail, "jane@candidate.example.test");
  assert.equal(sentBox[0].simulated, false);

  const conversation = (await call("GET", `/mail/received/${original.id}`)).json.data.thread;
  assert.deepEqual(conversation.map((item) => item.kind), ["received", "sent"]);
});

test("the candidate's answer to our reply joins the same conversation, even without keywords", async () => {
  useSmtp();
  await poll(application());
  const [original] = received();
  await call("POST", `/mail/received/${original.id}/reply`, { body: "Are you free on Tuesday?" });
  const ourId = transport.sent[0].messageId;

  // Sent from a different address with no recruitment keywords: kept only because it
  // answers our email.
  await poll(mime({
    id: "<answer-1@other.example.test>",
    from: "Jane Personal <jane.personal@other.example.test>",
    subject: "Re: Application for Software Developer",
    text: "Tuesday works.",
    inReplyTo: ourId,
    references: `<app-1@candidate.example.test> ${ourId}`,
    date: new Date(Date.now() + 60_000).toUTCString(), // after our reply, which uses the real clock
  }));
  const answer = received().find((row) => row.providerMessageId === "<answer-1@other.example.test>");
  assert.ok(answer, "the answer was stored");
  assert.equal(answer.threadId, original.threadId);
  assert.equal(answer.candidateId, original.candidateId, "candidate inferred from the conversation");
  assert.equal(answer.inReplyTo, ourId);
  assert.equal(answer.processingNote, "Reply in an existing conversation");

  const conversation = (await call("GET", `/mail/received/${answer.id}`)).json.data.thread;
  assert.deepEqual(conversation.map((item) => item.kind), ["received", "sent", "received"]);

  // Replying to the answer threads against it.
  await call("POST", `/mail/received/${answer.id}/reply`, { body: "See you then." });
  const second = transport.sent[1];
  assert.equal(second.to, "jane.personal@other.example.test");
  assert.equal(second.subject, "Re: Application for Software Developer", "no doubled Re:");
  assert.equal(second.inReplyTo, "<answer-1@other.example.test>");
  assert.deepEqual(second.references, ["<app-1@candidate.example.test>", ourId, "<answer-1@other.example.test>"]);
});

test("a dry-run reply is stored as Simulated and never reaches SMTP", async () => {
  useSmtp();
  await poll(application());
  const [original] = received();
  const response = await call("POST", `/mail/received/${original.id}/reply`, { body: "Test only", dryRun: true });
  assert.equal(response.status, 200);
  assert.equal(response.json.data.status, "Simulated");
  assert.equal(response.json.data.delivered, false);
  assert.equal(transport.created.length, 0, "no SMTP transport was created");
  const [sent] = sentEmails();
  assert.equal(sent.status, "Simulated");
  assert.equal(sent.deliveryMode, "simulated");
  assert.equal(sent.providerMessageId, null);
  const listed = (await call("GET", "/mail?box=sent&filter=simulated")).json.data;
  assert.equal(listed.length, 1);
  assert.equal(listed[0].simulated, true);
  assert.equal((await call("GET", "/mail?box=sent&filter=delivered")).json.data.length, 0);
});

test("a provider failure is recorded as Failed with a safe reason and no secrets or content in logs", async () => {
  useSmtp();
  await poll(application());
  const [original] = received();
  transport.failWith = Object.assign(new Error(`535 auth failed for ${SMTP_PASSWORD}`), { code: "EAUTH" });
  const { result: response, output } = await captureOutput(() =>
    call("POST", `/mail/received/${original.id}/reply`, { body: `Reply text ${PRIVATE_BODY}` }));
  assert.equal(response.status, 502);
  assert.equal(response.json.message, "The mail server refused the login. Check the SMTP user and app password in Email Settings (SMTP 535)");
  assert.equal(response.text.includes(SMTP_PASSWORD), false);
  assert.equal(output.includes(SMTP_PASSWORD), false, "password logged");
  assert.equal(output.includes(PRIVATE_BODY), false, "message content logged");
  const [sent] = sentEmails();
  assert.equal(sent.status, "Failed");
  assert.equal(sent.error, "The mail server refused the login. Check the SMTP user and app password in Email Settings (SMTP 535)");
  assert.equal(sent.failureCategory, "auth");
  assert.equal(received()[0].lastRepliedAt, undefined, "a failed reply does not mark the email replied");
});

test("without SMTP settings a real reply is refused and nothing is recorded as sent", async () => {
  await poll(application());
  const [original] = received();
  const response = await call("POST", `/mail/received/${original.id}/reply`, { body: "Hello" });
  assert.equal(response.status, 503);
  assert.equal(sentEmails().length, 0);
  assert.equal(transport.created.length, 0);
});

test("replies need a message, an existing email, and are refused from Trash", async () => {
  useSmtp();
  await poll(application());
  const [original] = received();
  assert.equal((await call("POST", `/mail/received/${original.id}/reply`, { body: "   " })).status, 400);
  assert.equal((await call("POST", "/mail/received/nope/reply", { body: "Hi" })).status, 404);
  assert.equal((await call("POST", `/mail/other/${original.id}/reply`, { body: "Hi" })).status, 400);
  await call("POST", `/mail/received/${original.id}/trash`);
  assert.equal((await call("POST", `/mail/received/${original.id}/reply`, { body: "Hi" })).status, 400);
  assert.equal(transport.sent.length, 0);
});

test("sent emails can be trashed and restored; older bulk-send logs are not mail and stay out of Sent", async () => {
  useSmtp();
  database.put("recruitmentBulkSends", "old1", { channel: "Email", status: "Delivered", subject: "Interview invite", message: "Hello all", createdAt: "2026-11-01T00:00:00.000Z" });
  database.put("recruitmentBulkSendRecipients", "r1", { sendId: "old1", recipient: "a@example.test", status: "Delivered", createdAt: "2026-11-01T00:00:00.000Z" });
  database.put("recruitmentBulkSendRecipients", "r2", { sendId: "old1", recipient: "b@example.test", status: "Failed", error: "Email provider delivery failed", createdAt: "2026-11-01T00:00:00.000Z" });
  database.put("recruitmentBulkSends", "sms1", { channel: "SMS", status: "Delivered", subject: "", message: "x", createdAt: "2026-11-01T00:00:00.000Z" });

  // A compose-style send through the existing endpoint is also listed in Sent.
  const composed = await call("POST", "/messages/email", { to: "c@example.test", subject: "Hello", text: "Body", dryRun: false });
  assert.equal(composed.status, 200);
  assert.deepEqual(composed.json.data, { delivered: true }, "existing response shape preserved");

  // Sent Mail is individual outgoing mail only; the old bulk-send log is shown in Bulk Send
  // History. It can still be opened by its old link, read-only.
  const sentBox = (await call("GET", "/mail?box=sent")).json.data;
  assert.deepEqual(sentBox.map((row) => row.kind), ["sent"]);
  assert.equal(Object.keys(database.dump("recruitmentBulkSends")).length, 2, "no new bulk-send log for an individual email");
  assert.equal((await call("POST", "/mail/legacy-sent/old1/trash")).status, 400);
  const legacyOpened = await call("GET", "/mail/legacy-sent/old1");
  assert.equal(legacyOpened.json.data.message.body, "Hello all");
  assert.equal((await call("GET", "/mail/legacy-sent/sms1")).status, 404, "SMS logs are not mail");

  const own = sentBox.find((row) => row.kind === "sent");
  assert.equal(own.toEmail, "c@example.test");
  await call("POST", `/mail/sent/${own.id}/trash`);
  assert.equal((await call("GET", "/mail?box=sent")).json.data.filter((row) => row.kind === "sent").length, 0);
  assert.equal((await call("GET", "/mail?box=trash")).json.data[0].kind, "sent");
  await call("POST", `/mail/sent/${own.id}/restore`);
  assert.equal((await call("GET", "/mail?box=sent")).json.data.filter((row) => row.kind === "sent").length, 1);
});

test("an older inbox email without a stored thread gets one when it is replied to", async () => {
  useSmtp();
  database.put("recruitmentEmailReplies", "legacy1", {
    providerMessageId: "<legacy-1@example.test>", fromEmail: "old@example.test", fromName: "Old Sender",
    subject: "Job enquiry", body: "Is the role open?", receivedAt: "2026-11-01T00:00:00.000Z", isRead: false,
  });
  const response = await call("POST", "/mail/received/legacy1/reply", { body: "Yes, it is." });
  assert.equal(response.status, 200, response.text);
  const legacy = database.dump("recruitmentEmailReplies").legacy1;
  assert.match(legacy.threadId, /^t_/);
  assert.equal(sentEmails()[0].threadId, legacy.threadId);
  const thread = (await call("GET", "/mail/received/legacy1")).json.data.thread;
  assert.equal(thread.length, 2);
});

test("search, filters and sorting work on the server", async () => {
  database.put("recruitmentEmailReplies", "a", { fromEmail: "alpha@example.test", fromName: "Alpha", subject: "Designer role", body: "x", receivedAt: "2026-11-01T00:00:00.000Z", isRead: true });
  database.put("recruitmentEmailReplies", "b", { fromEmail: "beta@example.test", fromName: "Beta", subject: "Developer role", body: "y", receivedAt: "2026-11-05T00:00:00.000Z", isRead: false, processingStatus: "Needs Review" });
  database.put("recruitmentEmailReplies", "c", { fromEmail: "gamma@example.test", fromName: "Gamma", subject: "Question", body: "z", receivedAt: "2026-11-03T00:00:00.000Z", isRead: false, attachments: [{ fileName: "cv.pdf", attachmentId: "att1" }] });
  const ids = async (query) => (await call("GET", `/mail?${query}`)).json.data.map((row) => row.id);
  assert.deepEqual(await ids("box=inbox"), ["b", "c", "a"]);
  assert.deepEqual(await ids("box=inbox&sort=oldest"), ["a", "c", "b"]);
  assert.deepEqual(await ids("box=inbox&search=role"), ["b", "a"]);
  assert.deepEqual(await ids("box=inbox&search=gamma%40"), ["c"]);
  assert.deepEqual(await ids("box=inbox&filter=needs-review"), ["b"]);
  assert.deepEqual(await ids("box=inbox&filter=attachments"), ["c"]);
  assert.equal((await call("GET", "/mail?box=spam")).status, 400);
});

test("attachment links: PDFs preview inline, every other file is forced to download", async () => {
  database.put("recruitmentAttachments", "pdf1", { fileName: "cv.pdf", storagePath: "recruitment/x/cv.pdf", extension: ".pdf", contentType: "application/pdf" });
  database.put("recruitmentAttachments", "txt1", { fileName: "cv.txt", storagePath: "recruitment/x/cv.txt", extension: ".txt", contentType: "text/plain" });
  const pdf = await call("GET", "/attachments/pdf1/url?mode=preview");
  assert.equal(pdf.status, 200);
  assert.equal(pdf.json.data.disposition, "inline");
  assert.equal(signedUrlCalls[0].options.responseDisposition, 'inline; filename="cv.pdf"');
  assert.equal(signedUrlCalls[0].options.responseType, "application/pdf");
  assert.ok(signedUrlCalls[0].options.expires - Date.now() <= 15 * 60 * 1000);

  const txt = await call("GET", "/attachments/txt1/url?mode=preview");
  assert.equal(txt.json.data.disposition, "attachment");
  assert.equal(signedUrlCalls[1].options.responseType, "application/octet-stream");
  const download = await call("GET", "/attachments/pdf1/url?mode=download");
  assert.equal(download.json.data.disposition, "attachment");
  assert.equal((await call("GET", "/attachments/pdf1/url?mode=inline")).status, 400);

  const legacy = await call("GET", "/attachments/pdf1/url");
  assert.equal(legacy.status, 200);
  assert.equal(signedUrlCalls.at(-1).options.responseDisposition, undefined, "existing callers unchanged");
});

test("intake and reply logs never contain message content", async () => {
  useSmtp();
  const { output } = await poll(application());
  assert.equal(output.includes(PRIVATE_BODY), false);
  assert.equal(output.includes("jane@candidate.example.test"), false, "sender address logged");
  const [original] = received();
  const { output: replyOutput } = await captureOutput(() =>
    call("POST", `/mail/received/${original.id}/reply`, { body: PRIVATE_BODY }));
  assert.equal(replyOutput.includes(PRIVATE_BODY), false);
});
