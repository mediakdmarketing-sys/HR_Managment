// Draft screening questionnaires for the other job positions, and HR's control over every one of
// them. Every person and job is fictional; the database is in memory; no email can be sent.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) {
  if (/^(SMTP_|IMAP_|RECRUITMENT_|MAIL_FROM|APP_URL|CLIENT_URL)/.test(name)) delete process.env[name];
}

const { PROPOSED_QUESTIONNAIRES } = await import("../services/proposedQuestionnaires.js");
const { validateQuestionnaire, publishProblems } = await import("../utils/assessmentRules.js");

// The job titles that exist in the live HRMS (titles only; nothing else is copied).
const TITLES = [
  "Digital Marketing Manager / Team Lead", "SEO Executive", "Associate Software Engineer", "UI/UX & Web Designer", "HR Executive",
  "Full-Stack Web Developer", "Frontend Web Developer", "WordPress Web Developer", "WordPress Web Developer - Lead",
  "Developer & Automation Specialist", "Social Media Coordinator", "Customer Service & Sales Team Lead", "Senior Software Engineer",
  "Junior Web Developer – TEST", "Data Entry & Reporting Executive", "Web Development -Team Leader", "Junior Software Developer",
  "Customer Service & Sales Executive",
];
const COUNTS = {
  "digital-marketing-manager": 12, "associate-software-engineer": 12, "ui-ux-web-designer": 12, "hr-executive": 12,
  "full-stack-web-developer": 13, "frontend-web-developer": 11, "wordpress-web-developer": 12, "wordpress-web-developer-lead": 14,
  "developer-automation-specialist": 13, "social-media-coordinator": 13, "customer-service-sales-team-lead": 11,
  "senior-software-engineer": 13, "data-entry-reporting-executive": 11, "web-development-team-leader": 14, "junior-software-developer": 9,
};

test("there is one questionnaire for each remaining job, written for that job", () => {
  assert.equal(PROPOSED_QUESTIONNAIRES.length, 15);
  assert.deepEqual(Object.fromEntries(PROPOSED_QUESTIONNAIRES.map((item) => [item.key, item.questions.length])), COUNTS);
  assert.equal(new Set(PROPOSED_QUESTIONNAIRES.map((item) => item.key)).size, 15);
  // Each one is for a job that really exists, and none is for a job the original four already cover.
  for (const item of PROPOSED_QUESTIONNAIRES) {
    assert.ok(TITLES.includes(item.title), `${item.title} is a live job title`);
    assert.ok(!["SEO Executive", "Customer Service & Sales Executive"].includes(item.title), `${item.title} keeps its official questionnaire`);
  }
  // The remaining two live jobs are the ones the official questionnaires cover, plus a test job.
  const covered = TITLES.filter((title) => !PROPOSED_QUESTIONNAIRES.some((item) => item.title === title));
  assert.deepEqual(covered, ["SEO Executive", "Junior Web Developer – TEST", "Customer Service & Sales Executive"]);
});

test("every proposed questionnaire is valid, publishable and decides nothing by itself", () => {
  for (const item of PROPOSED_QUESTIONNAIRES) {
    const content = validateQuestionnaire({
      name: `${item.title} screening questionnaire`, department: item.department, position: item.title, instructions: item.instructions || "",
      timeLimitMinutes: null, maxAttempts: 1, passRule: { type: "none", value: null },
      questions: item.questions.map((question) => ({ ...question, marks: 0 })),
    }).content;
    assert.deepEqual(publishProblems(content), [], item.key);
    assert.ok(content.questions.every((question) => ["short", "long", "url", "yesno", "date"].includes(question.type)), `${item.key}: read by HR, never marked`);
    assert.equal(content.passRule.type, "none");
    assert.ok(content.questions.some((question) => question.required), item.key);
  }
});

test("the questions are not copied from job to job", () => {
  const seen = new Map();
  for (const item of PROPOSED_QUESTIONNAIRES) {
    assert.equal(new Set(item.questions.map((question) => question.text)).size, item.questions.length, `${item.key}: no repeated question`);
    for (const question of item.questions) seen.set(question.text, [...(seen.get(question.text) || []), item.key]);
  }
  // Only the practical questions every remote role shares (schedule, start date, portfolio links) may repeat.
  const shared = [...seen].filter(([, keys]) => keys.length > 1).map(([text]) => text);
  for (const text of shared) assert.match(text, /5:30 PM|start|GitHub|portfolio|share/i, `unexpected repeat: ${text}`);
  // Each questionnaire has a good number of questions that appear in no other one.
  for (const item of PROPOSED_QUESTIONNAIRES) {
    assert.ok(item.questions.filter((question) => seen.get(question.text).length === 1).length >= item.questions.length - 3, `${item.key} is mostly its own`);
  }
  // A job that depends on a voice note or a portfolio asks for it.
  assert.ok(PROPOSED_QUESTIONNAIRES.find((item) => item.key === "ui-ux-web-designer").questions.some((question) => question.type === "url" && question.required));
  assert.ok(PROPOSED_QUESTIONNAIRES.find((item) => item.key === "customer-service-sales-team-lead").questions.some((question) => question.audio));
});

test("a job whose posting says nothing is flagged for HR, with its assumption stated", () => {
  const flagged = PROPOSED_QUESTIONNAIRES.filter((item) => item.needsHr).map((item) => item.title);
  assert.deepEqual(flagged, ["Junior Software Developer"]);
  assert.match(PROPOSED_QUESTIONNAIRES.find((item) => item.needsHr).review.join(" "), /Assumption/);
});

// ---- the HR screens, against an in-memory database ----
let database;
let createFake;
let server;
let baseUrl;
const call = async (method, path, body) => {
  const response = await fetch(`${baseUrl}${path}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, json: await response.json() };
};
const hr = (method, path, body) => call(method, `/api/recruitment/assessments${path}`, body);
const candidate = (action, body) => call("POST", `/api/assessment/${action}`, body);

const seed = () => ({
  recruitmentJobs: Object.fromEntries(TITLES.map((title, index) => [`j${index}`, { title, department: "", normalizedTitle: title.toLowerCase(), status: "Open", createdAt: "2026-01-01T00:00:00.000Z" }])),
  recruitmentCandidates: { c1: { name: "Dana Fictional", email: "dana@example.test", createdAt: "2026-01-01T00:00:00.000Z" } },
  recruitmentApplications: { a1: { candidateId: "c1", jobId: `j${TITLES.indexOf("Full-Stack Web Developer")}`, status: "Pending", source: "Email", appliedAt: "2026-11-20T00:00:00.000Z", createdAt: "2026-11-20T00:00:00.000Z" } },
});

before(async () => {
  mock.module("nodemailer", { defaultExport: { createTransport: () => ({ async sendMail() { throw new Error("no email may be sent"); }, async verify() { return true; }, close() {} }) } });
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  ({ createFakeFirestore: createFake } = await import("./support/fakeFirestore.js"));
  database = createFake(seed());
  const bucket = { file: () => ({ save: async () => {}, download: async () => [Buffer.alloc(0)], delete: async () => {} }) };
  const store = createRecruitmentFirestoreService({ database: new Proxy({}, { get: (_, key) => database[key] }), bucket });
  const auth = (req, _res, next) => { req.user = { uid: "hr-uid", id: "hr-1", name: "Helen HR", role: "HR", status: "Active" }; next(); };
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, { defaultExport: auth, namedExports: { verifyToken: auth } });
  const open = (_q, _s, next) => next();
  mock.module(new URL("../middleware/rateLimitMiddleware.js", import.meta.url).href, { namedExports: { createRateLimit: () => open, emailRateLimit: open, aiScreeningRateLimit: open, connectionTestRateLimit: open } });
  mock.module(new URL("../services/auditService.js", import.meta.url).href, {
    namedExports: { auditSafe: (value) => JSON.parse(JSON.stringify(value)), writeAuditEntry: async () => true, logAudit: async () => true },
  });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore: store } });
  const { default: assessment } = await import("../routes/assessment.route.js");
  const { default: assessmentAdmin } = await import("../routes/assessmentAdmin.route.js");
  const express = (await import("express")).default;
  const app = express();
  app.use("/api/assessment", assessment);
  app.use(express.json({ limit: "8mb" }));
  app.use("/api/recruitment/assessments", assessmentAdmin);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => { database = createFake(seed()); });

const everything = () => PROPOSED_QUESTIONNAIRES.map((item) => ({ key: item.key, department: item.department, position: item.title }));
const nameOf = (key) => `${PROPOSED_QUESTIONNAIRES.find((item) => item.key === key).title} screening questionnaire`;
const draftOf = async (key) => {
  const added = (await hr("POST", "/questionnaires/install-proposed", { items: [{ key, department: PROPOSED_QUESTIONNAIRES.find((item) => item.key === key).department, position: PROPOSED_QUESTIONNAIRES.find((item) => item.key === key).title }] })).json.data[0];
  assert.equal(added.status, "Added as a draft", JSON.stringify(added));
  return (await hr("GET", `/questionnaires/${added.id}`)).json.data;
};

test("adding the proposals saves drafts only: nothing is published, assigned or sent", async () => {
  const before = (await hr("GET", "/")).json.data;
  assert.equal(before.proposed.length, 15);
  assert.ok(before.proposed.every((item) => item.installed === null && item.jobFound));

  const added = await hr("POST", "/questionnaires/install-proposed", { items: everything() });
  assert.equal(added.status, 200, JSON.stringify(added.json));
  assert.ok(added.json.data.every((item) => item.status === "Added as a draft"));

  const after = (await hr("GET", "/")).json.data;
  assert.equal(after.questionnaires.length, 15);
  assert.ok(after.questionnaires.every((item) => item.state === "Draft" && item.publishedVersion === 0));
  assert.deepEqual(database.dump("recruitmentQuestionnaireVersions") || {}, {});
  assert.deepEqual(database.dump("recruitmentAssessments") || {}, {});
  // The applicant for a job that now has a draft still has no questionnaire to receive.
  const assign = await hr("POST", "/applications/a1/assign", {});
  assert.notEqual(assign.status, 200);
  for (const item of after.proposed) assert.equal(item.installed.state, "Draft");
  // Adding again changes nothing, and a made-up key is refused.
  const again = await hr("POST", "/questionnaires/install-proposed", { items: [...everything(), { key: "made-up", department: "SEO", position: "x" }] });
  assert.equal(again.json.data.filter((item) => item.status === "Already added").length, 15);
  assert.equal(again.json.data.at(-1).status, "Not added");
  assert.equal((await hr("GET", "/")).json.data.questionnaires.length, 15);
});

test("the proposals do not touch the official four", async () => {
  await hr("POST", "/questionnaires/install-official", { items: [{ key: "seo", department: "SEO", position: "SEO Executive" }] });
  await hr("POST", "/questionnaires/install-proposed", { items: everything() });
  const rows = (await hr("GET", "/")).json.data.questionnaires;
  const seo = rows.find((item) => item.name.startsWith("SEO Executive screening"));
  assert.equal(seo.state, "Published");
  assert.equal(seo.questions.length, 10);
  assert.equal(rows.length, 16);
});

test("HR can change every part of a questionnaire: wording, type, required, order, add and delete", async () => {
  const item = await draftOf("frontend-web-developer");
  const [first, second, third] = item.questions;
  const edited = await hr("PUT", `/questionnaires/${item.id}`, {
    ...item,
    name: "Frontend screening (edited)",
    questions: [
      { ...third, text: "Reworded: which CSS framework do you prefer and why?" },
      { ...first, type: "long", required: false, text: "Reworded years of experience?" },
      { id: "q_new1", type: "yesno", text: "A new question HR added?", required: true, marks: 0 },
      { ...second, audio: true },
      ...item.questions.slice(3, 6),
    ],
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.json));
  const saved = edited.json.data;
  assert.equal(saved.name, "Frontend screening (edited)");
  assert.equal(saved.questions.length, 7);
  assert.equal(saved.questions[0].text, "Reworded: which CSS framework do you prefer and why?");
  assert.equal(saved.questions[1].type, "long");
  assert.equal(saved.questions[1].required, false);
  assert.equal(saved.questions[2].text, "A new question HR added?");
  assert.equal(saved.questions[3].audio, true);
  assert.equal(saved.state, "Draft");
  // The whole draft can be deleted again.
  assert.equal((await hr("DELETE", `/questionnaires/${item.id}`)).status, 200);
  assert.equal((await hr("GET", "/")).json.data.questionnaires.length, 0);
});

test("publishing, changing the job or department, unpublishing and switching on; submitted answers are kept", async () => {
  const item = await draftOf("full-stack-web-developer");
  const published = (await hr("POST", `/questionnaires/${item.id}/publish`)).json.data;
  assert.equal(published.state, "Published");
  // The job gets its department, so the applicant now resolves to this questionnaire.
  await database.collection("recruitmentJobs").doc(`j${TITLES.indexOf("Full-Stack Web Developer")}`).set({ department: "Web Development" }, { merge: true });
  assert.equal((await hr("POST", "/applications/a1/assign", {})).status, 200);
  const token = (await hr("POST", "/applications/a1/link")).json.data.url.split("#t=")[1];
  const started = await candidate("start", { token });
  assert.equal(started.status, 200, JSON.stringify(started.json));
  const firstQuestion = started.json.data.attempt.questions[0];
  await candidate("save", { token, answers: { [firstQuestion.id]: { text: "6 years" } } });

  // HR rewords a question, moves the questionnaire to another position, and publishes a second version.
  const changed = await hr("PUT", `/questionnaires/${item.id}`, {
    ...published,
    department: "GHL CRM",
    position: "Developer & Automation Specialist",
    questions: published.questions.map((question, index) => (index === 0 ? { ...question, text: "Reworded after the candidate started" } : question)),
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.json));
  assert.equal(changed.json.data.department, "GHL CRM");
  assert.equal(changed.json.data.position, "Developer & Automation Specialist");
  const v2 = (await hr("POST", `/questionnaires/${item.id}/publish`)).json.data;
  assert.equal(v2.publishedVersion, 2);

  // The candidate who already started keeps the wording and the answer given.
  const resumed = await candidate("start", { token });
  assert.equal(resumed.status, 200);
  assert.equal(resumed.json.data.attempt.questions[0].text, published.questions[0].text);
  assert.equal(resumed.json.data.attempt.answers[firstQuestion.id].text, "6 years");

  // A second questionnaire cannot take the same live position.
  const other = await draftOf("developer-automation-specialist");
  const clash = await hr("POST", `/questionnaires/${other.id}/publish`);
  assert.equal(clash.status, 409);

  // Unpublish, then switch on again; the version is not renumbered.
  const off = (await hr("POST", `/questionnaires/${item.id}/archive`)).json.data;
  assert.equal(off.state, "Archived");
  assert.equal((await hr("POST", `/questionnaires/${other.id}/publish`)).status, 200, "its position is free once the first is unpublished");
  const blocked = await hr("POST", `/questionnaires/${item.id}/restore`);
  assert.equal(blocked.status, 409, "the position is now taken by the other one");
  await hr("POST", `/questionnaires/${other.id}/archive`);
  const on = (await hr("POST", `/questionnaires/${item.id}/restore`)).json.data;
  assert.equal(on.state, "Published");
  assert.equal(on.publishedVersion, 2);
  assert.equal((await hr("POST", `/questionnaires/${other.id}/restore`)).status, 409);
  // A never-published draft cannot be "switched on".
  const fresh = await draftOf("hr-executive");
  assert.equal((await hr("POST", `/questionnaires/${fresh.id}/restore`)).status, 409);
});

test("a live questionnaire cannot be moved onto a position another live one holds", async () => {
  const one = await draftOf("senior-software-engineer");
  const two = await draftOf("associate-software-engineer");
  await hr("POST", `/questionnaires/${one.id}/publish`);
  const published = (await hr("POST", `/questionnaires/${two.id}/publish`)).json.data;
  const move = await hr("PUT", `/questionnaires/${two.id}`, { ...published, position: "Senior Software Engineer" });
  assert.equal(move.status, 409);
  const unchanged = (await hr("GET", `/questionnaires/${two.id}`)).json.data;
  assert.equal(unchanged.position, "Associate Software Engineer");
});
