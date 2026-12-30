// HR's CV review decision (the application's status) and interview eligibility per job
// application, through the real recruitment routes. Firestore is in memory, the AI provider and
// email are fakes. Fictional data only; nothing leaves this machine.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, mock, test } from "node:test";
import express from "express";
import { createFakeFirestore } from "./support/fakeFirestore.js";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) if (/^(SMTP_|IMAP_|GHL_|WHATSAPP_|GROQ_|GEMINI_|MAIL_FROM|RECRUITMENT_|K_SERVICE|FUNCTION)/.test(name)) delete process.env[name];
process.env.RECRUITMENT_CREDENTIALS_KEY = randomBytes(32).toString("base64");

const mail = { sent: [] };
const LINKS = [1, 2, 3, 4, 5].map((n) => `https://meet.example.test/room-${n}`);
const HR = { uid: "u1", id: "hr-1", name: "Harini HR", role: "HR" };
const CREATED = "2026-11-01T00:00:00.000Z";

// One fictional candidate who applied for two jobs: the Developer interview is already done, the
// Analyst application is shortlisted.
const seed = () => ({
  recruitmentJobs: { dev: { title: "Software Developer", status: "Open" }, data: { title: "Data Analyst", status: "Open" } },
  recruitmentCandidates: { sam: { name: "Sam Fictional", email: "sam@example.test", status: "New", createdAt: CREATED, resumeId: "cv1" } },
  recruitmentResumes: { cv1: { candidateId: "sam", applicationId: "sam-data", attachmentId: "file1", extractedText: "Sam Fictional. Skills: SQL, React.", createdAt: CREATED } },
  recruitmentAttachments: { file1: { candidateId: "sam", fileName: "sam-cv.txt", extension: ".txt", size: 40, createdAt: CREATED } },
  recruitmentApplications: {
    "sam-dev": { candidateId: "sam", jobId: "dev", status: "Interview", createdAt: CREATED, appliedAt: CREATED },
    "sam-data": { candidateId: "sam", jobId: "data", status: "Shortlisted", createdAt: "2026-11-02T00:00:00.000Z", appliedAt: "2026-11-02T00:00:00.000Z" },
  },
  recruitmentAiResults: {
    ai1: { candidateId: "sam", jobId: "dev", status: "Completed", analyzedAt: CREATED, result: { overallSummary: "Reads data well.", jobMatches: [{ jobTitle: "Data Analyst", matchScore: 71, recommendation: "Consider" }, { jobTitle: "Software Developer", matchScore: 80, recommendation: "Recommended" }] } },
  },
  recruitmentInterviews: { done: { candidateId: "sam", applicationId: "sam-dev", jobId: "dev", status: "Completed", scheduledAt: "2026-11-20T13:30:00.000Z", title: "Developer interview" } },
});

let database;
let httpServer;
let baseUrl;
const call = async (method, path, body) => {
  const response = await fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, json: await response.json() };
};
const review = async (id = "sam") => (await call("GET", `/candidates/${id}/hr-review`)).json.data;
const of = (data, applicationId) => data.applications.find((row) => row.applicationId === applicationId);
const codes = (data, applicationId) => of(data, applicationId).scheduling.reasons.map((reason) => reason.code);
const decide = (applicationId, status, expectedStatus) => call("PUT", `/applications/${applicationId}/status`, { status, expectedStatus });
const stored = (applicationId) => database.dump("recruitmentApplications")[applicationId];
const interviews = () => Object.entries(database.dump("recruitmentInterviews")).map(([id, row]) => ({ id, ...row }));
const configure = async () => assert.equal((await call("PUT", "/interviews/auto-schedule/settings", { mode: "automatic", workDays: [1, 2, 3, 4, 5, 6], windowStart: "19:00", windowEnd: "21:00", timeZone: "Asia/Colombo", durationMinutes: 15, gapMinutes: 10, dailyCapacity: 5, blockedDates: [], links: LINKS.map((url, n) => ({ id: `l${n + 1}`, platform: "Custom Call Link", label: "", url, enabled: true })), autoPlatform: "Custom Call Link", instructions: "" })).status, 200);
const run = async () => (await call("POST", "/interviews/auto-schedule/run")).json.data;

before(async () => {
  mock.module("nodemailer", { defaultExport: { createTransport: () => ({ sendMail: async (message) => { mail.sent.push(message); return { messageId: "x" }; }, verify: async () => true, close() {} }) } });
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  database = createFakeFirestore(seed());
  const proxy = new Proxy({}, { get: (_, key) => database[key] });
  const recruitmentFirestore = createRecruitmentFirestoreService({ database: proxy, bucket: {} });
  const auth = (req, _res, next) => { req.user = HR; next(); };
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, { defaultExport: auth, namedExports: { verifyToken: auth } });
  mock.module(new URL("../middleware/rateLimitMiddleware.js", import.meta.url).href, { namedExports: { createRateLimit: () => (_q, _s, n) => n(), emailRateLimit: (_q, _s, n) => n(), smsRateLimit: (_q, _s, n) => n(), aiScreeningRateLimit: (_q, _s, n) => n(), connectionTestRateLimit: (_q, _s, n) => n(), syncRateLimit: (_q, _s, n) => n() } });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore } });
  const { default: router } = await import("../routes/recruitment.route.js");
  const app = express();
  app.use(express.json());
  app.use("/api/recruitment", router);
  await new Promise((resolve) => { httpServer = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}/api/recruitment`;
});
after(() => new Promise((resolve) => httpServer.close(resolve)));
beforeEach(() => {
  database = createFakeFirestore(seed(), { latencyMs: 1 });
  mail.sent = [];
});

test("a completed interview for one job does not block the shortlisted application for another job", async () => {
  await configure();
  const before = JSON.stringify(database.dump("recruitmentInterviews").done);
  const data = await review();
  assert.deepEqual([of(data, "sam-data").scheduling.eligible, codes(data, "sam-data")], [true, []]);
  assert.deepEqual(codes(data, "sam-dev"), ["not_shortlisted", "has_interview"]);
  const result = await run();
  assert.equal(result.created, 1);
  const created = interviews().find((item) => item.id !== "done");
  assert.deepEqual([created.applicationId, created.jobId, created.status], ["sam-data", "data", "Scheduled"]);
  assert.equal(JSON.stringify(database.dump("recruitmentInterviews").done), before, "the earlier interview is untouched");
  assert.equal(mail.sent.length, 0);
});

test("an application that already has an interview is never booked again, automatically or by hand", async () => {
  await configure();
  // Even shortlisted again, the application whose interview was completed stays blocked.
  assert.equal((await decide("sam-dev", "Shortlisted", "Interview")).status, 200);
  const data = await review();
  assert.deepEqual(codes(data, "sam-dev"), ["has_interview"]);
  assert.match(of(data, "sam-dev").scheduling.reasons[0].label, /Interview already exists for this application/);
  assert.equal((await run()).created, 1, "only the other application");
  for (const applicationId of ["sam-dev", "sam-data"]) {
    const manual = await call("POST", "/interviews", { candidates: [{ candidateId: "sam", applicationId }], scheduledAt: "2031-01-06T13:30:00.000Z", mode: "Online", platform: "Custom Call Link", location: LINKS[0] });
    assert.equal(manual.status, 400, applicationId);
    assert.match(manual.json.data[0].error, /already has/);
  }
  assert.equal(interviews().length, 2);
});

test("without HR's decision the application waits: HR review pending", async () => {
  database.put("recruitmentApplications", "sam-data", { ...stored("sam-data"), status: "To Be Reviewed" });
  await configure();
  const data = await review();
  // An older "To Be Reviewed" record is shown as Pending and is not rewritten by reading it.
  assert.equal(of(data, "sam-data").status, "Pending");
  assert.deepEqual([of(data, "sam-data").scheduling.eligible, codes(data, "sam-data")], [false, ["waiting_hr"]]);
  assert.equal(of(data, "sam-data").scheduling.reasons[0].label, "HR review pending");
  assert.equal(stored("sam-data").status, "To Be Reviewed");
  assert.equal((await run()).created, 0);
});

test("without an AI review that covers the job the application waits: AI review pending", async () => {
  database.put("recruitmentAiResults", "ai1", { candidateId: "sam", jobId: "dev", status: "Completed", result: { overallSummary: "Developer only.", jobMatches: [{ jobTitle: "Software Developer", matchScore: 80 }] } });
  await configure();
  const data = await review();
  assert.deepEqual(codes(data, "sam-data"), ["waiting_ai"]);
  assert.match(of(data, "sam-data").scheduling.reasons[0].detail, /does not cover this job/);
  assert.equal((await run()).created, 0);
});

test("only HR's Shortlisted makes an application eligible; the choice records who and when", async () => {
  await configure();
  for (const [status, expected] of [["Pending", ["waiting_hr"]], ["Rejected", ["not_shortlisted"]], ["Interview", ["not_shortlisted"]]]) {
    const saved = await decide("sam-data", status);
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.deepEqual(codes(await review(), "sam-data"), expected, status);
    assert.equal((await run()).created, 0, status);
  }
  assert.equal((await decide("sam-data", "Shortlisted", "Interview")).status, 200);
  const data = await review();
  const row = of(data, "sam-data");
  assert.deepEqual([row.status, row.scheduling.eligible, row.statusUpdatedBy], ["Shortlisted", true, "Harini HR"]);
  assert.ok(Date.parse(row.statusUpdatedAt) > 0);
  assert.deepEqual(row.statusHistory.map((entry) => [entry.from, entry.to, entry.byName]), [
    ["Interview", "Shortlisted", "Harini HR"], ["Rejected", "Interview", "Harini HR"], ["Pending", "Rejected", "Harini HR"], ["Shortlisted", "Pending", "Harini HR"],
  ]);
  // Saving the same status again is not a new decision.
  await decide("sam-data", "Shortlisted");
  assert.equal(stored("sam-data").statusHistory.length, 4);
});

test("each application keeps its own status, and every view reads that one field", async () => {
  assert.equal((await decide("sam-data", "Rejected")).status, 200);
  assert.equal(stored("sam-dev").status, "Interview", "the other application is not touched");
  const data = await review();
  assert.deepEqual([of(data, "sam-dev").status, of(data, "sam-data").status], ["Interview", "Rejected"]);
  const cvReview = (await call("GET", "/candidates/sam/cv-review")).json.data;
  assert.deepEqual(Object.fromEntries(cvReview.applications.map((row) => [row.applicationId, row.status])), { "sam-dev": "Interview", "sam-data": "Rejected" });
  const eligible = (await call("GET", "/interviews/eligible-candidates")).json.data.find((row) => row.candidateId === "sam");
  assert.deepEqual(eligible.applications.map((row) => [row.applicationId, row.status]), [["sam-dev", "Interview"]], "a rejected application is not offered");
  assert.equal(database.dump("recruitmentCandidates").sam.status, "New", "no second status is kept on the candidate");
  // With applications there is no separate candidate-level rejection.
  const rejected = await call("POST", "/candidates/sam/unassigned-decision", { action: "reject" });
  assert.equal(rejected.status, 400);
  assert.match(rejected.json.message, /status on the application/);
});

test("a stale save never silently overwrites another HR decision", async () => {
  assert.equal((await decide("sam-data", "Rejected", "Shortlisted")).status, 200);
  const late = await decide("sam-data", "Interview", "Shortlisted");
  assert.equal(late.status, 409);
  assert.equal(late.json.code, "STATUS_CONFLICT");
  assert.match(late.json.message, /changed to Rejected by Harini HR/);
  assert.equal(stored("sam-data").status, "Rejected");
  for (const bad of ["Hired", "Maybe", ""]) assert.equal((await decide("sam-data", bad)).status, 400, bad);
});

test("nothing without a signed-in HR user can change a status", async () => {
  const { recruitmentFirestore } = await import("../services/recruitmentFirebaseService.js");
  await assert.rejects(() => recruitmentFirestore.update("recruitmentApplications", "sam-data", { status: "Rejected" }), /Only HR/);
  await assert.rejects(() => recruitmentFirestore.update("recruitmentApplications", "sam-data", { status: "Rejected" }, { internal: true }), /Only HR/);
  // The history fields cannot be written from the browser.
  assert.equal((await call("PATCH", "/data/recruitmentApplications/sam-data", { statusUpdatedBy: "Someone else" })).status, 400);
  assert.equal(stored("sam-data").status, "Shortlisted");
});

test("AI analysis, scheduling, cancelling and 'Schedule again' leave HR's status as it is", async () => {
  const before = globalThis.fetch;
  globalThis.fetch = async (url, options) => (String(url).startsWith("https://generativelanguage.googleapis.com/")
    ? new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ candidateProfile: { name: "Sam Fictional" }, overallSummary: "Recommended without any doubt.", skills: {}, experience: {}, education: {}, jobMatches: [{ jobTitle: "Data Analyst", matchScore: 99, isAppliedJob: true, recommendation: "Recommended" }] }) }] } }] }), { status: 200 })
    : before(url, options));
  Object.assign(process.env, { GEMINI_API_KEY: "fake-gemini-key-not-real", CV_REVIEW_PROVIDER: "gemini" });
  try {
    database.put("recruitmentApplications", "sam-data", { ...stored("sam-data"), status: "Pending" });
    const analysed = await call("POST", "/ai/candidate/sam/analyze", { applicationId: "sam-data" });
    assert.equal(analysed.status, 200, JSON.stringify(analysed.json));
    assert.deepEqual([analysed.json.data.status, analysed.json.data.applicationId, analysed.json.data.jobId], ["Completed", "sam-data", "data"]);
    assert.equal(stored("sam-data").status, "Pending", "a 99% AI recommendation does not shortlist anyone");
    assert.deepEqual(codes(await review(), "sam-data"), ["waiting_hr"]);
  } finally {
    globalThis.fetch = before;
    delete process.env.GEMINI_API_KEY;
    delete process.env.CV_REVIEW_PROVIDER;
  }
  await configure();
  await decide("sam-data", "Shortlisted", "Pending");
  assert.equal((await run()).created, 1);
  assert.equal(stored("sam-data").status, "Shortlisted");
  const booked = interviews().find((item) => item.applicationId === "sam-data");
  await call("PATCH", `/data/recruitmentInterviews/${booked.id}`, { status: "Cancelled" });
  await decide("sam-data", "Interview", "Shortlisted");
  assert.equal((await call("POST", "/interviews/auto-schedule/release", { applicationId: "sam-data" })).status, 200);
  assert.equal(stored("sam-data").status, "Interview");
  assert.equal((await run()).created, 0);
  // Reading the pages again (a refresh) changes nothing.
  const snapshot = JSON.stringify(database.dump("recruitmentApplications"));
  await review();
  await call("GET", "/interviews/auto-schedule/overview");
  assert.equal(JSON.stringify(database.dump("recruitmentApplications")), snapshot);
});

test("repeated and simultaneous scheduling attempts create one interview for the application", async () => {
  await configure();
  const manual = () => call("POST", "/interviews", { candidates: [{ candidateId: "sam", applicationId: "sam-data" }], scheduledAt: "2031-01-06T13:30:00.000Z", mode: "Online", platform: "Custom Call Link", location: LINKS[0] });
  await Promise.all([run(), run(), manual(), manual()]);
  await run();
  await manual();
  assert.equal(interviews().filter((item) => item.applicationId === "sam-data").length, 1);
});

test("an unlinked older interview that is still open holds every application until HR records its outcome", async () => {
  database.put("recruitmentInterviews", "loose", { candidateId: "sam", status: "Scheduled", scheduledAt: "2026-11-24T13:30:00.000Z" });
  await configure();
  const data = await review();
  assert.deepEqual(codes(data, "sam-data"), ["has_interview"]);
  assert.match(of(data, "sam-data").scheduling.reasons[0].detail, /not linked to a job application/);
  database.put("recruitmentInterviews", "loose", { candidateId: "sam", status: "Completed", scheduledAt: "2026-11-24T13:30:00.000Z" });
  assert.deepEqual(codes(await review(), "sam-data"), []);
});

test("the HR review shows the CV on file and the AI result for each job", async () => {
  const data = await review();
  assert.deepEqual(data.candidate, { id: "sam", name: "Sam Fictional", email: "sam@example.test", phone: "" });
  const row = of(data, "sam-data");
  assert.deepEqual([row.jobTitle, row.cv, row.ai.status, row.ai.score, row.ai.recommendation, row.ai.summary], ["Data Analyst", { attachmentId: "file1", forThisApplication: true }, "Completed", 71, "Consider", "Reads data well."]);
  assert.equal((await call("GET", "/candidates/nobody/hr-review")).status, 404);
});
