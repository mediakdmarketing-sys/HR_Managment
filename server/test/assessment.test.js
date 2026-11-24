// Candidate assessments end to end: questionnaire versions, the link in the acknowledgement,
// the candidate's page (no sign-in), time limits, marking and HR's review.
//
// SIMULATED ONLY: SMTP is an in-memory fake (no email is sent), Firestore is in memory and HR
// sign-in is a stub. Every person, job and question is fictional.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) {
  if (/^(SMTP_|IMAP_|RECRUITMENT_|MAIL_FROM|APP_URL|CLIENT_URL)/.test(name)) delete process.env[name];
}
const useSmtp = () => Object.assign(process.env, {
  SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_USER: "recruiting@example.test", SMTP_PASS: "Fake-Smtp-Pass-31",
});

const transport = { sent: [], failWith: null };
const fakeNodemailer = {
  createTransport: () => ({
    async sendMail(message) {
      if (transport.failWith) throw transport.failWith;
      transport.sent.push(message);
      return { messageId: message.messageId };
    },
    async verify() { return true; },
    close() {},
  }),
};

let database;
let createFake;
let store;
let server;
let baseUrl;
let emailService;
const audit = [];

const job = (title, department) => ({ title, normalizedTitle: title.toLowerCase(), department, status: "Open", createdAt: "2026-01-01T00:00:00.000Z" });
const person = (name, email) => ({ name, email, createdAt: "2026-01-01T00:00:00.000Z" });
const applicationFor = (candidateId, jobId) => ({ candidateId, jobId, status: "Pending", source: "Email", appliedAt: "2026-11-20T00:00:00.000Z", createdAt: "2026-11-20T00:00:00.000Z" });
const seed = () => ({
  recruitmentJobs: { dev: job("Software Developer", "Web Development"), qa: job("QA Tester", "Web Development"), seo: job("SEO Specialist", "SEO") },
  recruitmentCandidates: { c1: person("Test Candidate One", "one@example.test"), c2: person("Test Candidate Two", "two@example.test"), c3: person("Test Candidate Three", "three@example.test") },
  recruitmentApplications: { a1: applicationFor("c1", "dev"), a2: applicationFor("c2", "qa"), a3: applicationFor("c3", "seo") },
});

const questionnaire = (overrides = {}) => ({
  name: "Developer test", department: "Web Development", position: "Software Developer",
  instructions: "Answer every question.", timeLimitMinutes: 30, maxAttempts: 1, passRule: { type: "percentage", value: 50 },
  questions: [
    { id: "q1", type: "single", text: "Which one is a fruit?", marks: 2, options: [{ id: "a", text: "Apple" }, { id: "b", text: "Brick" }], correct: ["a"] },
    { id: "q2", type: "multiple", text: "Which are numbers?", marks: 3, options: [{ id: "a", text: "One" }, { id: "b", text: "Blue" }, { id: "c", text: "Two" }], correct: ["a", "c"] },
    { id: "q3", type: "written", text: "Describe a project you enjoyed.", marks: 5 },
  ],
  ...overrides,
});

const call = async (method, path, body) => {
  const response = await fetch(`${baseUrl}${path}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, json: await response.json() };
};
const hr = (method, path, body) => call(method, `/api/recruitment/assessments${path}`, body);
const candidate = (action, body) => call("POST", `/api/assessment/${action}`, body);
const publish = async (payload) => {
  const created = await hr("POST", "/questionnaires", payload);
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const published = await hr("POST", `/questionnaires/${created.json.data.id}/publish`);
  assert.equal(published.status, 200, JSON.stringify(published.json));
  return published.json.data;
};
const switchOn = () => hr("PUT", "/settings", { enabled: true, linkValidDays: 7, emailSection: "Your link: {{assessment_link}}\nValid until {{assessment_expiry}}.\nTime allowed: {{assessment_duration}}" });
const acknowledge = (id) => call("POST", `/api/recruitment/applications/${id}/acknowledgement`, {});
const tokenIn = (message) => /\/assessment#t=([\w-]+\.[\w-]+)/.exec(message.text)?.[1];
const linkFor = async (id) => (await hr("POST", `/applications/${id}/link`)).json.data.url.split("#t=")[1];
const stored = (id) => database.dump("recruitmentAssessments")[id];
const patch = (id, change) => database.put("recruitmentAssessments", id, change(stored(id)));
const past = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();
const goodAnswers = { q1: { options: ["a"] }, q2: { options: ["c", "a"] }, q3: { text: "A small booking site." } };

before(async () => {
  mock.module("nodemailer", { defaultExport: fakeNodemailer });
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  ({ createFakeFirestore: createFake } = await import("./support/fakeFirestore.js"));
  database = createFake(seed());
  store = createRecruitmentFirestoreService({ database: new Proxy({}, { get: (_, key) => database[key] }), bucket: null });
  const auth = (req, _res, next) => { req.user = { uid: "hr-uid", id: "hr-1", name: "Helen HR", role: "HR", status: "Active" }; next(); };
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, { defaultExport: auth, namedExports: { verifyToken: auth } });
  const open = (_q, _s, next) => next();
  mock.module(new URL("../middleware/rateLimitMiddleware.js", import.meta.url).href, { namedExports: { createRateLimit: () => open, emailRateLimit: open, aiScreeningRateLimit: open, connectionTestRateLimit: open, syncRateLimit: open } });
  mock.module(new URL("../services/auditService.js", import.meta.url).href, {
    namedExports: { auditSafe: (value) => JSON.parse(JSON.stringify(value)), writeAuditEntry: async (_c, entry) => { audit.push(entry); return true; }, logAudit: async () => true },
  });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore: store } });
  emailService = await import("../services/recruitmentEmailService.js");
  const { default: recruitment } = await import("../routes/recruitment.route.js");
  const { default: assessment } = await import("../routes/assessment.route.js");
  const { default: assessmentAdmin } = await import("../routes/assessmentAdmin.route.js");
  const express = (await import("express")).default;
  const app = express();
  app.use("/api/assessment", assessment);
  app.use(express.json({ limit: "8mb" }));
  app.use("/api/recruitment/assessments", assessmentAdmin);
  app.use("/api/recruitment", recruitment);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  database = createFake(seed());
  Object.assign(transport, { sent: [], failWith: null });
  audit.length = 0;
  useSmtp();
});

test("a questionnaire is published only when complete, and its versions never change", async () => {
  const draft = await hr("POST", "/questionnaires", questionnaire({ questions: [{ type: "single", text: "No answer marked?", marks: 1, options: [{ text: "Yes" }, { text: "No" }] }] }));
  assert.equal(draft.status, 201);
  assert.deepEqual(draft.json.data.problems, ["Question 1 has no correct answer marked"]);
  const refused = await hr("POST", `/questionnaires/${draft.json.data.id}/publish`);
  assert.equal(refused.status, 400);
  assert.match(refused.json.message, /no correct answer/);

  const first = await publish(questionnaire());
  assert.equal(first.publishedVersion, 1);
  const changed = await hr("PUT", `/questionnaires/${first.id}`, questionnaire({ questions: [{ id: "q9", type: "written", text: "A different question", marks: 4 }] }));
  assert.equal(changed.json.data.hasUnpublishedChanges, true);
  const second = await hr("POST", `/questionnaires/${first.id}/publish`);
  assert.equal(second.json.data.publishedVersion, 2);
  assert.deepEqual(second.json.data.versions.map((item) => [item.version, item.questions.length]), [[2, 1], [1, 3]]);

  // One published questionnaire per position, and a published one keeps its target.
  const duplicate = await hr("POST", "/questionnaires", questionnaire({ name: "Second developer test" }));
  const clash = await hr("POST", `/questionnaires/${duplicate.json.data.id}/publish`);
  assert.equal(clash.status, 409);
  // HR may move a published questionnaire to another position; a position another live one holds stays refused.
  const moved = await hr("PUT", `/questionnaires/${first.id}`, questionnaire({ position: "QA Tester" }));
  assert.equal(moved.status, 200);
  assert.equal(moved.json.data.position, "QA Tester");
  assert.equal((await hr("POST", `/questionnaires/${first.id}/publish`)).json.data.publishedVersion, 3);
  assert.equal((await hr("POST", `/questionnaires/${duplicate.json.data.id}/publish`)).status, 200, "the old position is free again");
  const back = await hr("PUT", `/questionnaires/${first.id}`, questionnaire({ position: "Software Developer" }));
  assert.equal(back.status, 409, "the old position is now held by the other questionnaire");
  assert.equal((await hr("DELETE", `/questionnaires/${first.id}`)).status, 409);
});

test("the whole journey: acknowledgement with link, answers, automatic marks, HR review and decision", async () => {
  const developer = await publish(questionnaire());
  assert.equal((await switchOn()).status, 200);

  const sent = await acknowledge("a1");
  assert.equal(sent.json.data.status, "Sent", JSON.stringify(sent.json));
  assert.equal(sent.json.data.assessmentLink, true);
  assert.equal(transport.sent.length, 1);
  const mail = transport.sent[0];
  assert.equal(mail.to, "one@example.test");
  assert.match(mail.text, /Software Developer/);
  assert.match(mail.text, /Time allowed: 30 minutes/);
  assert.doesNotMatch(mail.text, /\{\{/);
  const token = tokenIn(mail);
  assert.ok(token, mail.text);
  // Only the hash of the secret is kept.
  assert.ok(!JSON.stringify(database.dump("recruitmentAssessments")).includes(token.split(".")[1]));

  const again = await acknowledge("a1");
  assert.equal(again.json.data.status, "Skipped");
  assert.equal(transport.sent.length, 1);

  const before = await candidate("open", { token });
  assert.equal(before.json.data.state, "ready");
  assert.equal(before.json.data.attempt, null, "questions are not sent before the start");
  assert.equal(before.json.data.jobTitle, "Software Developer");

  const started = await candidate("start", { token });
  assert.equal(started.json.data.state, "in_progress");
  assert.ok(started.json.data.attempt.remainingSeconds > 1700);
  assert.ok(!JSON.stringify(started.json).includes("correct"), "the correct answers never reach the candidate");
  const doubled = await candidate("start", { token });
  assert.equal(doubled.json.data.attemptsUsed, 1, "starting twice is one attempt");

  await candidate("save", { token, answers: { q1: { options: ["a"] } } });
  const refreshed = await candidate("open", { token });
  assert.deepEqual(refreshed.json.data.attempt.answers, { q1: { options: ["a"] } });

  const incomplete = await candidate("submit", { token, answers: { q1: { options: ["a"] } } });
  assert.equal(incomplete.status, 400);
  assert.deepEqual(incomplete.json.unanswered, [2, 3]);

  const submitted = await candidate("submit", { token, answers: goodAnswers });
  assert.equal(submitted.json.data.state, "submitted", JSON.stringify(submitted.json));
  assert.equal(submitted.json.data.grade, undefined);
  for (const action of ["submit", "save"]) {
    const late = await candidate(action, { token, answers: { q1: { options: ["b"] } } });
    assert.equal(late.status, 409, action);
  }
  assert.deepEqual(stored("a1").attempts[0].answers.q1, { options: ["a"] });

  const waiting = (await hr("GET", "/applications/a1")).json.data;
  assert.equal(waiting.stage, "HR Review Pending");
  assert.equal(waiting.assessment.grade.objectiveScore, 5);
  assert.equal(waiting.assessment.grade.writtenPending, 1);
  assert.equal(waiting.assessment.grade.meetsPassMark, null);
  assert.equal(waiting.assessment.linkHashes, undefined);
  assert.equal(waiting.applicationStatus, "Pending", "marks never decide an application");

  const early = await hr("PUT", "/applications/a1/review", { result: "Passed" });
  assert.equal(early.status, 409);
  assert.equal((await hr("PUT", "/applications/a1/review", { marks: { q1: 2 } })).status, 400);
  assert.equal((await hr("PUT", "/applications/a1/review", { marks: { q3: 9 } })).status, 400);
  const reviewed = await hr("PUT", "/applications/a1/review", { marks: { q3: 4 }, comments: { q3: "Clear answer" }, comment: "Invite", result: "Passed" });
  assert.equal(reviewed.json.data.assessment.status, "Reviewed");
  assert.equal(reviewed.json.data.assessment.grade.total, 9);
  assert.equal(reviewed.json.data.assessment.grade.max, 10);
  assert.equal(reviewed.json.data.assessment.grade.meetsPassMark, true);
  assert.equal(reviewed.json.data.stage, "Assessment Reviewed");
  assert.equal(reviewed.json.data.applicationStatus, "Pending");

  const decided = await call("PUT", "/api/recruitment/applications/a1/status", { status: "Shortlisted" });
  assert.equal(decided.status, 200, JSON.stringify(decided.json));
  const final = (await hr("GET", "/applications/a1")).json.data;
  assert.equal(final.stage, "Shortlisted");
  assert.deepEqual(final.timeline.map((step) => step.stage), ["CV Received", "To Be Reviewed", "Acknowledgement Sent", "Assessment Pending", "Assessment Submitted", "HR Review Pending", "Assessment Reviewed", "Shortlisted"]);
  assert.equal(final.assessment.questionnaireName, developer.name);

  const overview = (await hr("GET", "/")).json.data;
  const line = overview.rows.find((item) => item.applicationId === "a1");
  assert.equal(line.assessment.total, 9);
  assert.equal(line.assessment.result, "Passed");

  assert.ok(audit.some((entry) => entry.action === "ASSESSMENT_STARTED"));
  assert.ok(audit.some((entry) => entry.action === "ASSESSMENT_SUBMITTED"));
  const notices = Object.values(database.dump("recruitmentNotifications"));
  assert.equal(notices.filter((item) => item.type === "assessment_submitted").length, 1);
});

test("a link reaches only its own assessment, and stops when cancelled or expired", async () => {
  await publish(questionnaire());
  await publish(questionnaire({ name: "QA test", position: "QA Tester", questions: [{ id: "z1", type: "written", text: "How do you report a defect?", marks: 5 }] }));
  for (const id of ["a1", "a2"]) assert.equal((await hr("POST", `/applications/${id}/assign`, {})).status, 200);
  const one = await linkFor("a1");
  const two = await linkFor("a2");
  assert.equal((await candidate("start", { token: two })).json.data.attempt.questions[0].text, "How do you report a defect?");
  assert.equal((await candidate("start", { token: one })).json.data.attempt.questions.length, 3);

  // Another application's secret, a made-up token and no token at all.
  for (const token of [`a2.${one.split(".")[1]}`, "a1.not-a-real-secret", `a9.${"x".repeat(43)}`, ""]) {
    const result = await candidate("open", { token });
    assert.equal(result.status, 404, token);
    assert.equal(result.json.code, "INVALID_LINK");
  }

  // A bad link never creates an assessment.
  assert.equal(stored("a3"), undefined);
  await hr("POST", "/applications/a1/cancel");
  assert.equal((await candidate("open", { token: one })).status, 404);
  assert.equal((await candidate("save", { token: one, answers: goodAnswers })).status, 404);
});

test("an expired link cannot be started until HR extends it", async () => {
  await publish(questionnaire());
  await hr("POST", "/applications/a1/assign", {});
  const token = await linkFor("a1");
  patch("a1", (record) => ({ ...record, expiresAt: past(60) }));
  assert.equal((await candidate("open", { token })).json.data.state, "expired");
  const refused = await candidate("start", { token });
  assert.equal(refused.status, 410);
  assert.equal((await hr("POST", "/applications/a1/extend", { days: 3 })).status, 200);
  assert.equal((await candidate("start", { token })).json.data.state, "in_progress");
});

test("when the time runs out the saved answers are submitted and nothing more is accepted", async () => {
  await publish(questionnaire());
  await hr("POST", "/applications/a1/assign", {});
  const token = await linkFor("a1");
  await candidate("start", { token });
  await candidate("save", { token, answers: { q1: { options: ["a"] } } });
  patch("a1", (record) => ({ ...record, attempts: [{ ...record.attempts[0], deadlineAt: past(120) }] }));

  const late = await candidate("save", { token, answers: goodAnswers });
  assert.equal(late.status, 409);
  const record = stored("a1");
  assert.equal(record.status, "Submitted");
  assert.equal(record.attempts[0].submittedBy, "time limit");
  assert.deepEqual(record.attempts[0].answers, { q1: { options: ["a"] } });
  assert.deepEqual(record.attempts[0].unanswered, [2, 3]);
  const view = (await candidate("open", { token })).json.data;
  assert.equal(view.state, "submitted");
  assert.equal(view.submittedByTimeLimit, true);
  assert.equal(Object.values(database.dump("recruitmentNotifications")).filter((item) => item.type === "assessment_submitted").length, 1);
});

test("required answers are enforced until the last seconds; the timer's own submission is then accepted", async () => {
  await publish(questionnaire());
  await hr("POST", "/applications/a1/assign", {});
  const token = await linkFor("a1");
  await candidate("start", { token });
  const early = await candidate("submit", { token, answers: { q1: { options: ["a"] } } });
  assert.equal(early.status, 400);
  assert.deepEqual(early.json.unanswered, [2, 3]);
  assert.equal(stored("a1").status, "In progress", "a refused submission changes nothing");
  patch("a1", (record) => ({ ...record, attempts: [{ ...record.attempts[0], deadlineAt: new Date(Date.now() + 1000).toISOString() }] }));
  const atZero = await candidate("submit", { token, answers: { q1: { options: ["a"] } } });
  assert.equal(atZero.status, 200);
  assert.equal(stored("a1").attempts[0].submittedBy, "time limit");
  assert.equal((await candidate("submit", { token, answers: goodAnswers })).status, 409, "no second submission");
});

test("another attempt needs HR, and the earlier one is kept unchanged", async () => {
  await publish(questionnaire());
  await hr("POST", "/applications/a1/assign", {});
  const token = await linkFor("a1");
  await candidate("start", { token });
  await candidate("submit", { token, answers: goodAnswers });
  assert.equal((await candidate("start", { token })).status, 409);
  assert.equal((await hr("POST", "/applications/a1/allow-attempt")).status, 200);
  const second = await candidate("start", { token });
  assert.equal(second.json.data.attempt.number, 2);
  assert.deepEqual(second.json.data.attempt.answers, {});
  assert.deepEqual(stored("a1").attempts[0].answers.q1, { options: ["a"] });
});

test("positions get their own questionnaire; editing one never changes what was assigned", async () => {
  const developer = await publish(questionnaire());
  await publish(questionnaire({ name: "Web general", position: "", questions: [{ id: "g1", type: "written", text: "Why this team?", marks: 1 }] }));
  await switchOn();
  await acknowledge("a1");
  await acknowledge("a2");
  assert.equal(stored("a1").questionnaireName, "Developer test");
  assert.equal(stored("a2").questionnaireName, "Web general");

  await hr("PUT", `/questionnaires/${developer.id}`, questionnaire({ questions: [{ id: "n1", type: "written", text: "New wording", marks: 1 }] }));
  await hr("POST", `/questionnaires/${developer.id}/publish`);
  assert.equal(stored("a1").questionnaireVersion, 1);
  assert.equal(stored("a1").content.questions.length, 3);
});

test("a position without a questionnaire is acknowledged without a link and HR is told", async () => {
  await switchOn();
  const result = await acknowledge("a3");
  assert.equal(result.json.data.status, "Sent", JSON.stringify(result.json));
  assert.equal(tokenIn(transport.sent[0]), undefined);
  assert.doesNotMatch(transport.sent[0].text, /\{\{|Your link/);
  assert.equal(database.dump("recruitmentAssessments").a3, undefined);
  const notices = Object.values(database.dump("recruitmentNotifications"));
  assert.ok(notices.some((item) => item.type === "assessment_needs_configuration"));
});

test("assessments are off until HR switches them on", async () => {
  await publish(questionnaire());
  await acknowledge("a1");
  assert.equal(tokenIn(transport.sent[0]), undefined);
  assert.deepEqual(database.dump("recruitmentAssessments"), {});
});

test("a failed send is retried with a working link and only one email arrives", async () => {
  await publish(questionnaire());
  await switchOn();
  transport.failWith = Object.assign(new Error("421 try again later"), { responseCode: 421 });
  const failed = await acknowledge("a1");
  assert.equal(failed.json.data.status, "Failed", JSON.stringify(failed.json));
  assert.equal(transport.sent.length, 0);
  transport.failWith = null;
  const retried = await acknowledge("a1");
  assert.equal(retried.json.data.status, "Sent", JSON.stringify(retried.json));
  assert.equal(transport.sent.length, 1);
  assert.equal((await candidate("open", { token: tokenIn(transport.sent[0]) })).json.data.state, "ready");
});

test("the invitation is sent once unless HR asks to send it again; earlier links keep working", async () => {
  await publish(questionnaire());
  await hr("POST", "/applications/a1/assign", {});
  const first = await hr("POST", "/applications/a1/invitation", {});
  assert.equal(first.json.data.result.status, "Sent", JSON.stringify(first.json));
  const repeat = await hr("POST", "/applications/a1/invitation", {});
  assert.equal(repeat.json.data.result.status, "Skipped");
  assert.equal(transport.sent.length, 1);
  const again = await hr("POST", "/applications/a1/invitation", { resend: true });
  assert.equal(again.json.data.result.status, "Sent", JSON.stringify(again.json));
  assert.equal(transport.sent.length, 2);
  for (const message of transport.sent) assert.equal((await candidate("open", { token: tokenIn(message) })).status, 200);
});

test("deleting an application removes its assessment", async () => {
  await publish(questionnaire());
  await hr("POST", "/applications/a1/assign", {});
  await store.remove("recruitmentApplications", "a1");
  assert.deepEqual(database.dump("recruitmentAssessments"), {});
});
