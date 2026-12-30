// The four official screening questionnaires, answered through candidates' private links, with
// voice notes on the CSR one. Every person and job is fictional; storage and the database are in
// memory; no email can be sent.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) {
  if (/^(SMTP_|IMAP_|RECRUITMENT_|MAIL_FROM|APP_URL|CLIENT_URL)/.test(name)) delete process.env[name];
}

// The wording HR supplied, kept here separately so the stored questionnaires are compared with it
// word for word.
const OFFICIAL = {
  developer: [
    "How many years of experience do you have in software or web development?",
    "Which programming languages and technologies are you familiar with?",
    "Do you have experience with HTML, CSS, JavaScript, React, or other frontend frameworks?",
    "Do you have experience with backend development, APIs, and databases?",
    "Are you familiar with Git and GitHub for version control?",
    "Please share your GitHub profile link and links to your previous projects or portfolio for review.",
    "Have you worked on any real-world software development projects? If yes, briefly describe them.",
    "Are you comfortable debugging technical issues and working independently?",
    "Are you comfortable working the required company shift?",
    "Do you have a reliable laptop and stable internet connection?",
  ],
  seo: [
    "How many years of experience do you have in SEO?",
    "Are you experienced in On-Page SEO, Off-Page SEO, and Technical SEO?",
    "Which SEO tools have you used (e.g., Ahrefs, SEMrush, Google Search Console, Google Analytics)?",
    "Do you have experience with keyword research and competitor analysis?",
    "Have you worked with WordPress or other CMS platforms?",
    "Do you have experience with link building and backlink analysis?",
    "Please share your SEO portfolio, previous projects, and website links you have worked on for review.",
    "Have you achieved any improvements in website rankings, organic traffic, or search visibility? If yes, briefly explain.",
    "Are you comfortable working the required company shift?",
    "Do you have a reliable laptop and stable internet connection?",
  ],
  video: [
    "How many years of experience do you have in video editing?",
    "Which video editing software are you familiar with (e.g., Adobe Premiere Pro, After Effects, DaVinci Resolve, CapCut)?",
    "Do you have experience editing promotional videos, social media content, and marketing videos?",
    "Are you familiar with transitions, color grading, sound editing, and motion graphics?",
    "Do you have experience creating videos for YouTube, Instagram, TikTok, or Facebook?",
    "Please share your video editing portfolio and links to your previous projects for review.",
    "Are you comfortable handling multiple projects and meeting deadlines?",
    "Are you comfortable working the required company shift?",
    "Do you have a reliable laptop and stable internet connection?",
  ],
  csr: [
    "Working Hours: Are you comfortable working from 5:30 PM to 3:30 AM SLT (10 hours, including a 1-hour break)?",
    "Camera Requirements: Are you comfortable keeping your Zoom camera turned on throughout your entire working shift?",
    "International Customer Experience: Do you have experience handling international or foreign customers? If yes, please mention how many years of experience you have.",
    "Customer Service/Sales Experience: Have you previously worked in customer service, sales, or a call center? If yes, kindly share your previous work experience through a 1–2 minute voice note.",
    "Communication Skills: Are you comfortable communicating with USA-based customers over the phone?",
    "Equipment and Internet: Do you have a desktop or laptop, a stable internet connection, and a headset?",
    "Availability: If selected, when would you be available to start?",
  ],
};
const CSR_INSTRUCTION = "Candidates may also submit a voice note answering the questions, if that is more convenient for them. Ensure responses are clear and audible.";

// ---- fictional world ----
const JOBS = {
  jdev: { title: "Developer", department: "Web Development" },
  jseo: { title: "SEO Executive", department: "SEO" },
  jvid: { title: "Video Editor", department: "Social Media" },
  jcsr: { title: "Customer Service Representative (CSR)", department: "CSR" },
};
const APPLICANTS = [["adev", "cdev", "Dana Developer", "jdev"], ["aseo", "cseo", "Sam Searcher", "jseo"], ["avid", "cvid", "Vera Video", "jvid"], ["acsr", "ccsr", "Cora Caller", "jcsr"]];
const seed = () => ({
  recruitmentJobs: Object.fromEntries(Object.entries(JOBS).map(([id, job]) => [id, { ...job, normalizedTitle: job.title.toLowerCase(), status: "Open", createdAt: "2026-01-01T00:00:00.000Z" }])),
  recruitmentCandidates: Object.fromEntries(APPLICANTS.map(([, candidateId, name]) => [candidateId, { name, email: `${candidateId}@example.test`, createdAt: "2026-01-01T00:00:00.000Z" }])),
  recruitmentApplications: Object.fromEntries(APPLICANTS.map(([id, candidateId, , jobId]) => [id, { candidateId, jobId, status: "Pending", source: "Email", appliedAt: "2026-11-20T00:00:00.000Z", createdAt: "2026-11-20T00:00:00.000Z" }])),
});

// ---- in-memory storage ----
const files = new Map();
const bucket = {
  file: (path) => ({
    save: async (bytes) => { files.set(path, Buffer.from(bytes)); },
    download: async () => { if (!files.has(path)) throw new Error("not found"); return [files.get(path)]; },
    delete: async () => { files.delete(path); },
  }),
};

const wav = (seconds, { rate = 8000 } = {}) => {
  const data = Buffer.alloc(Math.round(seconds * rate * 2));
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8);
  head.write("fmt ", 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
};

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

const installAll = (overrides = {}) => hr("POST", "/questionnaires/install-official", {
  items: [
    { key: "developer", department: "Web Development", position: "Developer" },
    { key: "seo", department: "SEO", position: "SEO Executive" },
    { key: "video", department: "Social Media", position: "Video Editor" },
    { key: "csr", department: "CSR", position: "Customer Service Representative (CSR)" },
  ].map((item) => ({ ...item, ...(overrides[item.key] || {}) })),
});
const linkFor = async (id) => (await hr("POST", `/applications/${id}/link`)).json.data.url.split("#t=")[1];
const begin = async (id) => {
  assert.equal((await hr("POST", `/applications/${id}/assign`, {})).status, 200);
  const token = await linkFor(id);
  const started = await candidate("start", { token });
  assert.equal(started.status, 200, JSON.stringify(started.json));
  return { token, view: started.json.data };
};

// A sensible answer for whatever way a question is answered.
const answerFor = (question) => ({
  short: { text: "4 years" },
  long: { text: "A clear, honest answer about my experience." },
  url: { text: "https://github.com/dana-fictional https://dana-fictional.example.test/portfolio" },
  yesno: { choice: "yes" },
  date: { text: "2027-01-10" },
}[question.type]);
const fullAnswers = (questions) => Object.fromEntries(questions.map((question) => [question.id, answerFor(question)]));

before(async () => {
  mock.module("nodemailer", { defaultExport: { createTransport: () => ({ async sendMail() { throw new Error("no email may be sent"); }, async verify() { return true; }, close() {} }) } });
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  ({ createFakeFirestore: createFake } = await import("./support/fakeFirestore.js"));
  database = createFake(seed());
  const store = createRecruitmentFirestoreService({ database: new Proxy({}, { get: (_, key) => database[key] }), bucket });
  const auth = (req, _res, next) => { req.user = { uid: "hr-uid", id: "hr-1", name: "Helen HR", role: "HR", status: "Active" }; next(); };
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, { defaultExport: auth, namedExports: { verifyToken: auth } });
  const open = (_q, _s, next) => next();
  mock.module(new URL("../middleware/rateLimitMiddleware.js", import.meta.url).href, { namedExports: { createRateLimit: () => open, emailRateLimit: open, aiScreeningRateLimit: open, connectionTestRateLimit: open, syncRateLimit: open } });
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
beforeEach(() => { database = createFake(seed()); files.clear(); });

test("all 36 official questions are stored word for word, in four separate questionnaires", async () => {
  const installed = await installAll();
  assert.equal(installed.status, 200, JSON.stringify(installed.json));
  assert.deepEqual(installed.json.data.map((item) => item.status), ["Added", "Added", "Added", "Added"]);

  const all = (await hr("GET", "/")).json.data.questionnaires;
  assert.equal(all.length, 4);
  const byName = Object.fromEntries(all.map((item) => [item.name.split(" ")[0], item]));
  const wanted = { Developer: "developer", SEO: "seo", Video: "video", Customer: "csr" };
  let total = 0;
  for (const [prefix, key] of Object.entries(wanted)) {
    const stored = byName[prefix];
    assert.deepEqual(stored.questions.map((question) => question.text), OFFICIAL[key], `${key} wording`);
    assert.equal(stored.state, "Published");
    assert.equal(stored.passRule.type, "none");
    assert.equal(stored.timeLimitMinutes, null);
    assert.ok(stored.questions.every((question) => question.marks === 0), "screening questions carry no marks");
    total += stored.questions.length;
  }
  assert.deepEqual([10, 10, 9, 7], [byName.Developer, byName.SEO, byName.Video, byName.Customer].map((item) => item.questions.length));
  assert.equal(total, 36);
  assert.equal(byName.Customer.instructions, CSR_INSTRUCTION);
  assert.ok(byName.Customer.questions.every((question) => question.audio === true), "every CSR question accepts a voice note");
  assert.ok(byName.Developer.questions.every((question) => !question.audio));
  assert.deepEqual(byName.Customer.questions.map((question) => question.type), ["yesno", "yesno", "long", "long", "yesno", "yesno", "date"]);
  assert.deepEqual(byName.Developer.questions.filter((question) => question.type === "url").map((question) => question.text), [OFFICIAL.developer[5]]);

  // Adding them twice changes nothing.
  const again = await installAll();
  assert.deepEqual(again.json.data.map((item) => item.status), ["Already added", "Already added", "Already added", "Already added"]);
  assert.equal((await hr("GET", "/")).json.data.questionnaires.length, 4);
});

test("each applicant is given the questionnaire of the position applied for, and no other", async () => {
  await installAll();
  for (const [id, , , jobId] of APPLICANTS) {
    await hr("POST", `/applications/${id}/assign`, {});
    const record = database.dump("recruitmentAssessments")[id];
    const key = { jdev: "developer", jseo: "seo", jvid: "video", jcsr: "csr" }[jobId];
    assert.deepEqual(record.content.questions.map((question) => question.text), OFFICIAL[key], `${id} got the wrong questions`);
    assert.equal(record.position, JOBS[jobId].title);
  }
  // The four assessments are four different questionnaires.
  assert.equal(new Set(Object.values(database.dump("recruitmentAssessments")).map((record) => record.questionnaireId)).size, 4);
});

test("a questionnaire for another position is never offered, even in the same department", async () => {
  await installAll({ developer: { department: "Web Development", position: "Developer" } });
  database.put("recruitmentJobs", "jqa", { title: "QA Tester", normalizedTitle: "qa tester", department: "Web Development", status: "Open" });
  database.put("recruitmentCandidates", "cqa", { name: "Quinn Tester", email: "cqa@example.test" });
  database.put("recruitmentApplications", "aqa", { candidateId: "cqa", jobId: "jqa", status: "Pending", appliedAt: "2026-11-20T00:00:00.000Z" });
  const refused = await hr("POST", "/applications/aqa/assign", {});
  assert.notEqual(refused.status, 200, "no Developer questions for a QA Tester");
  assert.equal(database.dump("recruitmentAssessments").aqa, undefined);
});

test("Developer: answers are saved, survive a refresh, links are checked, and HR reviews", async () => {
  await installAll();
  const { token, view } = await begin("adev");
  const questions = view.attempt.questions;
  assert.equal(questions.length, 10);
  assert.ok(questions.every((question) => question.correct === undefined && !("marks" in question && question.marks > 0)));

  await candidate("save", { token, answers: { [questions[0].id]: { text: "4 years" }, [questions[2].id]: { choice: "yes", text: "React and Vue" } } });
  const reopened = await candidate("open", { token });
  assert.deepEqual(reopened.json.data.attempt.answers[questions[2].id], { choice: "yes", text: "React and Vue" });
  assert.equal(reopened.json.data.attempt.answers[questions[0].id].text, "4 years");

  // Required answers are enforced; the optional portfolio question may stay empty.
  const incomplete = await candidate("submit", { token, answers: { [questions[0].id]: { text: "4 years" } } });
  assert.equal(incomplete.status, 400);
  assert.deepEqual(incomplete.json.unanswered, [2, 3, 4, 5, 7, 8, 9, 10]);
  // The refused submission still kept what was sent with it.
  assert.equal((await candidate("submit", { token, answers: { [questions[0].id]: { text: "4 years" }, [questions[1].id]: { text: "JavaScript and Python" } } })).status, 400);
  assert.equal((await candidate("open", { token })).json.data.attempt.answers[questions[1].id].text, "JavaScript and Python");

  // Something that is not a web address is refused, with a clear message.
  const wrong = { ...fullAnswers(questions), [questions[5].id]: { text: "javascript:alert(1)" } };
  const badLink = await candidate("submit", { token, answers: wrong });
  assert.equal(badLink.status, 400);
  assert.match(badLink.json.message, /web address/);
  assert.deepEqual(badLink.json.unanswered, [6]);

  const done = await candidate("submit", { token, answers: fullAnswers(questions) });
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.equal(done.json.data.state, "submitted");
  assert.equal((await candidate("save", { token, answers: {} })).status, 409, "no changes after submitting");

  const detail = (await hr("GET", "/applications/adev")).json.data;
  assert.equal(detail.stage, "HR Review Pending");
  assert.equal(detail.applicationStatus, "Pending", "nothing is decided by the answers");
  assert.equal(detail.assessment.grade.max, 0);
  assert.equal(detail.assessment.writtenReview, "Pending");
  const attempt = detail.assessment.attempts[0];
  assert.equal(attempt.answers[questions[5].id].text, "https://github.com/dana-fictional https://dana-fictional.example.test/portfolio");

  // HR records the review; the application still moves only when HR moves it.
  const reviewed = await hr("PUT", "/applications/adev/review", { comment: "Good portfolio", result: "Passed" });
  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.json.data.stage, "Assessment Reviewed");
  assert.equal(reviewed.json.data.applicationStatus, "Pending");
});

for (const [key, id, count] of [["seo", "aseo", 10], ["video", "avid", 9]]) {
  test(`${key}: the questionnaire is answered, submitted and reviewed`, async () => {
    await installAll();
    const { token, view } = await begin(id);
    const questions = view.attempt.questions;
    assert.deepEqual(questions.map((question) => question.text), OFFICIAL[key]);
    assert.equal(questions.length, count);
    // Optional links may be left out.
    const answers = fullAnswers(questions);
    for (const question of questions.filter((item) => item.type === "url")) delete answers[question.id];
    assert.equal((await candidate("submit", { token, answers })).status, 200);
    const detail = (await hr("GET", `/applications/${id}`)).json.data;
    assert.equal(detail.stage, "HR Review Pending");
    assert.equal(detail.assessment.attempts[0].submittedBy, "candidate");
    assert.equal((await hr("PUT", `/applications/${id}/review`, { result: "On hold" })).json.data.stage, "Assessment Reviewed");
  });
}

test("CSR: a voice note is checked, stored privately, played by HR and counts as an answer", async () => {
  await installAll();
  const { token, view } = await begin("acsr");
  const questions = view.attempt.questions;
  assert.equal(view.instructions, CSR_INSTRUCTION);
  assert.ok(questions.every((question) => question.audio === true));
  const upload = (questionId, bytes, extra = {}) => candidate("audio", { token, questionId, fileName: "my voice.wav", fileBase64: bytes.toString("base64"), durationSeconds: 60, ...extra });

  const good = wav(6);
  const stored = await upload(questions[3].id, good);
  assert.equal(stored.status, 200, JSON.stringify(stored.json));
  const noted = stored.json.data.attempt.audio[questions[3].id];
  assert.equal(noted.contentType, "audio/wav");
  assert.equal(noted.durationSeconds, 6);
  assert.equal(noted.size, good.length);
  // The candidate is never told where it is stored.
  assert.ok(!JSON.stringify(stored.json).includes("assessment-audio"));
  assert.equal(files.size, 1);
  assert.match([...files.keys()][0], /^assessment-audio\//);

  // Refused: not a recording, empty, too long (measured from the WAV itself), too big, wrong question.
  assert.match((await upload(questions[3].id, Buffer.from("%PDF-1.4 this is a document, not audio ".repeat(60)))).json.message, /not a recording/);
  assert.equal((await upload(questions[3].id, Buffer.alloc(10))).status, 400);
  const tooLong = await upload(questions[3].id, wav(200), { durationSeconds: 30 });
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.json.message, /longer than 3 minutes/);
  assert.match((await upload(questions[3].id, wav(1))).json.message, /shorter than 3 seconds/);
  assert.equal((await upload(questions[3].id, Buffer.concat([wav(2), Buffer.alloc(5.2 * 1024 * 1024)]))).status, 400);
  assert.equal((await upload("nope", good)).status, 400);
  assert.equal((await candidate("audio", { token: `acsr.${"A".repeat(43)}`, questionId: questions[3].id, fileBase64: good.toString("base64"), durationSeconds: 6 })).status, 404);
  assert.equal(files.size, 1, "refused uploads leave nothing behind");

  // A new recording replaces the old one and deletes its file.
  const second = wav(8);
  assert.equal((await upload(questions[3].id, second)).status, 200);
  assert.equal(files.size, 1);
  // The answer survives a refresh.
  assert.equal((await candidate("open", { token })).json.data.attempt.audio[questions[3].id].durationSeconds, 8);

  // The voice note answers question 4 and the rest are typed: only question 4 may be left empty.
  const typed = fullAnswers(questions);
  delete typed[questions[3].id];
  const submitted = await candidate("submit", { token, answers: typed });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.json));
  assert.equal((await upload(questions[3].id, good)).status, 409, "no uploads after submitting");

  // HR plays it from the signed-in route, byte for byte.
  const detail = (await hr("GET", "/applications/acsr")).json.data;
  const meta = detail.assessment.attempts[0].audio[questions[3].id];
  assert.equal(meta.fileName, "my voice.wav");
  assert.ok(!JSON.stringify(detail).includes("assessment-audio"));
  const response = await fetch(`${baseUrl}/api/recruitment/assessments/applications/acsr/audio/1/${questions[3].id}`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "audio/wav");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(second));
  assert.equal((await fetch(`${baseUrl}/api/recruitment/assessments/applications/acsr/audio/1/q_missing`)).status, 404);
  assert.equal(detail.stage, "HR Review Pending");
  assert.equal(detail.applicationStatus, "Pending");
});

test("CSR: a voice note can be removed, and an answer can be only a voice note", async () => {
  await installAll();
  const { token, view } = await begin("acsr");
  const questions = view.attempt.questions;
  const bytes = wav(5);
  for (const question of questions) {
    assert.equal((await candidate("audio", { token, questionId: question.id, fileBase64: bytes.toString("base64"), durationSeconds: 5 })).status, 200);
  }
  assert.equal(files.size, 7);
  const removed = await candidate("audio/remove", { token, questionId: questions[0].id });
  assert.equal(removed.status, 200);
  assert.equal(files.size, 6);
  assert.equal(removed.json.data.attempt.audio[questions[0].id], undefined);
  // Question 1 now has neither text nor a recording; the other six are answered by voice alone.
  const refused = await candidate("submit", { token, answers: {} });
  assert.equal(refused.status, 400);
  assert.deepEqual(refused.json.unanswered, [1]);
  assert.equal((await candidate("submit", { token, answers: { [questions[0].id]: { choice: "yes" } } })).status, 200);
});

test("a question without a voice note option refuses recordings; deleting the application removes them", async () => {
  await installAll();
  const developer = await begin("adev");
  const refused = await candidate("audio", { token: developer.token, questionId: developer.view.attempt.questions[1].id, fileBase64: wav(5).toString("base64"), durationSeconds: 5 });
  assert.equal(refused.status, 400);
  assert.match(refused.json.message, /does not take a voice note/);

  const csr = await begin("acsr");
  await candidate("audio", { token: csr.token, questionId: csr.view.attempt.questions[0].id, fileBase64: wav(5).toString("base64"), durationSeconds: 5 });
  assert.equal(files.size, 1);
  const { recruitmentFirestore } = await import("../services/recruitmentFirebaseService.js");
  await recruitmentFirestore.assessments.removeForApplication("acsr");
  assert.equal(files.size, 0);
});

test("an unknown official questionnaire is not added, and the overview suggests the real job titles", async () => {
  const unknown = await hr("POST", "/questionnaires/install-official", { items: [{ key: "hacker", department: "SEO", position: "x" }] });
  assert.equal(unknown.json.data[0].status, "Not added");
  const overview = (await hr("GET", "/")).json.data;
  assert.deepEqual(overview.official.map((item) => item.key), ["developer", "seo", "video", "csr"]);
  // The suggested position follows the jobs that really exist.
  assert.deepEqual(overview.official.map((item) => item.suggested.position), ["Developer", "SEO Executive", "Video Editor", "Customer Service Representative (CSR)"]);
  assert.ok(overview.official.every((item) => item.suggested.fromJob && item.installed === null));
});

test("the suggested position prefers the executive role over the team lead, and lists the other matches", async () => {
  const { describeOfficial } = await import("../services/officialQuestionnaires.js");
  const jobs = ["Customer Service & Sales Team Lead", "Social Media Coordinator", "Full-Stack Web Developer", "Web Development -Team Leader", "SEO Executive", "Customer Service & Sales Executive", "Developer"]
    .map((title) => ({ title }));
  const [developer, seo, video, csr] = describeOfficial([], jobs).map((item) => item.suggested);
  assert.equal(developer.position, "Developer");
  assert.deepEqual(developer.alternatives.slice(0, 1), ["Full-Stack Web Developer"]);
  assert.equal(seo.position, "SEO Executive");
  assert.equal(csr.position, "Customer Service & Sales Executive");
  assert.deepEqual(csr.alternatives, ["Customer Service & Sales Team Lead"]);
  assert.equal(csr.jobsWithoutDepartment, true);
  // No Video Editor job exists, so the panel says so instead of guessing a real job.
  assert.equal(video.fromJob, false);
  assert.equal(video.position, "Video Editor");
});
