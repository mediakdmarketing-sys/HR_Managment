// Department-wise CV acknowledgement: HR question sets, message generation, safeguards,
// candidate answers and voice recordings.
//
// SIMULATED ONLY: SMTP and IMAP are in-memory fakes (no email is sent, no mailbox contacted),
// Firestore and Storage are in-memory, and auth is a stub. All people are fictional.
import assert from "node:assert/strict";
import { format } from "node:util";
import { after, before, beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) {
  if (/^(SMTP_|IMAP_|RECRUITMENT_|MAIL_FROM|GROQ_|GEMINI_|CV_REVIEW_|OPENROUTER_|GHL_)/.test(name)) delete process.env[name];
}
const MAILBOX = "recruiting@example.test";
const useSmtp = () => Object.assign(process.env, {
  SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_USER: MAILBOX, SMTP_PASS: "Fake-Smtp-Pass-31",
});

const transport = { sent: [], failWith: null };
const fakeNodemailer = {
  createTransport() {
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
  close() {}
}
const storage = { files: new Map(), failSave: false };
const bucket = {
  file: (path) => ({
    save: async (bytes) => { if (storage.failSave) throw new Error("storage unavailable"); storage.files.set(path, bytes); },
    delete: async () => { storage.files.delete(path); },
    getSignedUrl: async () => [`https://storage.example.test/${encodeURIComponent(path)}?signed`],
  }),
};

let database;
let emailService;
let httpServer;
let baseUrl;
let signedIn = true;

const job = (title, department) => ({ title, normalizedTitle: title.toLowerCase(), department, status: "Open", createdAt: "2026-01-01T00:00:00.000Z" });
const person = (name, email) => ({ name, email, createdAt: "2026-01-01T00:00:00.000Z" });
const applicationFor = (candidateId, jobId) => ({ candidateId, jobId, status: "New", appliedAt: "2026-11-20T00:00:00.000Z" });
const seed = () => ({
  recruitmentJobs: {
    web: job("Software Developer", "Web Development"),
    csr: job("Customer Service Representative", "CSR"),
    csrLead: job("CSR Team Lead", "CSR"),
    seo: job("SEO Specialist", "SEO"),
    none: job("General Assistant", ""),
  },
  recruitmentCandidates: {
    c1: person("Test Candidate One", "one@example.test"),
    c2: person("Test Candidate Two", "two@example.test"),
    bad: person("No Address", "not-an-email"),
  },
  recruitmentApplications: {
    aWeb: applicationFor("c1", "web"),
    aCsr: applicationFor("c2", "csr"),
    aLead: applicationFor("c2", "csrLead"),
    aSeo: applicationFor("c1", "seo"),
    aNone: applicationFor("c1", "none"),
    aBad: applicationFor("bad", "csr"),
  },
});

before(async () => {
  mock.module("nodemailer", { defaultExport: fakeNodemailer });
  mock.module("imapflow", { namedExports: { ImapFlow: FakeImapFlow } });
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed());
  const proxy = new Proxy({}, { get: (_, key) => database[key] });
  const recruitmentFirestore = createRecruitmentFirestoreService({ database: proxy, bucket });
  const auth = (req, res, next) => {
    if (!signedIn) return res.status(401).json({ success: false, message: "Sign in required" });
    req.user = { uid: "hr-uid", id: "hr-1", name: "Helen HR", role: "HR", status: "Active" };
    return next();
  };
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, {
    defaultExport: auth, namedExports: { verifyToken: auth },
  });
  // These cases send many emails in one minute; the limits themselves are tested in
  // recruitmentRateLimit.test.js and securityRemediation.test.js.
  const open = (_q, _s, next) => next();
  mock.module(new URL("../middleware/rateLimitMiddleware.js", import.meta.url).href, { namedExports: { createRateLimit: () => open, emailRateLimit: open, smsRateLimit: open, aiScreeningRateLimit: open, connectionTestRateLimit: open, syncRateLimit: open } });
  // Sending writes an audit entry through the real database client. With no network that client
  // waits on retries and keeps this test process alive; the audit is not what is tested here.
  mock.module(new URL("../services/auditService.js", import.meta.url).href, {
    namedExports: { auditSafe: (value) => JSON.parse(JSON.stringify(value)), writeAuditEntry: async () => true, logAudit: async () => true },
  });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, {
    namedExports: { recruitmentFirestore },
  });
  emailService = await import("../services/recruitmentEmailService.js");
  const { default: router } = await import("../routes/recruitment.route.js");
  const express = (await import("express")).default;
  const app = express();
  app.use(express.json({ limit: "8mb" }));
  app.use("/api/recruitment", router);
  await new Promise((resolve) => { httpServer = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(() => new Promise((resolve) => httpServer.close(resolve)));

beforeEach(async () => {
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed());
  for (const name of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"]) delete process.env[name];
  Object.assign(transport, { sent: [], failWith: null });
  Object.assign(storage, { failSave: false });
  storage.files.clear();
  signedIn = true;
  useSmtp();
});

const call = async (method, path, body) => {
  const response = await fetch(`${baseUrl}/api/recruitment${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const content = await response.text();
  return { status: response.status, json: content ? JSON.parse(content) : null };
};
const rows = (collection) => Object.entries(database.dump(collection)).map(([id, data]) => ({ id, ...data }));
const quiet = async (work) => {
  const originals = {};
  for (const method of ["log", "info", "warn", "error"]) { originals[method] = console[method]; console[method] = (...args) => { format(...args); }; }
  try { return await work(); } finally { Object.assign(console, originals); }
};
const send = (applicationId, body = {}) => quiet(() => call("POST", `/applications/${applicationId}/acknowledgement`, body));

const q = (id, textValue, extra = {}) => ({ id, label: "", text: textValue, kind: "text", required: true, enabled: true, ...extra });
const COMMON = {
  enabled: true,
  intro: "Hi {{candidate_name}},\n\nThank you for applying for the {{job_title}} position at {{company_name}}.",
  closing: "Kindly reply with your answers.",
  signature: "HR Department\n{{company_name}}",
  questions: [
    q("hours", "Are you comfortable with the working hours?", { label: "Working Hours", placement: "start" }),
    q("start", "When would you be available to start?", { label: "Availability", placement: "end" }),
  ],
};
const CSR = {
  department: "CSR", ready: true,
  questions: [
    q("intl", "Have you handled international customers?", { label: "International Experience" }),
    q("voice", "Please send a 1-2 minute voice recording introducing yourself.", { kind: "voice" }),
    q("hidden", "This disabled question must not be sent.", { enabled: false }),
  ],
};
const WEB = {
  department: "Web Development", ready: true,
  questions: [
    q("stack", "Which programming languages have you used?", { label: "Technologies" }),
    q("repo", "Share your GitHub profile or portfolio.", { kind: "url", required: false }),
  ],
};
const configure = async () => {
  assert.equal((await call("PUT", "/ack-questions/common", COMMON)).status, 200);
  assert.equal((await call("PUT", "/ack-questions/sets", CSR)).status, 200);
  assert.equal((await call("PUT", "/ack-questions/sets", WEB)).status, 200);
};
const application = (id) => database.dump("recruitmentApplications")[id];
const mail = () => transport.sent.at(-1).text;
const wav = (extra = 0) => Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE"), Buffer.alloc(16 + extra)]);
const record = (questionId, bytes = wav(), extra = {}) => ({ questionId, fileName: "answer.wav", contentType: "audio/wav", data: bytes.toString("base64"), ...extra });

// ---------------- configuration ----------------

test("question sets are validated, reloaded as saved, and cannot be duplicated by spelling", async () => {
  await configure();
  const again = await call("PUT", "/ack-questions/sets", { ...CSR, department: "  csr ", questions: [q("intl", "Edited question?")] });
  assert.equal(again.status, 200);
  assert.equal(again.json.data.department, "CSR");
  const listed = (await call("GET", "/ack-questions")).json.data;
  assert.deepEqual(listed.sets.filter((set) => set.department === "CSR").map((set) => set.questions.map((question) => question.text)), [["Edited question?"]]);
  assert.equal(listed.common.enabled, true);
  assert.deepEqual(listed.common.questions.map((question) => question.id), ["hours", "start"]);
  const byName = Object.fromEntries(listed.departments.map((row) => [row.department, row]));
  assert.equal(byName.CSR.ready, true);
  assert.equal(byName.SEO.configured, false, "SEO has no questions yet");

  for (const [payload, message] of [
    [{ ...CSR, questions: [q("a", "")] }, /text is required/],
    [{ ...CSR, questions: [q("a", "Salary is {{salary}}")] }, /Unknown placeholder/],
    [{ ...CSR, questions: [q("a", "x", { kind: "video" })] }, /type must be/],
    [{ ...CSR, questions: Array.from({ length: 31 }, (_, index) => q(`q${index}`, "x")) }, /up to 30/],
    [{ ...CSR, department: "" }, /Department is required/],
  ]) {
    const refused = await call("PUT", "/ack-questions/sets", payload);
    assert.equal(refused.status, 400);
    assert.match(refused.json.message, message);
  }
  assert.equal((await call("PUT", "/ack-questions/common", { ...COMMON, intro: "" })).status, 400);
});

test("a set can be deleted, and the generic data API cannot write question sets", async () => {
  await configure();
  assert.equal((await call("DELETE", "/ack-questions/sets?department=csr")).status, 200);
  assert.equal((await call("DELETE", "/ack-questions/sets?department=csr")).status, 404);
  const doc = rows("recruitmentSettings").find((row) => row.id.startsWith("ack_questions_dept_"));
  const overwrite = await quiet(() => call("PATCH", `/data/recruitmentSettings/${doc.id}`, { value: { ready: true, questions: [] } }));
  assert.equal(overwrite.status, 403);
  assert.equal(rows("recruitmentSettings").find((row) => row.id === doc.id).value.questions.length, 2);
});

test("every acknowledgement endpoint requires the signed-in HR user", async () => {
  await configure();
  signedIn = false;
  for (const [method, path, body] of [
    ["GET", "/ack-questions"], ["PUT", "/ack-questions/common", COMMON], ["PUT", "/ack-questions/sets", CSR], ["DELETE", "/ack-questions/sets?department=CSR"],
    ["POST", "/ack-questions/preview", { department: "CSR" }], ["GET", "/applications/aCsr/ack-response"], ["PUT", "/applications/aCsr/ack-response", {}],
    ["POST", "/applications/aCsr/ack-response/recordings", record("voice")], ["GET", "/applications/aCsr/ack-response/recordings/voice/link"],
    ["DELETE", "/applications/aCsr/ack-response/recordings/voice"],
  ]) assert.equal((await call(method, path, body)).status, 401, `${method} ${path}`);
});

test("preview shows the message for the chosen department without saving or sending", async () => {
  await configure();
  const preview = await call("POST", "/ack-questions/preview", { department: "CSR", position: "Customer Service Representative" });
  assert.equal(preview.status, 200);
  assert.match(preview.json.data.body, /1\. Working Hours:.*\n\n2\. International Experience:/);
  assert.match(preview.json.data.body, /\[Sample\] Jane Applicant/);
  assert.doesNotMatch(preview.json.data.body, /programming languages|disabled question/);
  const draft = await call("POST", "/ack-questions/preview", { department: "SEO", departmentSet: { ready: false, questions: [q("s", "Which SEO tools do you use?")] } });
  assert.match(draft.json.data.body, /Which SEO tools do you use\?/);
  assert.equal(draft.json.data.departmentReady, false);
  assert.equal((await call("GET", "/ack-questions")).json.data.sets.length, 2, "preview saved nothing");
  assert.equal(transport.sent.length, 0);
});

// ---------------- generation and sending ----------------

test("with department questions off, the existing acknowledgement template is used unchanged", async () => {
  await call("PUT", "/ack-questions/sets", CSR);
  assert.equal((await send("aCsr")).json.data.status, "Sent");
  assert.match(mail(), /We have successfully received your application/);
  assert.doesNotMatch(mail(), /international customers/);
  assert.equal(rows("recruitmentAckResponses").length, 0);
});

test("each department gets its own questions, in order, and no other department's", async () => {
  await configure();
  const csr = await send("aCsr");
  assert.equal(csr.json.data.status, "Sent", JSON.stringify(csr.json));
  const csrMail = mail();
  assert.match(csrMail, /^Hi Test Candidate Two,/);
  assert.match(csrMail, /Customer Service Representative position at /);
  assert.match(csrMail, /1\. Working Hours:[\s\S]*2\. International Experience:[\s\S]*3\. Please send a 1-2 minute voice recording[\s\S]*4\. Availability:/);
  assert.doesNotMatch(csrMail, /programming languages|GitHub|disabled question|\{\{/);
  assert.equal(application("aCsr").acknowledgement.department, "CSR");
  assert.equal(application("aCsr").acknowledgement.questionCount, 4);

  await send("aWeb");
  const webMail = mail();
  assert.match(webMail, /Software Developer position/);
  assert.match(webMail, /Technologies: Which programming languages[\s\S]*GitHub profile or portfolio\. \(optional\)/);
  assert.doesNotMatch(webMail, /international customers|voice recording/);

  const asked = database.dump("recruitmentAckResponses").aCsr;
  assert.equal(asked.status, "Pending");
  assert.deepEqual(asked.questions.map((question) => question.id), ["hours", "intl", "voice", "start"]);
});

test("a position set adds questions for that position only", async () => {
  await configure();
  await call("PUT", "/ack-questions/sets", { department: "CSR", position: "CSR Team Lead", ready: true, questions: [q("lead", "How large a team have you led?")] });
  await send("aLead");
  assert.match(mail(), /How large a team have you led\?/);
  await send("aCsr");
  assert.doesNotMatch(mail(), /How large a team/);
});

test("changed questions are used by the next acknowledgement", async () => {
  await configure();
  await call("PUT", "/ack-questions/sets", { ...CSR, questions: [q("new", "A brand new CSR question?")] });
  await send("aCsr");
  assert.match(mail(), /A brand new CSR question\?/);
  assert.doesNotMatch(mail(), /international customers/);
});

test("a department without finished questions sends nothing and tells HR once", async () => {
  await configure();
  const missing = await send("aSeo");
  assert.equal(missing.json.data.status, "Needs configuration");
  assert.match(missing.json.data.reason, /SEO department/);
  await send("aSeo");
  assert.equal(transport.sent.length, 0);
  const notes = rows("recruitmentNotifications").filter((row) => row.type === "acknowledgement_needs_configuration");
  assert.equal(notes.length, 1, "HR is notified once, not on every retry");
  assert.match(notes[0].message, /Test Candidate One/);

  // Saved but not marked ready counts as unfinished.
  await call("PUT", "/ack-questions/sets", { department: "SEO", ready: false, questions: [q("s", "Which SEO tools do you use?")] });
  assert.equal((await send("aSeo")).json.data.status, "Needs configuration");
  assert.equal(transport.sent.length, 0);

  // Once finished, HR's retry sends it.
  await call("PUT", "/ack-questions/sets", { department: "SEO", ready: true, questions: [q("s", "Which SEO tools do you use?")] });
  assert.equal((await send("aSeo")).json.data.status, "Sent");
  assert.match(mail(), /SEO tools/);
});

test("a job with no department, or no job, needs configuration", async () => {
  await configure();
  assert.equal((await send("aNone")).json.data.status, "Needs configuration");
  database.put("recruitmentApplications", "aGone", applicationFor("c1", "deleted-job"));
  const gone = await send("aGone");
  assert.equal(gone.json.data.status, "Needs configuration");
  assert.match(gone.json.data.reason, /not linked to a job/);
  assert.equal(transport.sent.length, 0);
});

test("duplicates, invalid addresses, failures and test mode are handled safely", async () => {
  await configure();
  const results = await quiet(() => Promise.all([1, 2, 3, 4].map(() => call("POST", "/applications/aCsr/acknowledgement", {}))));
  assert.equal(results.filter((result) => result.json.data.status === "Sent").length, 1);
  assert.equal(transport.sent.length, 1);
  assert.equal((await send("aCsr")).json.data.status, "Skipped");

  const invalid = await send("aBad");
  assert.equal(invalid.json.data.status, "Not sent");
  assert.match(invalid.json.data.reason, /Missing or invalid candidate email/);

  transport.failWith = Object.assign(new Error("connection refused"), { code: "ECONNECTION" });
  assert.equal((await send("aWeb")).status, 502);
  assert.equal(application("aWeb").acknowledgement.status, "Failed");
  assert.equal(database.dump("recruitmentAckResponses").aWeb, undefined, "nothing was asked");
  transport.failWith = null;
  assert.equal((await send("aWeb")).json.data.status, "Sent");

  const before = transport.sent.length;
  const dry = await send("aLead", { dryRun: true });
  assert.equal(dry.json.data.status, "Simulated");
  assert.equal(transport.sent.length, before, "test mode sends nothing");
  assert.equal(database.dump("recruitmentAckResponses").aLead.simulated, true);
});

test("an application received by email is acknowledged automatically with its department's questions", async () => {
  Object.assign(process.env, { RECRUITMENT_EMAIL_HOST: "imap.example.test", RECRUITMENT_EMAIL_USER: MAILBOX, RECRUITMENT_EMAIL_PASSWORD: "Fake-Imap-Pass-42" });
  await configure();
  await call("PUT", "/templates/application_acknowledgement", { enabled: true, subject: "We received your application for {{job_title}}", body: "unused when department questions are on {{candidate_name}}" });
  const arrive = async (id, address, subject) => {
    imapState.messages = [Buffer.from([
      `Message-ID: <${id}@candidate.example.test>`, `From: New Person <${address}>`, `To: ${MAILBOX}`,
      `Subject: ${subject}`, "Date: Mon, 23 Nov 2026 09:00:00 +0000", "Content-Type: text/plain; charset=utf-8", "", "Please consider me.",
    ].join("\r\n"))];
    await quiet(() => emailService.pollRecruitmentEmails());
  };
  // The sender's name is not confirmed yet, so an introduction that greets by name is held back.
  await arrive("auto1", "first.person@example.test", "Application for Customer Service Representative");
  assert.equal(transport.sent.length, 0);
  assert.ok(rows("recruitmentApplications").some((row) => /name is not known yet/.test(row.acknowledgement?.reason || "") && row.acknowledgement?.missing?.includes("candidate_name")), "QA R4-4: plain-language reason with the held-name marker");

  // The default introduction does not use the name, so it is sent automatically.
  await call("PUT", "/ack-questions/common", { ...COMMON, intro: "Hi,\n\nThank you for applying for the {{job_title}} position at {{company_name}}." });
  await arrive("auto2", "second.person@example.test", "Application for Customer Service Representative");
  assert.equal(transport.sent.length, 1);
  assert.match(mail(), /international customers/);
  assert.doesNotMatch(mail(), /programming languages|unused when/);
  assert.equal(transport.sent[0].subject, "We received your application for Customer Service Representative");
  for (const name of ["RECRUITMENT_EMAIL_HOST", "RECRUITMENT_EMAIL_USER", "RECRUITMENT_EMAIL_PASSWORD"]) delete process.env[name];
});

// ---------------- answers and recordings ----------------

test("answers are recorded per question, with status, and candidate records are not changed", async () => {
  await configure();
  await send("aWeb");
  const candidate = database.dump("recruitmentCandidates").c1;
  const partial = await call("PUT", "/applications/aWeb/ack-response", { answers: { hours: { text: "Yes" } } });
  assert.equal(partial.json.data.status, "Partially answered");
  const bad = await call("PUT", "/applications/aWeb/ack-response", { answers: { repo: { url: "javascript:alert(1)" } } });
  assert.equal(bad.status, 400);
  const done = await call("PUT", "/applications/aWeb/ack-response", {
    answers: { stack: { text: "JavaScript" }, start: { text: "1 December" }, repo: { url: "https://github.example.test/test-one" } },
    receivedAt: "2026-11-22T08:00:00.000Z",
  });
  assert.equal(done.json.data.status, "Completed");
  assert.equal(done.json.data.respondedAt, "2026-11-22T08:00:00.000Z");
  assert.equal(done.json.data.answers.hours.text, "Yes", "earlier answers are kept");
  const cleared = await call("PUT", "/applications/aWeb/ack-response", { answers: { hours: { text: "" } } });
  assert.equal(cleared.json.data.status, "Partially answered");
  assert.equal((await call("GET", "/applications/aWeb/ack-response")).json.data.response.answers.hours, undefined, "a cleared answer stays cleared");
  await call("PUT", "/applications/aWeb/ack-response", { answers: { hours: { text: "Yes" } } });
  const read = (await call("GET", "/applications/aWeb/ack-response")).json.data;
  assert.equal(read.response.jobId, "web");
  assert.equal(read.response.candidateId, "c1");
  assert.equal((await call("PUT", "/applications/aWeb/ack-response", { answers: { nope: { text: "x" } } })).status, 400);
  assert.equal((await call("PUT", "/applications/aSeo/ack-response", { answers: {} })).status, 404);
  assert.deepEqual(database.dump("recruitmentCandidates").c1, candidate);
});

test("voice recordings are checked, stored privately, replaced safely and removed", async () => {
  await configure();
  await send("aCsr");
  const path = "/applications/aCsr/ack-response/recordings";
  for (const [payload, message] of [
    [record("voice", wav(), { fileName: "tool.exe", contentType: "application/octet-stream" }), /Voice recordings must be/],
    [record("voice", wav(), { contentType: "text/html" }), /does not match/],
    [record("voice", Buffer.from("<html>not audio at all</html>")), /not a valid audio/],
    [record("voice", wav(5 * 1024 * 1024)), /larger than 5 MB/],
    [record("intl"), /does not take a voice recording/],
    [record("voice", wav(), { data: "" }), /Choose a voice recording/],
  ]) {
    const refused = await quiet(() => call("POST", path, payload));
    assert.equal(refused.status, 400, JSON.stringify(refused.json));
    assert.match(refused.json.message, message);
  }
  assert.equal(storage.files.size, 0);

  const first = await call("POST", path, record("voice"));
  assert.equal(first.status, 201);
  assert.equal(storage.files.size, 1);
  const [firstPath] = storage.files.keys();
  assert.match(firstPath, /^recruitment\/ack-responses\/aCsr\/[0-9a-f-]+\.wav$/);

  storage.failSave = true;
  assert.equal((await quiet(() => call("POST", path, record("voice")))).status, 500);
  storage.failSave = false;
  assert.deepEqual([...storage.files.keys()], [firstPath], "the earlier recording survives a failed replacement");

  await call("POST", path, record("voice"));
  assert.equal(storage.files.size, 1);
  assert.equal(storage.files.has(firstPath), false, "the replaced file is removed");

  const link = await call("GET", `${path}/voice/link`);
  assert.match(link.json.data.url, /signed/);
  assert.equal((await call("DELETE", `${path}/voice`)).status, 200);
  assert.equal(storage.files.size, 0);
  assert.equal((await call("GET", `${path}/voice/link`)).status, 404);
});

test("deleting an application removes its answers and recordings only", async () => {
  await configure();
  await send("aCsr");
  await send("aWeb");
  await call("POST", "/applications/aCsr/ack-response/recordings", record("voice"));
  assert.equal((await call("DELETE", "/data/recruitmentApplications/aCsr")).status, 200);
  assert.deepEqual(Object.keys(database.dump("recruitmentAckResponses")), ["aWeb"]);
  assert.equal(storage.files.size, 0);
});
