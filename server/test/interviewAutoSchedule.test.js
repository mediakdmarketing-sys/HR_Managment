// Automatic interview scheduling through the real recruitment routes: authentication is a stub,
// Firestore is in memory and "email" is a fake that only records. Fictional data only.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, mock, test } from "node:test";
import express from "express";
import { createFakeFirestore } from "./support/fakeFirestore.js";
import { addDays, instantOf, localPartsOf, weekdayOf } from "../utils/interviewSlots.js";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) if (/^(SMTP_|IMAP_|GHL_|WHATSAPP_|GROQ_|GEMINI_|MAIL_FROM|RECRUITMENT_|K_SERVICE|FUNCTION)/.test(name)) delete process.env[name];
process.env.RECRUITMENT_CREDENTIALS_KEY = randomBytes(32).toString("base64");

const mail = { sent: [], fail: false };
const NAMES = ["ann", "ben", "cal", "dee", "eve", "fay", "gus"];
const LINKS = [1, 2, 3, 4, 5].map((n) => `https://meet.example.test/room-${n}`);
const monday = (() => { let date = addDays(new Date().toISOString().slice(0, 10), 8); while (weekdayOf(date) !== 1) date = addDays(date, 1); return date; })();
const at = (date, hours, minutes = 0) => new Date(instantOf(date, hours * 60 + minutes)).toISOString();
const person = (id, extra = {}) => ({ name: `${id} Fictional`, email: `${id}@example.test`, status: "New", ...extra });
const application = (id, n, extra = {}) => ({ candidateId: id, jobId: "dev", status: "Shortlisted", createdAt: `2026-11-${String(n + 1).padStart(2, "0")}T00:00:00.000Z`, ...extra });

const seed = (ids = NAMES) => ({
  recruitmentJobs: { dev: { title: "Software Developer", status: "Open" } },
  recruitmentCandidates: Object.fromEntries(ids.map((id) => [id, person(id)])),
  recruitmentApplications: Object.fromEntries(ids.map((id, n) => [`app-${id}`, application(id, n)])),
  recruitmentAiResults: Object.fromEntries(ids.map((id) => [`ai-${id}`, { candidateId: id, jobId: "dev", status: "Completed" }])),
  recruitmentInterviews: {},
});

let database;
let httpServer;
let baseUrl;
let scheduling;
const call = async (method, path, body) => {
  const response = await fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, json: await response.json() };
};
const linkRows = (urls, platform = "Custom Call Link") => urls.map((url, n) => ({ id: `l${n + 1}`, platform, label: "", url, enabled: true }));
const settingsBody = (extra = {}) => ({ mode: "automatic", workDays: [1, 2, 3, 4, 5, 6], windowStart: "19:00", windowEnd: "21:00", timeZone: "Asia/Colombo", durationMinutes: 15, gapMinutes: 10, dailyCapacity: 5, blockedDates: [], links: linkRows(LINKS), autoPlatform: "Custom Call Link", instructions: "Have your portfolio ready.", ...extra });
const urlsOf = (settings) => settings.links.map((link) => link.url);
const configure = async (extra) => { const saved = await call("PUT", "/interviews/auto-schedule/settings", settingsBody(extra)); assert.equal(saved.status, 200, JSON.stringify(saved.json)); return saved.json.data; };
const run = async () => (await call("POST", "/interviews/auto-schedule/run")).json;
const overview = async () => (await call("GET", "/interviews/auto-schedule/overview")).json.data;
const rows = (name) => Object.entries(database.dump(name)).map(([id, data]) => ({ id, ...data }));
const interviews = () => rows("recruitmentInterviews").sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
const notices = (type) => rows("recruitmentNotifications").filter((item) => item.type === type);

before(async () => {
  mock.module("nodemailer", { defaultExport: { createTransport: () => ({ sendMail: async (message) => { if (mail.fail) throw Object.assign(new Error("550 mailbox unavailable"), { responseCode: 550 }); mail.sent.push(message); return { messageId: "x" }; }, verify: async () => true, close() {} }) } });
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  database = createFakeFirestore(seed());
  const proxy = new Proxy({}, { get: (_, key) => database[key] });
  const recruitmentFirestore = createRecruitmentFirestoreService({ database: proxy, bucket: {} });
  const auth = (req, _res, next) => { req.user = { uid: "u1", id: "hr-1", name: "Test HR", role: "HR" }; next(); };
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, { defaultExport: auth, namedExports: { verifyToken: auth } });
  mock.module(new URL("../middleware/rateLimitMiddleware.js", import.meta.url).href, { namedExports: { createRateLimit: () => (_q, _s, n) => n(), emailRateLimit: (_q, _s, n) => n(), smsRateLimit: (_q, _s, n) => n(), aiScreeningRateLimit: (_q, _s, n) => n(), connectionTestRateLimit: (_q, _s, n) => n(), syncRateLimit: (_q, _s, n) => n() } });
  // Sending writes an audit entry through the real database client. With no network that client
  // waits on retries and keeps this test process alive; the audit is not what is tested here.
  mock.module(new URL("../services/auditService.js", import.meta.url).href, {
    namedExports: { auditSafe: (value) => JSON.parse(JSON.stringify(value)), writeAuditEntry: async () => true, logAudit: async () => true },
  });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore } });
  const { default: router } = await import("../routes/recruitment.route.js");
  scheduling = await import("../services/interviewScheduling.js");
  const app = express();
  app.use(express.json());
  app.use("/api/recruitment", router);
  await new Promise((resolve) => { httpServer = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}/api/recruitment`;
});
after(() => new Promise((resolve) => httpServer.close(resolve)));
beforeEach(() => {
  database = createFakeFirestore(seed(), { latencyMs: 1 });
  Object.assign(mail, { sent: [], fail: false });
  for (const name of ["K_SERVICE", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "INTERVIEW_AUTOMATION"]) delete process.env[name];
});
const goLive = () => Object.assign(process.env, { K_SERVICE: "api", SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_USER: "recruiting@example.test", SMTP_PASS: "not-a-real-password" });

test("settings: the approved defaults, the permitted window, and valid links, stored encrypted", async () => {
  const first = (await call("GET", "/interviews/auto-schedule/settings")).json.data;
  assert.deepEqual([first.mode, first.windowStart, first.windowEnd, first.timeZone, first.durationMinutes, first.gapMinutes, first.dailyCapacity, first.configured], ["automatic", "19:00", "21:00", "Asia/Colombo", 15, 10, 5, false]);
  assert.deepEqual(first.workDays, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([first.links, first.autoPlatform], [[], ""]);
  for (const bad of [
    { windowStart: "18:00" }, { windowEnd: "22:00" }, { windowStart: "20:00", windowEnd: "20:10" }, { workDays: [0, 1] }, { workDays: [] }, { gapMinutes: -1 }, { gapMinutes: 90 },
    { durationMinutes: 60 }, { dailyCapacity: 9 }, { timeZone: "Nowhere/City" }, { mode: "manual" },
    { links: [] }, { links: linkRows([...LINKS, "http://insecure.example.test"]) }, { links: linkRows(["not a link"]) }, { links: linkRows([""]) }, { autoPlatform: "" }, { autoPlatform: "Zoom" },
  ]) assert.equal((await call("PUT", "/interviews/auto-schedule/settings", settingsBody(bad))).status, 400, JSON.stringify(bad));
  const saved = await configure();
  assert.equal(saved.configured, true);
  assert.deepEqual(urlsOf(saved), LINKS, "authorised HR can see and edit them");
  const stored = JSON.stringify(database.dump("recruitmentScheduling"));
  assert.ok(!stored.includes("meet.example.test"), "links are not stored as plain text");
  const changed = await configure({ links: linkRows([...LINKS.slice(0, 4), "https://meet.example.test/new-room"]), gapMinutes: 5 });
  assert.equal(changed.links[4].url, "https://meet.example.test/new-room");
});

test("only applications HR shortlisted, with an AI review and no interview of their own, are eligible", async () => {
  const data = seed(["ann", "ben", "cal", "dee", "eve"]);
  data.recruitmentAiResults["ai-ben"].status = "Failed";
  data.recruitmentApplications["app-cal"].status = "Pending";
  data.recruitmentApplications["app-dee"].status = "Interview";
  // The candidate record's old status plays no part: the application's status is HR's decision.
  data.recruitmentCandidates.eve.status = "Rejected";
  Object.assign(data.recruitmentCandidates, { fin: person("fin"), gil: person("gil", { email: "" }), hal: person("hal") });
  Object.assign(data.recruitmentApplications, { "app-fin": application("fin", 10), "app-gil": application("gil", 11), "app-hal": application("hal", 12) });
  for (const id of ["fin", "gil", "hal"]) data.recruitmentAiResults[`ai-${id}`] = { candidateId: id, jobId: "dev", status: "Completed" };
  data.recruitmentInterviews = { done: { candidateId: "fin", status: "Completed", scheduledAt: "2026-01-05T13:30:00.000Z" }, gone: { candidateId: "hal", applicationId: "app-hal", status: "Cancelled", scheduledAt: "2026-01-05T14:30:00.000Z", updatedAt: "2026-01-05T00:00:00.000Z" } };
  database = createFakeFirestore(data);
  await configure();
  const view = await overview();
  const states = Object.fromEntries(view.candidates.map((row) => [row.candidateId, row.state]));
  // cal (Pending) and dee (Interview) are not shortlisted, so they are not listed for booking.
  assert.deepEqual(states, { ann: "ready", ben: "waiting_ai", eve: "ready", fin: "has_interview", gil: "no_email", hal: "needs_hr" });
  assert.deepEqual([view.counts.shortlisted, view.counts.eligible, view.counts.waiting], [6, 2, 4]);
  assert.ok(view.candidates.filter((row) => row.state !== "ready").every((row) => row.reasons.length && row.reasons.every((reason) => reason.detail)), "every waiting candidate says why");
  assert.deepEqual(view.proposals.map((row) => row.candidateId), ["ann", "eve"]);
  assert.equal((await run()).data.created, 2);
  assert.equal(interviews().filter((item) => item.status === "Scheduled").length, 2);

  // HR shortlisting an application makes it eligible: picked up by the next run.
  assert.equal((await call("PUT", "/applications/app-cal/status", { status: "Shortlisted", expectedStatus: "Pending" })).status, 200);
  assert.equal((await run()).data.created, 1);
  // "Schedule again" is HR's choice after a cancelled interview.
  assert.equal((await call("POST", "/interviews/auto-schedule/release", { applicationId: "app-hal" })).status, 200);
  assert.equal((await run()).data.created, 1);
  assert.equal(interviews().filter((item) => item.candidateId === "hal" && item.status === "Scheduled").length, 1);
});

test("automatic mode: slots 25 minutes apart, five links in rotation, invitations recorded in test mode, HR notified", async () => {
  await configure({ blockedDates: [] });
  const result = (await run()).data;
  assert.equal(result.created, 7);
  const list = interviews();
  assert.deepEqual(list.map((item) => item.location), [1, 2, 3, 4, 5, 1, 2].map((n) => LINKS[n - 1]));
  assert.deepEqual(list.map((item) => item.meetingLinkNumber), [1, 2, 3, 4, 5, 1, 2]);
  assert.ok(list.every((item) => item.durationMinutes === 15 && item.status === "Scheduled" && item.scheduledBy === "automatic" && item.invitation.status === "Simulated"));
  assert.equal(mail.sent.length, 0, "nothing leaves a machine that is not the live server");
  const perDay = {};
  for (const item of list) {
    const { date, minutes } = localPartsOf(Date.parse(item.scheduledAt));
    assert.notEqual(weekdayOf(date), 0);
    assert.ok(date > localPartsOf(Date.now()).date, "never the same day");
    assert.ok(minutes >= 1140 && minutes + 15 <= 1260);
    (perDay[date] ||= []).push(minutes);
  }
  assert.deepEqual(Object.values(perDay).map((day) => day.length), [4, 3]);
  for (const day of Object.values(perDay)) day.forEach((minutes, index) => assert.ok(!index || minutes - day[index - 1] === 25));
  assert.equal(database.dump("recruitmentApplications")["app-ann"].status, "Shortlisted", "scheduling never changes HR's status");
  assert.equal(notices("interview_scheduled").length, 7);
  const email = rows("recruitmentEmailReplies").concat(rows("recruitmentSentEmails"));
  const body = JSON.stringify(database.dump("recruitmentSentEmails")) + JSON.stringify(email);
  for (const part of ["ann Fictional", "Software Developer", "15 minutes", LINKS[0], "Asia/Colombo", "Have your portfolio ready."]) assert.ok(body.includes(part), part);

  // Running again creates nothing and sends nothing again.
  assert.equal((await run()).data.created, 0);
  assert.equal(interviews().length, 7);
  // The next candidate continues the rotation.
  database.put("recruitmentCandidates", "hana", person("hana"));
  database.put("recruitmentApplications", "app-hana", application("hana", 20));
  database.put("recruitmentAiResults", "ai-hana", { candidateId: "hana", jobId: "dev", status: "Completed" });
  await run();
  assert.equal(rows("recruitmentInterviews").find((item) => item.candidateId === "hana").location, LINKS[2]);
});

test("live server: real invitations are sent once; a failure is recorded, HR is told once, and retry works", async () => {
  database = createFakeFirestore(seed(["ann", "ben"]));
  goLive();
  await configure();
  mail.fail = true;
  const failed = (await run()).data;
  assert.equal(failed.created, 2, "the interview is kept even when the email fails");
  assert.ok(failed.results.every((item) => item.invitation.status === "Failed"));
  assert.equal(notices("interview_invitation_failed").length, 2);
  assert.equal((await overview()).failures.length, 2);
  mail.fail = false;
  const [first] = interviews();
  const retried = await call("POST", `/interviews/${first.id}/auto-invitation`);
  assert.equal(retried.json.data.status, "Sent", JSON.stringify(retried.json));
  assert.equal(mail.sent.length, 1);
  assert.equal((await call("POST", `/interviews/${first.id}/auto-invitation`)).json.data.status, "Skipped");
  assert.equal(mail.sent.length, 1, "never sent twice");
  assert.equal((await overview()).failures.length, 1);
  assert.match(mail.sent[0].text, /Date: .+\nTime: .+ \(Asia\/Colombo\)\nDuration: 15 minutes/);
});

test("test mode on the live server records invitations without sending", async () => {
  database = createFakeFirestore(seed(["ann"]));
  goLive();
  await configure({ testEmails: true });
  assert.equal((await run()).data.results[0].invitation.status, "Simulated");
  assert.equal(mail.sent.length, 0);
});

test("review mode proposes without saving; only approved interviews are created and invited", async () => {
  await configure({ mode: "review" });
  assert.equal((await run()).data.skipped, "review-mode");
  const view = await overview();
  assert.equal(view.proposals.length, 7);
  assert.ok(view.proposals[0].meetingLink === LINKS[0] && view.proposals[0].durationMinutes === 15);
  assert.equal(interviews().length, 0);
  const chosen = view.proposals.slice(0, 2).map(({ applicationId, scheduledAt }) => ({ applicationId, scheduledAt }));
  const approved = (await call("POST", "/interviews/auto-schedule/approve", { slots: chosen })).json.data;
  assert.ok(approved.every((item) => item.created && item.invitation.status === "Simulated"));
  assert.equal(interviews().length, 2);
  assert.deepEqual(interviews().map((item) => item.scheduledBy), ["approved", "approved"]);

  // A settings change recalculates the proposals and leaves confirmed interviews alone.
  const before = interviews().map((item) => [item.scheduledAt, item.location]);
  await configure({ mode: "review", gapMinutes: 30, durationMinutes: 20, links: linkRows(LINKS.map((link) => `${link}-v2`)) });
  assert.deepEqual(interviews().map((item) => [item.scheduledAt, item.location]), before);
  // HR may also give the date and time as read in the scheduling time zone.
  const third = (await overview()).proposals[0];
  const byClock = (await call("POST", "/interviews/auto-schedule/approve", { slots: [{ applicationId: third.applicationId, date: monday, time: "20:00" }] })).json.data[0];
  assert.equal(byClock.created, true, JSON.stringify(byClock));
  assert.equal(byClock.scheduledAt, at(monday, 20));
  const next = (await overview()).proposals;
  assert.equal(next.length, 4);
  assert.equal(next[0].durationMinutes, 20);
  assert.equal(next[0].meetingLink, `${LINKS[3]}-v2`);
});

test("availability: unavailable dates, existing interviews and hand-picked times are all checked", async () => {
  database.put("recruitmentInterviews", "old", { title: "x", candidateId: "zed", scheduledAt: at(monday, 19), durationMinutes: 20, status: "Scheduled" });
  await configure({ mode: "review", blockedDates: [{ date: addDays(monday, 1), reason: "Holiday" }] });
  const results = (await call("POST", "/interviews/auto-schedule/approve", { slots: [
    { applicationId: "app-ann", scheduledAt: at(monday, 19, 25) },
    { applicationId: "app-ben", scheduledAt: at(monday, 19, 40) },
    { applicationId: "app-cal", scheduledAt: at(addDays(monday, 1), 19) },
    { applicationId: "app-dee", scheduledAt: at(addDays(monday, -1), 19) },
    { applicationId: "app-eve", scheduledAt: at(monday, 20, 30) },
  ] })).json.data;
  const by = Object.fromEntries(results.map((item) => [item.candidateId, item]));
  assert.equal(by.eve.created, true);
  assert.equal(by.ann.created, false, JSON.stringify(by.ann));
  assert.match(by.ann.error, /at least 10 minutes|overlaps/);
  assert.equal(by.ben.created, true);
  assert.match(by.cal.error, /unavailable \(Holiday\)/);
  assert.match(by.dee.error, /Sundays/);
  assert.equal(notices("interview_scheduling_failed").length, 3);
  assert.ok((await overview()).availability.every((day) => day.date !== addDays(monday, 1) && weekdayOf(day.date) !== 0));
});

test("a missing meeting link stops finalising and tells HR once", async () => {
  const unconfigured = await call("POST", "/interviews/auto-schedule/run");
  assert.equal(unconfigured.status, 400);
  assert.match(unconfigured.json.message, /meeting link/i);
  await call("POST", "/interviews/auto-schedule/run");
  assert.equal(interviews().length, 0);
  assert.equal(notices("interview_scheduling_failed").length, 1);
});

test("two runs at once cannot create duplicates or overlaps", async () => {
  await configure();
  await Promise.all([call("POST", "/interviews/auto-schedule/run"), call("POST", "/interviews/auto-schedule/run")]);
  const list = interviews();
  assert.equal(list.length, 7);
  assert.equal(new Set(list.map((item) => item.candidateId)).size, 7);
  const starts = list.map((item) => Date.parse(item.scheduledAt));
  assert.ok(starts.every((start, index) => !index || start - starts[index - 1] >= 25 * 60000));
});

test("the background run acts only on the live server, in automatic mode, once configured", async () => {
  assert.equal((await scheduling.runInterviewAutomation()).skipped, "not-configured");
  assert.equal(notices("interview_scheduling_failed").length, 0, "no noise before set-up");
  await configure();
  assert.equal((await scheduling.runInterviewAutomation()).skipped, "not-live");
  assert.equal(interviews().length, 0);
  process.env.INTERVIEW_AUTOMATION = "true";
  assert.equal((await scheduling.runInterviewAutomation()).created, 7);
  assert.equal(mail.sent.length, 0);
});

test("reschedule moves the same record to a new slot and link, keeps history and tells candidate and HR", async () => {
  database = createFakeFirestore(seed(["ann"]));
  goLive();
  await configure();
  await run();
  const [before] = interviews();
  const moved = await call("POST", `/interviews/${before.id}/auto-reschedule`, {});
  assert.equal(moved.status, 200, JSON.stringify(moved.json));
  const [after] = interviews();
  assert.equal(interviews().length, 1);
  assert.notEqual(after.scheduledAt, before.scheduledAt);
  assert.equal(after.location, LINKS[1]);
  assert.equal(after.status, "Rescheduled");
  assert.deepEqual([after.history.at(-1).change, after.history.at(-1).scheduledAt, after.history.at(-1).location], ["Rescheduled", before.scheduledAt, LINKS[0]]);
  assert.equal(notices("interview_rescheduled").length, 1);
  assert.equal(mail.sent.length, 2, "the updated invitation");
  assert.ok(mail.sent[1].text.includes(LINKS[1]));

  const taken = await call("POST", `/interviews/${before.id}/auto-reschedule`, { scheduledAt: at(addDays(monday, -1), 19) });
  assert.equal(taken.status, 400);
});

test("cancel releases the slot, keeps the record, stops reminders and is not rebooked by itself", async () => {
  database = createFakeFirestore(seed(["ann"]));
  await configure();
  await run();
  const [item] = interviews();
  assert.ok(rows("recruitmentReminders").some((reminder) => reminder.interviewId === item.id && reminder.status === "Pending"));
  assert.equal((await call("PATCH", `/data/recruitmentInterviews/${item.id}`, { status: "Cancelled" })).status, 200);
  assert.equal(interviews()[0].status, "Cancelled");
  assert.equal(interviews()[0].history.at(-1).change, "Cancelled");
  assert.ok(rows("recruitmentReminders").every((reminder) => reminder.interviewId !== item.id || reminder.status !== "Pending"));
  assert.equal(notices("interview_cancelled").length, 1);
  database.put("recruitmentApplications", "app-ann", { ...database.dump("recruitmentApplications")["app-ann"], status: "Shortlisted" });
  assert.equal((await run()).data.created, 0);
  assert.equal((await overview()).candidates[0].state, "needs_hr");
});

// The case seen on 4 December: two shortlisted candidates and a dashboard that showed zeros.
test("shortlisted applications held back by earlier interviews and missing reviews are listed with every reason", async () => {
  const past = (day) => `2026-11-${day}T13:30:00.000Z`;
  const data = seed(["ann", "ben"]);
  delete data.recruitmentAiResults["ai-ann"];
  data.recruitmentInterviews = {
    a1: { candidateId: "ann", status: "Scheduled", scheduledAt: past(24) },
    a2: { candidateId: "ann", applicationId: "app-ann", status: "Scheduled", scheduledAt: past(27) },
    b1: { candidateId: "ben", jobId: "dev", status: "Completed", scheduledAt: past(27) },
  };
  database = createFakeFirestore(data);
  await configure();
  const view = await overview();
  assert.deepEqual([view.counts.shortlisted, view.counts.eligible, view.counts.waiting], [2, 0, 2]);
  const by = Object.fromEntries(view.candidates.map((row) => [row.candidateId, row]));
  assert.deepEqual(by.ann.reasons.map((reason) => reason.code), ["has_interview", "waiting_ai"]);
  assert.match(by.ann.reasons[0].detail, /2 interviews on 24 Nov 2026 and 27 Nov 2026 are still marked Scheduled/);
  assert.equal(by.ann.reasons[0].pastOpen, true);
  assert.deepEqual(by.ben.reasons.map((reason) => reason.code), ["has_interview"]);
  assert.match(by.ben.reasons[0].detail, /this application was completed on 27 Nov 2026/);
  assert.equal((await run()).data.created, 0);
  assert.equal(interviews().length, 3, "nothing is created for them");
});

// The same two candidates once nothing stands in the way: HR shortlists one and the other's AI
// review completes.
test("two applications become eligible as soon as HR decides and the AI review completes, and are booked", async () => {
  const data = seed(["ann", "ben"]);
  data.recruitmentApplications["app-ann"].status = "To Be Reviewed";
  delete data.recruitmentAiResults["ai-ben"];
  database = createFakeFirestore(data);
  await configure();
  let view = await overview();
  assert.deepEqual(view.candidates.map((row) => [row.candidateId, row.state]), [["ben", "waiting_ai"]]);
  const saved = await call("PUT", "/applications/app-ann/status", { status: "Shortlisted", expectedStatus: "Pending" });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  database.put("recruitmentAiResults", "ai-ben", { candidateId: "ben", jobId: "dev", status: "Completed" });
  view = await overview();
  assert.deepEqual(view.candidates.map((row) => row.state), ["ready", "ready"]);
  assert.equal(view.proposals.length, 2);
  assert.equal((await run()).data.created, 2);
  assert.deepEqual(interviews().map((item) => item.invitation.status), ["Simulated", "Simulated"]);
  assert.equal(mail.sent.length, 0);
  assert.equal((await run()).data.created, 0, "no duplicates");
  view = await overview();
  assert.deepEqual([view.counts.eligible, view.counts.scheduled], [0, 2]);
});

test("refreshing the dashboard only reads: nothing is created, sent or written", async () => {
  await configure();
  const before = JSON.stringify(["recruitmentInterviews", "recruitmentScheduling", "recruitmentNotifications", "recruitmentApplications"].map((name) => database.dump(name)));
  for (let count = 0; count < 3; count += 1) assert.equal((await call("GET", "/interviews/auto-schedule/overview")).status, 200);
  assert.equal(JSON.stringify(["recruitmentInterviews", "recruitmentScheduling", "recruitmentNotifications", "recruitmentApplications"].map((name) => database.dump(name))), before);
  assert.equal(mail.sent.length, 0);
});

test("the listed free slots are exactly the ones the scheduler then uses", async () => {
  database = createFakeFirestore(seed(["ann", "ben", "cal"]));
  await configure({ dailyCapacity: 3 });
  const view = await overview();
  const first = view.availability[0];
  assert.deepEqual(first.times, ["7:00 PM", "7:25 PM", "7:50 PM"]);
  assert.deepEqual(view.proposals.map((row) => [row.date, row.timeLabel]), first.times.map((time) => [first.date, time]));
  await run();
  assert.deepEqual(interviews().map((item) => item.scheduledAt), view.proposals.map((row) => row.scheduledAt));
  assert.ok((await overview()).availability.every((day) => day.date !== first.date), "a full day is no longer offered");
});

const ZOOM = ["https://zoom.us/j/111111111", "https://zoom.us/j/222222222", "https://zoom.us/j/333333333"];
const WHATSAPP = ["https://call.whatsapp.com/video/fictionalOne", "https://call.whatsapp.com/voice/fictionalTwo"];
const library = [...linkRows(ZOOM, "Zoom"), ...linkRows(WHATSAPP, "WhatsApp Call")].map((link, n) => ({ ...link, id: `x${n}` }));

test("several links per platform: only the chosen platform's enabled links are used, in turn", async () => {
  const links = library.map((link) => (link.url === ZOOM[1] ? { ...link, enabled: false, label: "Room B" } : link));
  const saved = await configure({ links, autoPlatform: "Zoom" });
  assert.deepEqual(saved.linkCounts, { Zoom: 2, "WhatsApp Call": 2, "Custom Call Link": 0 });
  assert.equal((await run()).data.created, 7);
  assert.deepEqual(interviews().map((item) => item.location), [0, 1, 0, 1, 0, 1, 0].map((n) => [ZOOM[0], ZOOM[2]][n]));
  assert.ok(interviews().every((item) => item.platform === "Zoom"), "a Zoom interview gets a Zoom link");
  assert.deepEqual(interviews().slice(0, 2).map((item) => item.meetingLinkNumber), [1, 3]);
});

test("switching the platform for automatic bookings uses that platform's links and leaves booked interviews alone", async () => {
  database = createFakeFirestore(seed(["ann", "ben"]));
  await configure({ links: library, autoPlatform: "Zoom", mode: "review" });
  const first = (await overview()).proposals[0];
  await call("POST", "/interviews/auto-schedule/approve", { slots: [{ applicationId: first.applicationId, scheduledAt: first.scheduledAt }] });
  await configure({ links: library, autoPlatform: "WhatsApp Call", mode: "automatic" });
  await run();
  const [zoom, whatsapp] = interviews();
  assert.deepEqual([zoom.platform, zoom.location], ["Zoom", ZOOM[0]]);
  assert.equal(whatsapp.platform, "WhatsApp Call");
  assert.ok(WHATSAPP.includes(whatsapp.location));
  const sent = JSON.stringify(database.dump("recruitmentSentEmails")) + JSON.stringify(database.dump("recruitmentEmailReplies"));
  for (const part of [`Zoom meeting link: ${zoom.location}`, `WhatsApp call link: ${whatsapp.location}`]) assert.ok(sent.includes(part), part);
});

test("a link must fit its platform, and the chosen platform needs an enabled link", async () => {
  for (const bad of [
    { links: linkRows([ZOOM[0]], "WhatsApp Call"), autoPlatform: "WhatsApp Call" },
    { links: linkRows([WHATSAPP[0]], "Zoom"), autoPlatform: "Zoom" },
    { links: linkRows([ZOOM[0]], "Teams"), autoPlatform: "Zoom" },
    { links: linkRows(ZOOM, "Zoom").map((link) => ({ ...link, enabled: false })), autoPlatform: "Zoom" },
    { links: linkRows(ZOOM, "Zoom"), autoPlatform: "WhatsApp Call" },
    { links: Array.from({ length: 51 }, (_, n) => linkRows(ZOOM, "Zoom")[n % 3]), autoPlatform: "Zoom" },
  ]) assert.equal((await call("PUT", "/interviews/auto-schedule/settings", settingsBody(bad))).status, 400, JSON.stringify(bad).slice(0, 200));
});

test("the five links saved before the list existed keep working, and can then be edited", async () => {
  await configure();
  const stored = database.dump("recruitmentScheduling").settings;
  const { encryptSecret, loadCredentialKey } = await import("../utils/credentialCrypto.js");
  const old = { ...stored, meetingLinks: LINKS.map((url, n) => encryptSecret(url, loadCredentialKey(), `recruitment-scheduling:meeting-link:${n}`)) };
  delete old.links;
  delete old.autoPlatform;
  database.put("recruitmentScheduling", "settings", old);
  const settings = (await call("GET", "/interviews/auto-schedule/settings")).json.data;
  assert.deepEqual([settings.configured, settings.autoPlatform, urlsOf(settings)], [true, "", LINKS]);
  assert.equal((await run()).data.created, 7);
  assert.deepEqual(interviews().map((item) => item.location), [1, 2, 3, 4, 5, 1, 2].map((n) => LINKS[n - 1]));
  assert.ok(interviews().every((item) => !item.platform && item.invitation.status === "Simulated"));
  const resaved = await configure({ links: settings.links, autoPlatform: "Custom Call Link" });
  assert.deepEqual(urlsOf(resaved), LINKS);
  assert.ok(!("meetingLinks" in database.dump("recruitmentScheduling").settings));
});

test("rescheduling keeps the interview's platform, whatever automatic bookings use", async () => {
  database = createFakeFirestore(seed(["ann"]));
  database.put("recruitmentInterviews", "booked", { title: "x", candidateId: "ann", applicationId: "app-ann", jobId: "dev", mode: "Online", platform: "WhatsApp Call", location: "https://call.whatsapp.com/video/older", scheduledAt: at(monday, 19), durationMinutes: 15, status: "Scheduled" });
  await configure({ links: library, autoPlatform: "Zoom" });
  const moved = await call("POST", "/interviews/booked/auto-reschedule", {});
  assert.equal(moved.status, 200, JSON.stringify(moved.json));
  const [interview] = interviews();
  assert.equal(interview.platform, "WhatsApp Call");
  assert.ok(WHATSAPP.includes(interview.location));
  await configure({ links: linkRows(ZOOM, "Zoom"), autoPlatform: "Zoom" });
  const refused = await call("POST", "/interviews/booked/auto-reschedule", {});
  assert.equal(refused.status, 400);
  assert.match(refused.json.message, /no enabled WhatsApp Call link/);
});

test("the daily link reminder is due once per HR user per Sri Lanka day", async () => {
  await configure({ links: library, autoPlatform: "Zoom" });
  const { interviewScheduler } = scheduling;
  const hr = { id: "hr-9" };
  const evening = Date.parse("2026-12-12T18:00:00.000Z"); // 23:30 on 12 December in Colombo
  const due = await interviewScheduler.dailyReminder(hr, { now: evening });
  assert.deepEqual([due.show, due.date, due.ready, due.counts.Zoom, due.counts["WhatsApp Call"]], [true, "2026-12-12", true, 3, 2]);
  assert.equal((await interviewScheduler.markReminderShown(hr, { now: evening })).first, true);
  assert.equal((await interviewScheduler.markReminderShown(hr, { now: evening })).first, false);
  assert.equal((await interviewScheduler.dailyReminder(hr, { now: evening + 60_000 })).show, false);
  assert.equal((await interviewScheduler.dailyReminder({ id: "hr-2" }, { now: evening })).show, true);
  const afterMidnight = await interviewScheduler.dailyReminder(hr, { now: Date.parse("2026-12-12T18:45:00.000Z") });
  assert.deepEqual([afterMidnight.show, afterMidnight.date], [true, "2026-12-13"]);
  assert.equal((await call("GET", "/interviews/auto-schedule/daily-reminder")).json.data.show, true);
  assert.equal((await call("POST", "/interviews/auto-schedule/daily-reminder")).json.data.first, true);
  assert.equal((await call("GET", "/interviews/auto-schedule/daily-reminder")).json.data.show, false);
});
