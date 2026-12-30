// Recruitment workflow end to end: application intake (with and without a CV), duplicate
// prevention, CV storage and preview, acknowledgement emails, interview scheduling and
// invitations, linking Needs Review emails to jobs, and AI candidate analysis.
//
// SIMULATED ONLY: nodemailer, ImapFlow and the AI provider (Groq) are in-memory fakes, so no
// mailbox or AI service is contacted and no email is sent. "Sent" here means the fake SMTP
// transport accepted the message. Firestore and Storage are in-memory; auth is a stub.
import assert from "node:assert/strict";
import { format } from "node:util";
import { after, before, beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) {
  if (/^(SMTP_|IMAP_|RECRUITMENT_EMAIL_|RECRUITMENT_CREDENTIALS_KEY|RECRUITMENT_TIMEZONE|MAIL_FROM|GROQ_|GEMINI_|CV_REVIEW_|OPENROUTER_|GHL_)/.test(name)) delete process.env[name];
}
// No pause before the single retry of a temporary AI provider failure.
process.env.GROQ_RETRY_DELAY_MS = "0";
const MAILBOX = "recruiting@example.test";
Object.assign(process.env, {
  RECRUITMENT_EMAIL_HOST: "imap.example.test",
  RECRUITMENT_EMAIL_USER: MAILBOX,
  RECRUITMENT_EMAIL_PASSWORD: "Fake-Imap-Pass-42",
});
const useSmtp = () => Object.assign(process.env, {
  SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_USER: MAILBOX, SMTP_PASS: "Fake-Smtp-Pass-31",
});
const FAKE_AI_KEY = "gsk_fake_test_key_not_real_0000";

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
const storage = { files: new Map(), signed: [] };
const bucket = {
  file: (path) => ({
    save: async (bytes) => { storage.files.set(path, bytes); },
    getSignedUrl: async (options) => { storage.signed.push({ path, options }); return [`https://storage.example.test/${encodeURIComponent(path)}`]; },
  }),
};
// Fake AI provider: intercepts only the Groq endpoint; the test's own HTTP calls pass through.
const ai = { requests: [], reply: null };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url).startsWith("https://api.groq.com/")) {
    ai.requests.push({ url: String(url), headers: options.headers, body: JSON.parse(options.body) });
    const { status = 200, content, raw } = typeof ai.reply === "function" ? ai.reply() : ai.reply;
    return new Response(raw ?? JSON.stringify({ choices: [{ message: { content } }] }), { status, headers: { "Content-Type": "application/json" } });
  }
  return realFetch(url, options);
};

const mime = ({ id, from, subject, text = "Hello", attachments = [], date = "Mon, 23 Nov 2026 09:00:00 +0000" }) => {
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
    `Message-ID: <${id}@candidate.example.test>`, `From: ${from}`, `To: ${MAILBOX}`, `Subject: ${subject}`, `Date: ${date}`,
    "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${boundary}"`, "",
    ...parts.map((part) => `--${boundary}\r\n${part}`), `--${boundary}--`, "",
  ].join("\r\n"));
};
const CV = { filename: "cv.txt", contentType: "text/plain", content: "Jane Applicant\nSkills: React, Node.js\n5 years experience." };

let database;
let emailService;
let baseUrl;
let httpServer;

const seed = () => ({
  recruitmentJobs: {
    job1: { title: "Software Developer", normalizedTitle: "software developer", status: "Open", createdAt: "2026-01-01T00:00:00.000Z" },
    job2: { title: "Graphic Designer", normalizedTitle: "graphic designer", status: "Open", createdAt: "2026-01-01T00:00:00.000Z" },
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
  const response = await realFetch(`${baseUrl}/api/recruitment${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
};
const rows = (collection) => Object.entries(database.dump(collection)).map(([id, data]) => ({ id, ...data }));
const enableAcknowledgements = () => call("PUT", "/templates/application_acknowledgement", {
  enabled: true,
  subject: "We received your application for {{jobTitle}}",
  body: "Dear {{candidateName}},\nThank you for applying for {{jobTitle}} at {{companyName}}.",
});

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

after(() => {
  globalThis.fetch = realFetch;
  return new Promise((resolve) => httpServer.close(resolve));
});

beforeEach(async () => {
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed());
  for (const name of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "GROQ_API_KEY", "GROQ_MODEL", "RECRUITMENT_TIMEZONE"]) delete process.env[name];
  Object.assign(transport, { created: [], sent: [], failWith: null });
  storage.files.clear();
  storage.signed.length = 0;
  ai.requests.length = 0;
  ai.reply = null;
});

// ---------------- intake ----------------

test("an application without a CV is linked to the job it names and shows under that job", async () => {
  await poll(mime({ id: "a1", from: "Sam Seeker <sam@example.test>", subject: "Applying for the Graphic Designer role", text: "Please consider me. I will send my portfolio later." }));
  const [candidate] = rows("recruitmentCandidates");
  assert.equal(candidate.email, "sam@example.test");
  const [application] = rows("recruitmentApplications");
  assert.equal(application.jobId, "job2");
  assert.equal(application.candidateId, candidate.id);
  const [email] = rows("recruitmentEmailReplies");
  assert.equal(email.processingStatus, "Processed");
  assert.equal(email.applicationId, application.id);
  assert.equal(email.processingNote, "Application received without a CV");
  const forJob = await call("GET", "/data/recruitmentApplications?jobId=job2");
  assert.deepEqual(forJob.json.data.map((row) => row.id), [application.id]);
  assert.equal(rows("recruitmentNotifications").filter((row) => row.type === "new_application").length, 1);
});

test("duplicates: one candidate per address and one application per job, whatever the casing", async () => {
  await poll(
    mime({ id: "d1", from: "Jane <Jane.Doe@Example.test>", subject: "Application for Software Developer", attachments: [CV] }),
    mime({ id: "d2", from: "Jane <jane.doe@example.test>", subject: "Re: Application for Software Developer", text: "Following up on my application." }),
    mime({ id: "d3", from: "Jane <JANE.DOE@EXAMPLE.TEST>", subject: "Application for Graphic Designer" }),
  );
  assert.equal(rows("recruitmentCandidates").length, 1);
  assert.deepEqual(rows("recruitmentApplications").map((row) => row.jobId).sort(), ["job1", "job2"]);
  const followUp = rows("recruitmentEmailReplies").find((row) => row.providerMessageId === "<d2@candidate.example.test>");
  assert.equal(followUp.processingNote, "Message about an existing application");
});

test("the same CV sent twice is stored once and linked to the candidate's profile", async () => {
  await poll(mime({ id: "c1", from: "Jane <jane@example.test>", subject: "Application for Software Developer", attachments: [CV] }));
  await poll(mime({ id: "c2", from: "Jane <jane@example.test>", subject: "My CV again", attachments: [CV] }));
  assert.equal(storage.files.size, 1, "identical file stored twice");
  assert.equal(rows("recruitmentAttachments").length, 1);
  const [candidate] = rows("recruitmentCandidates");
  const [attachment] = rows("recruitmentAttachments");
  assert.equal(candidate.resumeAttachmentId, attachment.id, "profile points at the CV");
  const emails = rows("recruitmentEmailReplies");
  assert.ok(emails.every((email) => email.attachments[0].attachmentId === attachment.id));
  assert.equal(rows("recruitmentAiResults").length, 1, "no second AI analysis for the same file");

  const resumes = await call("GET", `/candidates/${candidate.id}/resumes`);
  assert.equal(resumes.status, 200);
  assert.equal(resumes.json.data.length, 1);
  assert.equal(resumes.json.data[0].jobTitle, "Software Developer");
  assert.equal(resumes.json.data[0].fileName, "cv.txt");
});

test("CV preview: text-based files are shown as text, PDFs get a short-lived inline link", async () => {
  await poll(mime({ id: "p1", from: "Jane <jane@example.test>", subject: "Application for Software Developer", attachments: [CV] }));
  const [attachment] = rows("recruitmentAttachments");
  const text = await call("GET", `/attachments/${attachment.id}/preview`);
  assert.equal(text.json.data.kind, "text");
  assert.match(text.json.data.text, /Skills: React/);
  assert.equal(storage.signed.length, 0, "no file link needed for a text preview");

  database.put("recruitmentAttachments", "pdf1", { fileName: "cv.pdf", extension: ".pdf", storagePath: "recruitment/x/cv.pdf", candidateId: null });
  const pdf = await call("GET", "/attachments/pdf1/preview");
  assert.equal(pdf.json.data.kind, "pdf");
  assert.equal(storage.signed[0].options.responseDisposition, 'inline; filename="cv.pdf"');
  assert.equal((await call("GET", "/attachments/missing/preview")).status, 404);
});

// ---------------- acknowledgement ----------------

test("acknowledgements are off by default: nothing is sent and the reason is recorded", async () => {
  useSmtp();
  await poll(mime({ id: "k1", from: "Jane <jane@example.test>", subject: "Application for Software Developer" }));
  assert.equal(transport.sent.length, 0);
  const [application] = rows("recruitmentApplications");
  assert.equal(application.acknowledgement.status, "Not sent");
  assert.equal(application.acknowledgement.reason, "Automatic acknowledgements are turned off");
});

test("when on, a new application gets exactly one acknowledgement, threaded with the application email", async () => {
  useSmtp();
  assert.equal((await enableAcknowledgements()).status, 200);
  await poll(mime({ id: "k2", from: "Jane Applicant <jane@example.test>", subject: "Application for Software Developer", attachments: [CV] }));
  assert.equal(transport.sent.length, 1);
  const [message] = transport.sent;
  assert.equal(message.to, "jane@example.test");
  assert.equal(message.subject, "We received your application for Software Developer");
  assert.match(message.text, /^Dear Jane Applicant,/);
  assert.match(message.text, /Software Developer at KD Associates INC \(Buffalo\)/);
  assert.equal(message.inReplyTo, "<k2@candidate.example.test>");

  const [application] = rows("recruitmentApplications");
  assert.equal(application.acknowledgement.status, "Sent");
  const [sent] = rows("recruitmentSentEmails");
  assert.equal(application.acknowledgement.sentEmailId, sent.id);
  assert.equal(sent.threadId, rows("recruitmentEmailReplies")[0].threadId, "acknowledgement is in the application's conversation");
  assert.equal(sent.sentByName, "HRMS (automatic)");

  // A follow-up email, a manual request and three parallel requests never send it again.
  await poll(mime({ id: "k3", from: "Jane Applicant <jane@example.test>", subject: "Re: Application for Software Developer", text: "Any news?" }));
  const manual = await call("POST", `/applications/${application.id}/acknowledgement`, {});
  assert.equal(manual.json.data.status, "Skipped");
  await Promise.all([1, 2, 3].map(() => call("POST", `/applications/${application.id}/acknowledgement`, {})));
  assert.equal(transport.sent.length, 1, "acknowledgement sent more than once");
});

test("parallel acknowledgement requests for a new application send once", async () => {
  useSmtp();
  // Slow reads widen the check-then-send window the way real Firestore round trips do.
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed(), { latencyMs: 5 });
  database.put("recruitmentCandidates", "c1", { name: "Pat", email: "pat@example.test", createdAt: "2026-11-01T00:00:00.000Z" });
  database.put("recruitmentApplications", "app1", { candidateId: "c1", jobId: "job1", status: "To Be Reviewed", createdAt: "2026-11-01T00:00:00.000Z" });
  const results = await Promise.all([1, 2, 3, 4].map(() => call("POST", "/applications/app1/acknowledgement", {})));
  assert.equal(transport.sent.length, 1);
  assert.equal(results.filter((result) => result.json.data.status === "Sent").length, 1);
  assert.equal(database.dump("recruitmentApplications").app1.acknowledgement.status, "Sent");
});

test("a failed acknowledgement is recorded and can be retried; a dry run is labelled simulated", async () => {
  useSmtp();
  await enableAcknowledgements();
  transport.failWith = Object.assign(new Error("421 try later"), { code: "ECONNECTION" });
  await poll(mime({ id: "k4", from: "Jane <jane@example.test>", subject: "Application for Software Developer", text: "My name is Jane Perera." }));
  const [application] = rows("recruitmentApplications");
  assert.equal(application.acknowledgement.status, "Failed");
  assert.equal(rows("recruitmentSentEmails")[0].status, "Failed");
  transport.failWith = null;
  const retry = await call("POST", `/applications/${application.id}/acknowledgement`, {});
  assert.equal(retry.json.data.status, "Sent");
  assert.equal(transport.sent.length, 1);

  database.put("recruitmentCandidates", "c9", { name: "Dry", email: "dry@example.test", createdAt: "2026-11-01T00:00:00.000Z" });
  database.put("recruitmentApplications", "app9", { candidateId: "c9", jobId: "job2", status: "To Be Reviewed", createdAt: "2026-11-01T00:00:00.000Z" });
  const dry = await call("POST", "/applications/app9/acknowledgement", { dryRun: true });
  assert.equal(dry.json.data.status, "Simulated");
  assert.equal(transport.sent.length, 1, "a dry run reached SMTP");
});

test("without SMTP an acknowledgement is not attempted and says why", async () => {
  await enableAcknowledgements();
  await poll(mime({ id: "k5", from: "Jane <jane@example.test>", subject: "Application for Software Developer", text: "My name is Jane Perera." }));
  assert.equal(rows("recruitmentApplications")[0].acknowledgement.reason, "SMTP email delivery is not configured");
  assert.equal(transport.created.length, 0);
});

test("templates reject unknown placeholders and keep subjects on one line", async () => {
  const bad = await call("PUT", "/templates/application_acknowledgement", { enabled: true, subject: "Hi {{salary}}", body: "x" });
  assert.equal(bad.status, 400);
  assert.match(bad.json.message, /Unknown placeholder: \{\{salary\}\}/);
  const saved = await call("PUT", "/templates/interview_invitation", { enabled: true, subject: "Line one\r\nBcc: x@example.test", body: "Hello {{candidateName}}" });
  assert.equal(saved.json.data.subject, "Line one Bcc: x@example.test");
  assert.equal((await call("PUT", "/templates/unknown", { enabled: true, subject: "s", body: "b" })).status, 400);
  const list = await call("GET", "/templates");
  assert.deepEqual(list.json.data.map((template) => template.kind), ["application_acknowledgement", "interview_invitation", "candidate_shortlisted", "candidate_rejected", "assessment_invitation", "interview_reminder", "bulk_interview_invitation"]);
  assert.ok(list.json.data.every((template) => template.enabled === false || template.kind === "interview_invitation"), "automations start switched off");
});

// ---------------- interviews ----------------

const seedCandidates = () => {
  const put = (id, name, status, applicationStatus) => {
    database.put("recruitmentCandidates", id, { name, email: `${id}@example.test`, status, createdAt: "2026-11-01T00:00:00.000Z" });
    if (applicationStatus) {
      database.put("recruitmentApplications", `app-${id}`, { candidateId: id, jobId: "job1", status: applicationStatus, createdAt: "2026-11-01T00:00:00.000Z" });
    }
  };
  put("ann", "Ann Able", "New", "To Be Reviewed");
  put("ben", "Ben Bright", "Shortlisted", "Shortlisted");
  put("cal", "Cal Clear", "New", null);
  put("dan", "Dan Done", "Rejected", "Rejected");
  put("eve", "Eve Hired", "Hired", "Hired");
};

test("interview scheduling lists every eligible candidate with their jobs", async () => {
  seedCandidates();
  const response = await call("GET", "/interviews/eligible-candidates");
  assert.equal(response.status, 200);
  assert.deepEqual(response.json.data.map((row) => row.name), ["Ann Able", "Ben Bright", "Cal Clear"]);
  assert.equal(response.json.data[0].applications[0].jobTitle, "Software Developer");
  assert.deepEqual(response.json.data[2].applications, []);
});

test("scheduling several candidates sends each a correct invitation", async () => {
  useSmtp();
  seedCandidates();
  const response = await call("POST", "/interviews", {
    candidates: [
      { candidateId: "ann", applicationId: "app-ann" },
      { candidateId: "ben", applicationId: "app-ben" },
      { candidateId: "cal" },
    ],
   scheduledAt: "2026-12-08T05:00:00.000Z", // 10:30 in Asia/Colombo
    durationMinutes: 45,
    mode: "Online", platform: "Custom Call Link",
    location: "https://meet.example.test/abc",
    instructions: "Please bring your portfolio.",
    sendInvitation: true,
  });
  assert.equal(response.status, 200, response.text);
  assert.equal(response.json.data.length, 3);
  assert.ok(response.json.data.every((item) => item.created));
  assert.equal(rows("recruitmentInterviews").length, 3);
  // Cal has no application, so the job title is unknown: the invitation is refused, not sent
  // with a blank job title, and the reason says why in plain words.
  const calResult = response.json.data.find((item) => item.candidateId === "cal");
  assert.equal(calResult.invitation.status, "Not sent");
  assert.match(calResult.invitation.reason, /^No job application is linked to this interview/);
  assert.ok(response.json.data.filter((item) => item.candidateId !== "cal").every((item) => item.invitation.status === "Sent"));
  assert.equal(transport.sent.length, 2);

  const toAnn = transport.sent.find((message) => message.to === "ann@example.test");
  assert.equal(toAnn.subject, "Interview invitation: Software Developer at KD Associates INC (Buffalo)");
  for (const expected of ["Dear Ann Able,", "Software Developer", "Tuesday, 8 December 2026", "Asia/Colombo", "45 minutes", "Interview mode: Online", "Call link: https://meet.example.test/abc", "Please bring your portfolio."]) {
    assert.ok(toAnn.text.includes(expected), `invitation is missing "${expected}"`);
  }
  assert.match(toAnn.text, /Time: 10:30\s?am/i);
  const toBen = transport.sent.find((message) => message.to === "ben@example.test");
  assert.ok(toBen.text.includes("Dear Ben Bright,"), "each candidate gets their own name");
  assert.equal(transport.sent.some((message) => message.to === "cal@example.test"), false);

  assert.equal(database.dump("recruitmentApplications")["app-ann"].status, "To Be Reviewed", "scheduling never changes HR's status");
  const interview = rows("recruitmentInterviews").find((row) => row.candidateId === "ann");
  assert.equal(interview.invitation.status, "Sent");
  assert.equal(interview.mode, "Online");
  assert.equal(interview.jobId, "job1");

  // Same slot again: per-candidate duplicate errors, nothing re-sent.
  const again = await call("POST", "/interviews", { candidates: [{ candidateId: "ann", applicationId: "app-ann" }], scheduledAt: "2026-12-08T05:00:00.000Z", mode: "Online", platform: "Custom Call Link", sendInvitation: true });
  assert.equal(again.status, 400);
  assert.match(again.json.data[0].error, /already has an interview/);
  assert.equal(transport.sent.length, 2);

  // Re-sending needs an explicit resend.
  const once = await call("POST", `/interviews/${interview.id}/invitation`, {});
  assert.equal(once.json.data.status, "Skipped");
  const resend = await call("POST", `/interviews/${interview.id}/invitation`, { resend: true });
  assert.equal(resend.json.data.status, "Sent");
  assert.equal(transport.sent.length, 3);
});

test("interview details are validated; a dry-run invitation is simulated", async () => {
  seedCandidates();
  const badMode = await call("POST", "/interviews", { candidates: [{ candidateId: "ann" }], scheduledAt: "2026-12-01T05:00:00.000Z", mode: "Carrier pigeon" });
  assert.equal(badMode.status, 400);
  assert.match(badMode.json.data[0].error, /Interview mode must be one of/);
  assert.equal((await call("POST", "/interviews", { candidates: [{ candidateId: "ann" }], scheduledAt: "not a date" })).status, 400);
  assert.equal((await call("POST", "/interviews", { candidates: [] , scheduledAt: "2026-12-01T05:00:00.000Z" })).status, 400);
  assert.equal((await call("POST", "/interviews", { candidates: [{ candidateId: "ann" }], scheduledAt: "2026-12-01T05:00:00.000Z", sendInvitation: true })).status, 503, "real invitations need SMTP");

  const dry = await call("POST", "/interviews", { candidates: [{ candidateId: "ann", applicationId: "app-ann" }], scheduledAt: "2026-12-01T05:00:00.000Z", durationMinutes: 30, mode: "Phone", location: "+94 11 000 0000", sendInvitation: true, dryRun: true });
  assert.equal(dry.status, 200, dry.text);
  assert.equal(dry.json.data[0].invitation.status, "Simulated");
  assert.equal(transport.created.length, 0);
  const sent = rows("recruitmentSentEmails")[0];
  assert.equal(sent.deliveryMode, "simulated");
  assert.match(sent.body, /Phone number: \+94 11 000 0000/);
});

// ---------------- linking Needs Review email ----------------

test("HR can link a Needs Review email to a job, once", async () => {
  useSmtp();
  await enableAcknowledgements();
  await poll(mime({ id: "n1", from: "Kim Keen <kim@example.test>", subject: "Job enquiry", text: "Do you have any openings?\n\nRegards,\nKim Keenan" }));
  const [email] = rows("recruitmentEmailReplies");
  assert.equal(email.processingStatus, "Needs Review");
  assert.equal(rows("recruitmentCandidates").length, 0);

  const linked = await call("POST", `/mail/received/${email.id}/link`, { jobId: "job2" });
  assert.equal(linked.status, 200, linked.text);
  assert.equal(linked.json.data.applicationCreated, true);
  const [candidate] = rows("recruitmentCandidates");
  assert.equal(candidate.email, "kim@example.test");
  assert.equal(candidate.name, "Kim Keenan", "name comes from the email signature, not the sender display name");
  assert.equal(candidate.nameSource, "email_body");
  assert.equal(candidate.nameReview.required, true, "a signature-only name is confirmed by HR");
  const [application] = rows("recruitmentApplications");
  assert.equal(application.jobId, "job2");
  const updated = database.dump("recruitmentEmailReplies")[email.id];
  assert.equal(updated.processingStatus, "Processed");
  assert.equal(updated.applicationId, application.id);
  assert.match(updated.processingNote, /Linked to Graphic Designer by Helen HR/);
  assert.equal(transport.sent.length, 1, "new application acknowledged");

  const again = await call("POST", `/mail/received/${email.id}/link`, { jobId: "job2" });
  assert.equal(again.json.data.applicationCreated, false);
  assert.equal(rows("recruitmentApplications").length, 1);
  assert.equal(transport.sent.length, 1);
  assert.equal((await call("POST", `/mail/received/${email.id}/link`, { jobId: "nope" })).status, 404);
});

// ---------------- AI ----------------

const aiAnswer = (overrides = {}) => JSON.stringify({
  candidateProfile: { name: "Jane Applicant", email: null, phone: null, location: "Colombo", currentRole: "Developer" },
  education: { degrees: ["BSc Computer Science"], institutions: [], fields: [] },
  experience: { totalYears: 5, roles: ["Developer"], companies: [], summary: "Five years building web apps." },
  skills: { technical: ["React", "Node.js"], tools: [], languages: [], soft: [], certifications: [] },
  jobMatches: [{ jobTitle: "Software Developer", matchScore: 82, isAppliedJob: true, matchingSkills: ["React"], missingSkills: ["AWS"], experienceMatch: "good", educationMatch: "good", summary: "Strong fit.", recommendation: "Recommended" }],
  overallSummary: "Experienced web developer with strong React and Node.js skills.",
  strengths: ["React"],
  developmentAreas: [],
  ...overrides,
});
const intakeWithCv = () => poll(mime({ id: `ai-${Math.random()}`, from: "Jane Applicant <jane@example.test>", subject: "Application for Software Developer", attachments: [CV] }));

test("without an AI key nothing is sent to a provider and the reason is explained", async () => {
  await intakeWithCv();
  const { processPendingAIAnalysis } = await import("../services/recruitmentAIService.js");
  const result = await processPendingAIAnalysis();
  assert.equal(result.skipped, true);
  assert.equal(ai.requests.length, 0);
  assert.equal(rows("recruitmentAiResults")[0].status, "Pending");
  const [candidate] = rows("recruitmentCandidates");
  const analyze = await call("POST", `/ai/candidate/${candidate.id}/analyze`);
  assert.equal(analyze.status, 503);
  assert.equal(analyze.json.code, "AI_NOT_CONFIGURED");
  assert.match(analyze.json.message, /no AI provider key is configured/);
  assert.equal((await call("GET", "/status")).json.data.groq, false);
});

test("Gemini reviews a CV and, when asked for, Groq writes its summary; neither key reaches a response, record or log", async () => {
  const GEMINI_KEY = "fake-gemini-key-not-real-1111";
  const before = globalThis.fetch;
  const gemini = [];
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith("https://generativelanguage.googleapis.com/")) {
      gemini.push({ url: String(url), headers: options.headers });
      return new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: aiAnswer() }] } }] }), { status: 200 });
    }
    return before(url, options);
  };
  try {
    // Missing keys first: both features say so.
    const empty = (await call("GET", "/status")).json.data;
    assert.deepEqual([empty.cvReview.configured, empty.aiSummary.configured], [false, false]);

    Object.assign(process.env, { GEMINI_API_KEY: GEMINI_KEY, GROQ_API_KEY: FAKE_AI_KEY, CV_REVIEW_PROVIDER: "gemini", AI_SUMMARY_PROVIDER: "groq" });
    ai.reply = { content: JSON.stringify({ overallSummary: "Summary written by Groq." }) };
    const status = await call("GET", "/status");
    assert.deepEqual([status.json.data.cvReview.provider, status.json.data.aiSummary.provider], ["Google Gemini", "Groq"]);
    assert.equal(status.json.data.groq, true);

    await intakeWithCv();
    const { processPendingAIAnalysis } = await import("../services/recruitmentAIService.js");
    const { result, output } = await captureOutput(() => processPendingAIAnalysis());
    assert.equal(result.successCount, 1);
    assert.equal(gemini.length, 1);
    assert.equal(ai.requests.length, 1);
    assert.equal(gemini[0].headers["x-goog-api-key"], GEMINI_KEY);
    assert.ok(!gemini[0].url.includes(GEMINI_KEY), "the key is not in the address");
    const [analysis] = rows("recruitmentAiResults");
    assert.deepEqual([analysis.provider, analysis.summaryProvider, analysis.summary, analysis.score], ["gemini", "groq", "Summary written by Groq.", 82]);
    const [candidate] = rows("recruitmentCandidates");
    assert.equal(candidate.aiSummary, "Summary written by Groq.");
    const exposed = JSON.stringify([status.json, analysis, candidate, (await call("GET", "/status")).json, (await call("GET", "/data/recruitmentAiResults")).json]) + output;
    assert.ok(!exposed.includes(GEMINI_KEY) && !exposed.includes(FAKE_AI_KEY), "an API key was exposed");
  } finally {
    globalThis.fetch = before;
    for (const name of ["GEMINI_API_KEY", "GROQ_API_KEY", "CV_REVIEW_PROVIDER", "AI_SUMMARY_PROVIDER"]) delete process.env[name];
  }
});

test("a configured provider produces a stored summary from the real response, nothing invented", async () => {
  process.env.GROQ_API_KEY = FAKE_AI_KEY;
  ai.reply = { content: aiAnswer() };
  await intakeWithCv();
  const { processPendingAIAnalysis } = await import("../services/recruitmentAIService.js");
  const { result, output } = await captureOutput(() => processPendingAIAnalysis());
  assert.equal(result.successCount, 1);
  // The review and then the separate summary, both to the same provider and model.
  assert.equal(ai.requests.length, 2);
  assert.deepEqual(ai.requests.map((item) => item.body.model), ["llama-3.3-70b-versatile", "llama-3.3-70b-versatile"]);
  const [request] = ai.requests;
  assert.equal(request.headers.Authorization, `Bearer ${FAKE_AI_KEY}`);
  assert.equal(request.body.model, "llama-3.3-70b-versatile");
  assert.deepEqual(request.body.response_format, { type: "json_object" });
  assert.ok(request.body.messages[1].content.includes("Skills: React"), "the CV text is what was analysed");

  const [analysis] = rows("recruitmentAiResults");
  assert.equal(analysis.status, "Completed");
  assert.equal(analysis.summary, "Experienced web developer with strong React and Node.js skills.");
  assert.equal(analysis.score, 82);
  assert.equal(analysis.model, "llama-3.3-70b-versatile");
  const [candidate] = rows("recruitmentCandidates");
  assert.equal(candidate.aiSummary, analysis.summary);
  assert.equal(output.includes("Skills: React"), false, "CV text logged");
  assert.equal(output.includes(FAKE_AI_KEY), false, "API key logged");
});

test("no job matches means no score or recommendation rather than invented defaults", async () => {
  process.env.GROQ_API_KEY = FAKE_AI_KEY;
  ai.reply = { content: aiAnswer({ jobMatches: [] }) };
  await intakeWithCv();
  const { processPendingAIAnalysis } = await import("../services/recruitmentAIService.js");
  await captureOutput(() => processPendingAIAnalysis());
  const [analysis] = rows("recruitmentAiResults");
  assert.equal(analysis.status, "Completed");
  assert.equal(analysis.score, null);
  assert.equal(analysis.recommendation, null);
  assert.equal(rows("recruitmentCandidates")[0].aiScore, undefined);
});

test("provider errors are stored as clear reasons, with no provider text or partial results", async () => {
  process.env.GROQ_API_KEY = FAKE_AI_KEY;
  await intakeWithCv();
  const { processPendingAIAnalysis } = await import("../services/recruitmentAIService.js");
  const cases = [
    [{ status: 401, raw: '{"error":"invalid key echo-PROVIDER-SECRET"}' }, "AI_AUTH_FAILED"],
    [{ status: 429, raw: "{}" }, "AI_RATE_LIMITED"],
    [{ status: 503, raw: "{}" }, "AI_UNAVAILABLE"],
    [{ content: "this is not JSON" }, "AI_INVALID_RESPONSE"],
    [{ content: aiAnswer({ overallSummary: "" }) }, "AI_INVALID_RESPONSE"],
    [{ content: aiAnswer({ jobMatches: [{ matchScore: 140 }] }) }, "AI_INVALID_RESPONSE"],
  ];
  const [{ id }] = rows("recruitmentAiResults");
  for (const [reply, code] of cases) {
    database.put("recruitmentAiResults", id, { ...database.dump("recruitmentAiResults")[id], status: "Pending" });
    ai.reply = reply;
    const { output } = await captureOutput(() => processPendingAIAnalysis());
    const analysis = database.dump("recruitmentAiResults")[id];
    assert.equal(analysis.status, "Failed", code);
    assert.equal(analysis.errorCode, code);
    assert.ok(analysis.errorMessage.length > 10);
    assert.equal(analysis.summary, undefined, `${code}: a summary was stored`);
    assert.equal(analysis.score, undefined, `${code}: a score was stored`);
    assert.equal(JSON.stringify(database.dump("recruitmentAiResults")).includes("PROVIDER-SECRET"), false);
    assert.equal(output.includes("PROVIDER-SECRET"), false);
  }
  const failedAlert = rows("recruitmentNotifications").find((row) => row.type === "ai_failed");
  assert.ok(failedAlert, "HR is told the analysis failed");
  assert.equal(failedAlert.message.includes("PROVIDER-SECRET"), false);
  // QA B-9: six failed attempts leave one unread notice, not six.
  assert.equal(rows("recruitmentNotifications").filter((row) => row.type === "ai_failed").length, 1);

  // Retrying after the provider recovers completes the same record.
  ai.reply = { content: aiAnswer() };
  const retry = await call("POST", `/ai/retry/${id}`);
  assert.equal(retry.status, 200, retry.text);
  assert.equal(retry.json.data.status, "Completed");
  assert.equal(rows("recruitmentAiResults").length, 1, "retry completes the record in place");
  // QA B-9: a real successful analysis is what the AI status shows afterwards.
  const { getProviderResult } = await import("../utils/providerHealth.js");
  assert.equal(getProviderResult("ai").ok, true);
});

test("analysis still runs when no job is open", async () => {
  process.env.GROQ_API_KEY = FAKE_AI_KEY;
  ai.reply = { content: aiAnswer({ jobMatches: [] }) };
  await intakeWithCv();
  database.put("recruitmentJobs", "job1", { ...database.dump("recruitmentJobs").job1, status: "Closed" });
  database.put("recruitmentJobs", "job2", { ...database.dump("recruitmentJobs").job2, status: "Closed" });
  const { processPendingAIAnalysis } = await import("../services/recruitmentAIService.js");
  const { result } = await captureOutput(() => processPendingAIAnalysis());
  assert.equal(result.successCount, 1);
  assert.equal(rows("recruitmentAiResults")[0].status, "Completed");
});

// ---------------- candidate identity (Phase A) ----------------

const namedCv = (name) => ({ filename: "cv.txt", contentType: "text/plain", content: `${name}\nSoftware Developer\nSkills: React, Node.js` });

test("the candidate name comes from the CV, never from the sender's email display name", async () => {
  useSmtp();
  await enableAcknowledgements();
  await poll(mime({ id: "nm1", from: "Mum's Laptop <family@example.test>", subject: "Application for Software Developer", text: "Please find my CV attached.", attachments: [namedCv("NIMAL PERERA")] }));
  const [candidate] = rows("recruitmentCandidates");
  assert.deepEqual([candidate.name, candidate.nameSource, candidate.nameConfidence, candidate.nameReview], ["Nimal Perera", "cv", "medium", null]);
  // The same name is used in emails and in the inbox.
  assert.match(transport.sent[0].text, /^Dear Nimal Perera,/);
  assert.equal(transport.sent[0].text.includes("Mum"), false);
  const [listed] = (await call("GET", "/mail?box=inbox")).json.data;
  assert.equal(listed.candidateName, "Nimal Perera");
  const alert = rows("recruitmentNotifications").find((row) => row.type === "new_application");
  assert.match(alert.message, /^Nimal Perera applied/);
});

test("without a CV name the email text is used; with neither, the name is left for HR and no email guesses it", async () => {
  useSmtp();
  await enableAcknowledgements();
  await poll(mime({ id: "nm2", from: "Agency <jobs@agency.example.test>", subject: "Application for Graphic Designer", text: "Hello,\nMy name is Ayesha Fernando and I would like to apply." }));
  const ayesha = rows("recruitmentCandidates").find((row) => row.email === "jobs@agency.example.test");
  assert.deepEqual([ayesha.name, ayesha.nameSource, ayesha.nameConfidence], ["Ayesha Fernando", "email_body", "high"]);
  assert.equal(transport.sent.length, 1);

  await poll(mime({ id: "nm3", from: "Cool Guy 99 <cool@example.test>", subject: "Application for Software Developer", text: "Interested in this job." }));
  const unknown = rows("recruitmentCandidates").find((row) => row.email === "cool@example.test");
  assert.equal(unknown.name, null, "a name was invented");
  assert.equal(unknown.nameReview.required, true);
  const application = rows("recruitmentApplications").find((row) => row.candidateId === unknown.id);
  assert.equal(application.acknowledgement.status, "Not sent");
  // QA R4-4: the reason is plain language (no template placeholder), and the application is tagged
  // so that saving the name sends the held acknowledgement.
  assert.match(application.acknowledgement.reason, /name is not known yet/);
  assert.doesNotMatch(application.acknowledgement.reason, /\{\{/);
  assert.deepEqual(application.acknowledgement.missing, ["candidate_name"]);
  assert.equal(transport.sent.length, 1, "an email was sent without a known name");
});

test("conflicting CV and email names are flagged; HR's confirmed name is kept from then on", async () => {
  await poll(mime({ id: "nm4", from: "R <ruwan@example.test>", subject: "Application for Software Developer", text: "Kind regards,\nRuwan Silva", attachments: [namedCv("Ruwan Jayasinghe")] }));
  let [candidate] = rows("recruitmentCandidates");
  assert.equal(candidate.name, "Ruwan Jayasinghe");
  assert.deepEqual(candidate.nameReview.suggestions, { cv: "Ruwan Jayasinghe", emailBody: "Ruwan Silva" });

  const review = (await call("GET", "/candidates/name-review")).json.data;
  assert.deepEqual(review.map((row) => row.candidateId), [candidate.id]);
  assert.equal(review[0].suggestions.cv, "Ruwan Jayasinghe");
  assert.equal((await call("PUT", `/candidates/${candidate.id}/name`, { name: "  " })).status, 400);
  const saved = await call("PUT", `/candidates/${candidate.id}/name`, { name: "Ruwan K. Jayasinghe" });
  assert.equal(saved.json.data.nameSource, "hr_verified");
  [candidate] = rows("recruitmentCandidates");
  assert.equal(candidate.nameVerifiedBy, "Helen HR");
  assert.equal(candidate.nameReview, null);
  assert.equal((await call("GET", "/candidates/name-review")).json.data.length, 0);

  // A later CV with another name does not change the HR-verified name; it only asks HR.
  await poll(mime({ id: "nm5", from: "R <ruwan@example.test>", subject: "Updated CV", attachments: [namedCv("Ruwan Jay")] }));
  [candidate] = rows("recruitmentCandidates");
  assert.equal(candidate.name, "Ruwan K. Jayasinghe");
  assert.equal(candidate.nameReview.required, true);
});

test("older candidates named before extraction are listed for review with suggestions from their CVs and emails", async () => {
  database.put("recruitmentCandidates", "old1", { name: "Dad Phone", email: "old@example.test", status: "New", createdAt: "2026-11-01T00:00:00.000Z" });
  database.put("recruitmentResumes", "res1", { candidateId: "old1", attachmentId: "a1", extractedText: "Kamala Wijesinghe\nAccountant", createdAt: "2026-11-01T00:00:00.000Z" });
  database.put("recruitmentEmailReplies", "em1", { candidateId: "old1", fromEmail: "old@example.test", body: "My name is Kamala Wijesinghe.", receivedAt: "2026-11-01T00:00:00.000Z" });
  const [row] = (await call("GET", "/candidates/name-review")).json.data;
  assert.equal(row.currentName, "Dad Phone");
  assert.match(row.reason, /before CV\/email name extraction/);
  assert.deepEqual(row.suggestions, { cv: "Kamala Wijesinghe", emailBody: "Kamala Wijesinghe" });
  assert.equal(database.dump("recruitmentCandidates").old1.name, "Dad Phone", "the review list changed data");
  // HR editing the profile name also makes it verified.
  await call("PATCH", "/data/recruitmentCandidates/old1", { name: "Kamala Wijesinghe" });
  assert.equal(database.dump("recruitmentCandidates").old1.nameSource, "hr_verified");
});

test("a refused invitation keeps the interview, records the exact cause without server text, and a retry sends it once", async () => {
  useSmtp();
  seedCandidates();
  transport.failWith = Object.assign(new Error("550-5.1.1 The email account that you tried to reach does not exist. ann@example.test"), {
    code: "EENVELOPE", command: "RCPT TO", responseCode: 550, response: "550-5.1.1 The email account that you tried to reach does not exist. ann@example.test",
  });
  const response = await call("POST", "/interviews", {
    candidates: [{ candidateId: "ann", applicationId: "app-ann" }],
    scheduledAt: "2030-12-08T05:00:00.000Z", durationMinutes: 45, mode: "Online", platform: "Custom Call Link", location: "https://meet.example.test/abc", sendInvitation: true,
  });
  assert.equal(response.status, 200, response.text);
  const [result] = response.json.data;
  assert.equal(result.created, true, "the interview must be kept when only the email fails");
  assert.equal(result.invitation.status, "Failed");
  const expected = "The recipient's mail server rejected the address; it may not exist or may be mistyped (SMTP 550 5.1.1)";
  assert.equal(result.invitation.reason, expected);
  assert.equal(response.text.includes("does not exist"), false, "server text returned to the browser");

  const interview = rows("recruitmentInterviews")[0];
  assert.equal(interview.invitation.status, "Failed");
  assert.equal(interview.invitation.reason, expected);
  assert.equal(interview.invitation.attempts, 1);
  const [sent] = rows("recruitmentSentEmails");
  assert.equal(sent.status, "Failed");
  assert.equal(sent.error, expected);
  assert.equal(sent.failureCategory, "recipient");
  assert.equal(database.dump("recruitmentApplications")["app-ann"].status, "To Be Reviewed");
  assert.equal(rows("recruitmentReminders").filter((row) => row.status === "Pending").length > 0, true, "reminders were not created");

  transport.failWith = null;
  const retried = await call("POST", `/interviews/${interview.id}/invitation`, {});
  assert.equal(retried.status, 200, retried.text);
  assert.equal(retried.json.data.status, "Sent");
  assert.equal(transport.sent.length, 1);
  const after = rows("recruitmentInterviews")[0];
  assert.equal(after.invitation.status, "Sent");
  assert.equal(after.invitation.attempts, 2);
  const again = await call("POST", `/interviews/${interview.id}/invitation`, {});
  assert.equal(again.json.data.status, "Skipped", "a sent invitation was sent again without Resend");
  assert.equal(transport.sent.length, 1);
});

// ---- Task 5: the invitation names the job of the interview's own application ----
const scheduleOne = (entry) => call("POST", "/interviews", {
  candidates: [entry], scheduledAt: "2026-12-08T05:00:00.000Z", durationMinutes: 30,
  mode: "Online", platform: "Custom Call Link", location: "https://meet.example.test/abc", sendInvitation: true,
});

test("with several applications the invitation names the chosen application's job, never another one", async () => {
  useSmtp();
  seedCandidates();
  database.put("recruitmentApplications", "app-ann-2", { candidateId: "ann", jobId: "job2", status: "Shortlisted", createdAt: "2026-11-05T00:00:00.000Z" });
  const listed = (await call("GET", "/interviews/eligible-candidates")).json.data.find((row) => row.candidateId === "ann");
  assert.deepEqual(listed.applications.map((row) => [row.jobTitle, row.jobMissing]).sort(), [["Graphic Designer", false], ["Software Developer", false]]);

  const response = await scheduleOne({ candidateId: "ann", applicationId: "app-ann-2" });
  assert.equal(response.json.data[0].invitation.status, "Sent", response.text);
  assert.equal(transport.sent.length, 1);
  assert.match(transport.sent[0].subject, /Graphic Designer/);
  assert.equal(transport.sent[0].text.includes("Software Developer"), false, "another application's job was used");
  const interview = rows("recruitmentInterviews")[0];
  assert.equal(interview.applicationId, "app-ann-2");
  assert.equal(interview.jobId, "job2");
});

test("without an application the interview is scheduled and the invitation explains why it was not sent", async () => {
  useSmtp();
  seedCandidates();
  const response = await scheduleOne({ candidateId: "cal", applicationId: null });
  const [result] = response.json.data;
  assert.equal(result.created, true);
  assert.equal(result.invitation.status, "Not sent");
  assert.match(result.invitation.reason, /^No job application is linked to this interview/);
  assert.equal(result.invitation.reason.includes("{{"), false, "the reason shows a raw placeholder");
  assert.equal(transport.sent.length, 0);
});

test("if the application's job was deleted later, a new invitation explains it and sends nothing", async () => {
  useSmtp();
  seedCandidates();
  const response = await scheduleOne({ candidateId: "ann", applicationId: "app-ann" });
  assert.equal(response.json.data[0].invitation.status, "Sent");
  const interviewId = response.json.data[0].interviewId;
  await database.collection("recruitmentJobs").doc("job1").delete();
  const resend = await call("POST", `/interviews/${interviewId}/invitation`, { resend: true });
  assert.equal(resend.status, 200, resend.text);
  assert.equal(resend.json.data.status, "Not sent");
  assert.match(resend.json.data.reason, /job for this interview's application no longer exists/);
  assert.equal(transport.sent.length, 1, "an invitation without a job title was sent");
  const listed = (await call("GET", "/interviews/eligible-candidates")).json.data.find((row) => row.candidateId === "ann");
  assert.equal(listed.applications[0].jobMissing, true);
});

test("an application of another candidate cannot be used for an interview", async () => {
  useSmtp();
  seedCandidates();
  const response = await scheduleOne({ candidateId: "ann", applicationId: "app-ben" });
  assert.equal(response.status, 400);
  assert.match(response.json.message, /Interview application must match its candidate and job/);
  assert.equal(rows("recruitmentInterviews").length, 0);
  assert.equal(transport.sent.length, 0);
});

// ==================================================================== Task 1: CVs added by HR

const b64 = (text) => Buffer.from(text).toString("base64");
const TEXT_CV = [
  "Nimal Perera", "Email: nimal@example.test", "Phone: +94 77 123 4567", "Location: Colombo",
  "", "Summary", "Backend developer with 4 years of experience.", "", "Technical Skills", "Node.js, PostgreSQL, Docker",
  "", "Education", "BSc in Computer Science, University of Moratuwa",
].join("\n");
const uploadCv = (body) => call("POST", "/upload", { fileName: "cv.txt", contentType: "text/plain", base64: b64(TEXT_CV), ...body });
const addCandidate = async (fields = {}) => (await call("POST", "/data/recruitmentCandidates", { name: "Nimal Perera", email: "nimal@example.test", status: "New", source: "Manual", ...fields })).json.data;

test("HR adds a candidate for a job with a CV: the CV is stored once and linked to the candidate and the application", async () => {
  const candidate = await addCandidate();
  const application = (await call("POST", "/data/recruitmentApplications", { candidateId: candidate.id, jobId: "job1", status: "To Be Reviewed" })).json.data;
  const uploaded = await uploadCv({ candidateId: candidate.id, applicationId: application.id });
  assert.equal(uploaded.status, 201, uploaded.text);
  assert.equal(uploaded.json.data.extractionStatus, "completed");
  const stored = database.dump("recruitmentCandidates")[candidate.id];
  assert.equal(stored.resumeAttachmentId, uploaded.json.data.id);
  const [resume] = rows("recruitmentResumes");
  assert.deepEqual([resume.candidateId, resume.applicationId, resume.jobId], [candidate.id, application.id, "job1"]);
  const resumes = (await call("GET", `/candidates/${candidate.id}/resumes`)).json.data;
  assert.equal(resumes.length, 1);
  assert.equal(resumes[0].jobTitle, "Software Developer");
  assert.equal(storage.files.size, 1);

  const again = await uploadCv({ candidateId: candidate.id, applicationId: application.id });
  assert.equal(again.json.data.reused, true, "the same file twice made a second record");
  assert.equal(rows("recruitmentResumes").length, 1);
  assert.equal(storage.files.size, 1);
});

test("a replacement CV becomes the current one; the earlier CV and its links are kept", async () => {
  const candidate = await addCandidate();
  const first = (await uploadCv({ candidateId: candidate.id })).json.data;
  const second = (await uploadCv({ candidateId: candidate.id, fileName: "cv-2026.txt", base64: b64(`${TEXT_CV}\nCertifications\nAWS Certified Developer`) })).json.data;
  assert.notEqual(first.id, second.id);
  assert.equal(database.dump("recruitmentCandidates")[candidate.id].resumeAttachmentId, second.id);
  assert.equal(rows("recruitmentResumes").length, 2);
  assert.equal(rows("recruitmentAttachments").length, 2);
  assert.equal(storage.files.size, 2, "the earlier file was deleted");
});

test("invalid CV files are refused before anything is stored", async () => {
  const candidate = await addCandidate();
  const cases = [
    [{ fileName: "cv.exe", contentType: "application/octet-stream", base64: b64("MZ binary") }, /Only PDF, DOC, DOCX and TXT CVs are supported/],
    [{ fileName: "cv.pdf", contentType: "application/pdf", base64: b64("not a pdf") }, /does not match its file type/],
  ];
  for (const [body, message] of cases) {
    const response = await uploadCv({ candidateId: candidate.id, ...body });
    assert.equal(response.status, 400, body.fileName);
    assert.match(response.json.message, message);
  }
  assert.equal(rows("recruitmentResumes").length, 0);
  assert.equal(storage.files.size, 0);
  // Size limit (checked on the validator: this test server keeps Express's default body limit,
  // the real server accepts 8 MB bodies so a 5 MB CV fits).
  const { validateResumeUpload } = await import("../utils/recruitmentResume.js");
  assert.throws(() => validateResumeUpload({ fileName: "cv.txt", contentType: "text/plain", base64: Buffer.alloc(5 * 1024 * 1024 + 1, 65).toString("base64") }), /between 1 byte and 5 MB/);
  assert.doesNotThrow(() => validateResumeUpload({ fileName: "cv.txt", contentType: "text/plain", base64: Buffer.alloc(5 * 1024 * 1024, 65).toString("base64") }));
});

test("a CV whose text cannot be read is kept with a clear message; a .doc is stored too", async () => {
  const candidate = await addCandidate();
  const unreadable = await uploadCv({ candidateId: candidate.id, fileName: "scan.pdf", contentType: "application/pdf", base64: b64("%PDF-1.4\n%garbage that is not a real pdf") });
  assert.equal(unreadable.status, 201, unreadable.text);
  assert.ok(["failed", "no_text"].includes(unreadable.json.data.extractionStatus));
  assert.match(unreadable.json.data.extractionMessage, /enter the (candidate's )?details by hand/);
  // An OLE file with the stream every Word 97-2003 document has.
  const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504, 0), Buffer.from("WordDocument", "utf16le")]);
  const doc = await uploadCv({ candidateId: candidate.id, fileName: "cv.doc", contentType: "application/msword", base64: ole.toString("base64") });
  assert.equal(doc.status, 201, doc.text);
  assert.equal(doc.json.data.extractionStatus, "unsupported");
  assert.equal(rows("recruitmentResumes").length, 2);
});

test("if storing the CV fails, the candidate is kept and no file or record is left behind", async () => {
  const candidate = await addCandidate();
  const original = bucket.file;
  bucket.file = (path) => ({ ...original(path), save: async () => { throw Object.assign(new Error("storage unavailable"), { code: "STORAGE_DOWN" }); } });
  try {
    const response = await uploadCv({ candidateId: candidate.id });
    assert.ok(response.status >= 500, response.text);
  } finally { bucket.file = original; }
  assert.ok(database.dump("recruitmentCandidates")[candidate.id], "the candidate was lost");
  assert.equal(rows("recruitmentAttachments").length, 0);
  assert.equal(rows("recruitmentResumes").length, 0);
  assert.equal(storage.files.size, 0);
});

// ==================================================================== Task 2: unassigned candidates

const unassigned = async (query = "") => (await call("GET", `/candidates/unassigned${query}`)).json.data;

test("candidates without an application are listed as unassigned with a derived review status", async () => {
  const noCv = await addCandidate({ name: "Kasun Silva", email: "kasun@example.test" });
  const withCv = await addCandidate();
  await uploadCv({ candidateId: withCv.id });
  const assigned = await addCandidate({ name: "Sara Fernando", email: "sara@example.test" });
  await call("POST", "/data/recruitmentApplications", { candidateId: assigned.id, jobId: "job1", status: "To Be Reviewed" });
  const list = await unassigned();
  assert.deepEqual(list.map((row) => row.candidateId).sort(), [noCv.id, withCv.id].sort());
  const byId = Object.fromEntries(list.map((row) => [row.candidateId, row]));
  assert.equal(byId[noCv.id].status, "Pending Review");
  assert.equal(byId[withCv.id].status, "Ready for Review");
  assert.equal(byId[withCv.id].source, "Manual");
  assert.equal((await unassigned("?q=postgresql")).length, 1, "CV text search");
  assert.equal((await unassigned("?q=kasun")).length, 1);
  assert.equal((await unassigned("?source=Email")).length, 0);
  assert.equal(rows("recruitmentJobs").length, 2, "a placeholder job was created");
});

test("a CV emailed without a job creates one unassigned candidate named from the CV, not the sender", async () => {
  const message = mime({ id: "nojob1", from: "Cool Guy 99 <nimal@example.test>", subject: "My CV", text: "Please find my CV attached.", attachments: [{ filename: "cv.txt", contentType: "text/plain", content: TEXT_CV }] });
  await poll(message);
  await poll(message);
  const list = await unassigned();
  assert.equal(list.length, 1, "the same email created two candidates");
  assert.equal(list[0].name, "Nimal Perera");
  assert.equal(list[0].source, "Email");
  assert.equal(list[0].hasCv, true);
  assert.equal(list[0].status, "Ready for Review", "without an AI key the CV is not shown as processing");
  assert.equal(rows("recruitmentApplications").length, 0);
  assert.equal(rows("recruitmentResumes").length, 1);
});

test("CV review shows what the CV states; HR's saved details are kept and never overwritten by AI", async () => {
  const candidate = await addCandidate({ name: "", email: "" });
  await uploadCv({ candidateId: candidate.id });
  const review = (await call("GET", `/candidates/${candidate.id}/cv-review`)).json.data;
  assert.equal(review.extracted.name, "Nimal Perera");
  assert.equal(review.extracted.email, "nimal@example.test");
  assert.equal(review.extracted.phone, "+94 77 123 4567");
  assert.deepEqual(review.extracted.technicalSkills, ["Node.js", "PostgreSQL", "Docker"]);
  assert.equal(review.extracted.yearsOfExperience, 4);
  assert.equal(review.cv.extractionStatus, "completed");
  assert.equal(review.ai.configured, false);
  assert.equal(review.ai.fields, null);
  assert.equal(review.candidate.email || null, null, "nothing is saved before HR confirms");

  const saved = await call("PUT", `/candidates/${candidate.id}/cv-review`, {
    name: "Nimal Perera", email: "NIMAL@example.test", phone: "+94 77 123 4567", location: "Kandy",
    technicalSkills: "Node.js, PostgreSQL", yearsOfExperience: 4, certifications: ["AWS Certified Developer"],
  });
  assert.equal(saved.status, 200, saved.text);
  const stored = database.dump("recruitmentCandidates")[candidate.id];
  assert.deepEqual([stored.name, stored.nameSource, stored.email, stored.location], ["Nimal Perera", "hr_verified", "nimal@example.test", "Kandy"]);
  assert.deepEqual(stored.technicalSkills, ["Node.js", "PostgreSQL"]);
  assert.ok(stored.profileReview.reviewedAt);
  assert.equal((await call("PUT", `/candidates/${candidate.id}/cv-review`, { email: "not-an-email" })).status, 400);
  assert.equal((await call("PUT", `/candidates/${candidate.id}/cv-review`, { yearsOfExperience: 99 })).status, 400);

  // A later AI analysis fills only its own fields; HR's location stays.
  process.env.GROQ_API_KEY = FAKE_AI_KEY;
  ai.reply = { content: aiAnswer() };
  await call("POST", `/ai/candidate/${candidate.id}/analyze`);
  const { processPendingAIAnalysis } = await import("../services/recruitmentAIService.js");
  await captureOutput(() => processPendingAIAnalysis());
  const after = database.dump("recruitmentCandidates")[candidate.id];
  assert.equal(after.location, "Kandy", "AI overwrote HR's location");
  assert.equal(after.aiSummary, "Experienced web developer with strong React and Node.js skills.");
});

test("with AI, suggested jobs are real open jobs, labelled as suggestions, and nothing is assigned automatically", async () => {
  process.env.GROQ_API_KEY = FAKE_AI_KEY;
  database.put("recruitmentJobs", "job3", { title: "Data Analyst", normalizedTitle: "data analyst", status: "Closed", department: "Finance" });
  database.put("recruitmentJobs", "job1", { title: "Software Developer", normalizedTitle: "software developer", status: "Open", department: "Engineering" });
  ai.reply = { content: aiAnswer({ jobMatches: [
    { jobTitle: "Software Developer", matchScore: 82, isAppliedJob: false, matchingSkills: ["React"], missingSkills: ["AWS"], summary: "Strong fit.", recommendation: "Recommended" },
    { jobTitle: "Data Analyst", matchScore: 60, isAppliedJob: false, matchingSkills: [], missingSkills: [], summary: "Some fit.", recommendation: "Consider" },
    { jobTitle: "Astronaut", matchScore: 99, isAppliedJob: false, matchingSkills: [], missingSkills: [], summary: "Invented job.", recommendation: "Recommended" },
  ] }) };
  const candidate = await addCandidate();
  await uploadCv({ candidateId: candidate.id });
  await call("POST", `/ai/candidate/${candidate.id}/analyze`);
  const { processPendingAIAnalysis } = await import("../services/recruitmentAIService.js");
  await captureOutput(() => processPendingAIAnalysis());
  const review = (await call("GET", `/candidates/${candidate.id}/cv-review`)).json.data;
  assert.deepEqual(review.ai.suggestions.map((row) => [row.jobTitle, row.department, row.matchScore]), [["Software Developer", "Engineering", 82]]);
  assert.deepEqual(review.ai.suggestions[0].missingSkills, ["AWS"]);
  assert.equal(review.ai.fields.location, "Colombo");
  assert.equal((await unassigned())[0].status, "Job Suggested");
  assert.equal(rows("recruitmentApplications").length, 0, "a suggestion created an application");
});

test("assigning a job creates one application, links the CV and the waiting email, and supports several jobs", async () => {
  const message = mime({ id: "nojob2", from: "Nimal <nimal@example.test>", subject: "CV", text: "Hello, my name is Nimal Perera.", attachments: [{ filename: "cv.txt", contentType: "text/plain", content: TEXT_CV }] });
  await poll(message);
  const [row] = await unassigned();
  const assigned = await call("POST", `/candidates/${row.candidateId}/assign-job`, { jobId: "job1" });
  assert.equal(assigned.status, 201, assigned.text);
  assert.equal(assigned.json.data.cvLinked, true);
  const [application] = rows("recruitmentApplications");
  assert.deepEqual([application.candidateId, application.jobId, application.status, application.source], [row.candidateId, "job1", "Pending", "HR assignment"]);
  assert.equal(rows("recruitmentResumes")[0].applicationId, application.id);
  const email = rows("recruitmentEmailReplies").find((item) => item.candidateId === row.candidateId);
  assert.deepEqual([email.processingStatus, email.applicationId], ["Processed", application.id]);
  assert.equal((await unassigned()).length, 0, "an assigned candidate is still listed as unassigned");

  const duplicate = await call("POST", `/candidates/${row.candidateId}/assign-job`, { jobId: "job1" });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.json.message, /already has an application for this job/);
  const second = await call("POST", `/candidates/${row.candidateId}/assign-job`, { jobId: "job2" });
  assert.equal(second.status, 201);
  assert.equal(rows("recruitmentApplications").length, 2);
  assert.equal(rows("recruitmentApplications").find((item) => item.jobId === "job1").id, application.id, "the first application was replaced");
  assert.equal(second.json.data.cvLinked, false, "a CV already linked to another job was moved");
  const ranking = (await call("GET", "/jobs/job2/ranking")).json.data;
  assert.equal(ranking.applicants.length, 1);
});

test("a closed job, a rejected candidate or a missing job cannot be assigned", async () => {
  database.put("recruitmentJobs", "job3", { title: "Data Analyst", normalizedTitle: "data analyst", status: "Closed" });
  const candidate = await addCandidate();
  assert.equal((await call("POST", `/candidates/${candidate.id}/assign-job`, { jobId: "job3" })).status, 400);
  assert.equal((await call("POST", `/candidates/${candidate.id}/assign-job`, { jobId: "nope" })).status, 404);
  assert.equal((await call("POST", `/candidates/${candidate.id}/assign-job`, {})).status, 400);
  await call("POST", `/candidates/${candidate.id}/unassigned-decision`, { action: "reject" });
  assert.equal((await call("POST", `/candidates/${candidate.id}/assign-job`, { jobId: "job1" })).status, 400);
  assert.equal(rows("recruitmentApplications").length, 0);
});

test("HR can keep a candidate unassigned, archive and restore them, or reject them", async () => {
  const candidate = await addCandidate();
  await call("POST", `/candidates/${candidate.id}/unassigned-decision`, { action: "keep_unassigned" });
  assert.equal((await unassigned())[0].status, "Reviewed");
  await call("POST", `/candidates/${candidate.id}/unassigned-decision`, { action: "archive" });
  assert.equal((await unassigned()).length, 0);
  assert.equal((await unassigned("?status=Archived")).length, 1);
  await call("POST", `/candidates/${candidate.id}/unassigned-decision`, { action: "unarchive" });
  assert.equal((await unassigned()).length, 1);
  await call("POST", `/candidates/${candidate.id}/unassigned-decision`, { action: "reject" });
  assert.equal(database.dump("recruitmentCandidates")[candidate.id].status, "Rejected");
  assert.equal((await unassigned("?status=Rejected")).length, 1);
  assert.equal((await call("POST", `/candidates/${candidate.id}/unassigned-decision`, { action: "delete" })).status, 400);
});

test("a temporary AI failure is retried once; a rejected key is not retried", async () => {
  process.env.GROQ_API_KEY = FAKE_AI_KEY;
  await intakeWithCv();
  const { processPendingAIAnalysis } = await import("../services/recruitmentAIService.js");
  const answers = [{ status: 503, raw: "{}" }, { content: aiAnswer() }, { content: aiAnswer() }];
  ai.reply = () => answers.shift();
  await captureOutput(() => processPendingAIAnalysis());
  assert.equal(ai.requests.length, 3, "the temporary failure was not retried exactly once (then the summary request)");
  assert.equal(rows("recruitmentAiResults")[0].status, "Completed");

  const [{ id }] = rows("recruitmentAiResults");
  database.put("recruitmentAiResults", id, { ...database.dump("recruitmentAiResults")[id], status: "Pending" });
  ai.requests.length = 0;
  ai.reply = { status: 401, raw: "{}" };
  await captureOutput(() => processPendingAIAnalysis());
  assert.equal(ai.requests.length, 1, "a rejected key was retried");
  assert.equal(database.dump("recruitmentAiResults")[id].errorCode, "AI_AUTH_FAILED");
});

test("a CV without readable text is stored for review but not sent for AI analysis", async () => {
  process.env.GROQ_API_KEY = FAKE_AI_KEY;
  await poll(mime({ id: "scan1", from: "Ann <ann@example.test>", subject: "Application for Software Developer", text: "Hello, my name is Ann Able.", attachments: [{ filename: "scan.pdf", contentType: "application/pdf", content: "%PDF-1.4\nnot a readable pdf" }] }));
  assert.equal(rows("recruitmentResumes").length, 1, "the unreadable CV was not kept");
  assert.notEqual(rows("recruitmentResumes")[0].extractionStatus, "completed");
  assert.equal(rows("recruitmentAiResults").length, 0, "an unreadable CV was queued for AI");
  assert.equal(rows("recruitmentCandidates")[0].name, "Ann Able", "the name comes from the email text");
});

test("sync errors keep their cause after later successful polls; recent errors are counted apart from the total", async () => {
  const connect = FakeImapFlow.prototype.connect;
  FakeImapFlow.prototype.connect = async () => { throw Object.assign(new Error("Invalid credentials (Failure) for jane@example.test"), { code: "AUTHENTICATIONFAILED" }); };
  imapState.messages = [];
  try { await captureOutput(() => emailService.pollRecruitmentEmails()); } finally { FakeImapFlow.prototype.connect = connect; }
  await poll();
  const status = await emailService.getEmailSyncStatus();
  assert.equal(status.syncStatus, "Success");
  assert.equal(status.lastError, null, "the current state is a success");
  assert.equal(status.recentErrors.length, 1, "the earlier failure was forgotten");
  assert.match(status.recentErrors[0].detail, /IMAP connection failed/);
  assert.equal(status.recentErrors[0].detail.includes("jane@example.test"), false, "an address was stored");
  assert.equal(status.errorsLast24h, 1);
  assert.equal(status.totalErrorCount, 1);
  assert.ok(status.errorCountSince);
});
