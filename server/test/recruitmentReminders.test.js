// Interview reminders: creation on scheduling, 24-hour and 1-hour timings, HR in-app and
// email notifications, reschedule / cancel / complete / no-show handling, duplicates,
// failures and retry, and persistence (reminders are stored records, not timers).
//
// SIMULATED ONLY: nodemailer is an in-memory fake; no email is sent. Firestore is in-memory.
import assert from "node:assert/strict";
import { format } from "node:util";
import { after, before, beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) {
  if (/^(SMTP_|IMAP_|RECRUITMENT_EMAIL_|RECRUITMENT_TIMEZONE|GROQ_|GHL_|WHATSAPP_)/.test(name)) delete process.env[name];
}
const useSmtp = () => Object.assign(process.env, { SMTP_HOST: "smtp.example.test", SMTP_PORT: "465", SMTP_USER: "recruiting@example.test", SMTP_PASS: "Fake-Smtp-Pass-31" });

const transport = { sent: [], failFor: new Set() };
const fakeNodemailer = {
  createTransport() {
    return {
      async sendMail(message) {
        if (transport.failFor.has(message.to)) throw Object.assign(new Error("451 try later"), { code: "EENVELOPE" });
        transport.sent.push(message);
        return { messageId: message.messageId };
      },
      async verify() { return true; },
      close() {},
    };
  },
};

let database;
let reminders;
let baseUrl;
let httpServer;

const HOUR = 60 * 60 * 1000;
const inDays = (days, hour = 5) => {
  const date = new Date(Date.now() + days * 24 * HOUR);
  date.setUTCHours(hour, 0, 0, 0);
  return date.toISOString();
};

const seed = () => ({
  recruitmentJobs: { job1: { title: "Software Developer", status: "Open", createdAt: "2026-01-01T00:00:00.000Z" } },
  recruitmentCandidates: { ann: { name: "Ann Perera", nameSource: "cv", email: "ann@example.test", status: "New", createdAt: "2026-11-01T00:00:00.000Z" } },
  recruitmentApplications: { app1: { candidateId: "ann", jobId: "job1", status: "Shortlisted", createdAt: "2026-11-01T00:00:00.000Z" } },
  employees: {
    hr1: { name: "Helen HR", email: "helen@example.test", role: "HR", status: "Active" },
    hr2: { name: "Hari HR", email: "hari@example.test", role: "HR", status: "Active" },
    hr3: { name: "Old HR", email: "old@example.test", role: "HR", status: "Inactive" },
    emp: { name: "Eddie", email: "eddie@example.test", role: "Employee", status: "Active" },
  },
});

const quiet = async (work) => {
  const originals = {};
  const output = [];
  for (const method of ["log", "info", "warn", "error"]) { originals[method] = console[method]; console[method] = (...args) => output.push(format(...args)); }
  try { return await work(); } finally { Object.assign(console, originals); }
};
const call = async (method, path, body) => {
  const response = await fetch(`${baseUrl}/api/recruitment${path}`, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
};
const rows = (name) => Object.entries(database.dump(name)).map(([id, data]) => ({ id, ...data }));
const reminderRows = () => rows("recruitmentReminders");
const schedule = async (scheduledAt, extra = {}) => {
  const response = await call("POST", "/interviews", {
    candidates: [{ candidateId: "ann", applicationId: "app1" }], scheduledAt, durationMinutes: 45, mode: "Online", platform: "Custom Call Link",
    location: "https://meet.example.test/ann", instructions: "Bring your portfolio.", ...extra,
  });
  assert.equal(response.status, 200, response.text);
  return response.json.data[0].interviewId;
};
const processAt = (iso) => quiet(() => reminders.processDueReminders({ now: Date.parse(iso) }));

before(async () => {
  mock.module("nodemailer", { defaultExport: fakeNodemailer });
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed());
  const proxy = new Proxy({}, { get: (_, key) => database[key] });
  const recruitmentFirestore = createRecruitmentFirestoreService({ database: proxy, bucket: null });
  const passThroughAuth = (req, res, next) => { req.user = { uid: "hr-uid", id: "hr1", name: "Helen HR", role: "HR", status: "Active" }; next(); };
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, { defaultExport: passThroughAuth, namedExports: { verifyToken: passThroughAuth } });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore } });
  reminders = await import("../services/recruitmentReminderService.js");
  const { default: router } = await import("../routes/recruitment.route.js");
  const express = (await import("express")).default;
  const app = express();
  app.use(express.json());
  app.use("/api/recruitment", router);
  await new Promise((resolve) => { httpServer = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});
after(() => new Promise((resolve) => httpServer.close(resolve)));
beforeEach(async () => {
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed());
  for (const name of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"]) delete process.env[name];
  transport.sent.length = 0;
  transport.failFor.clear();
});

test("scheduling creates 24-hour and 1-hour reminders for HR in-app and each active HR email; candidate reminders stay off", async () => {
  const settings = (await call("GET", "/reminders/settings")).json.data;
  assert.deepEqual([settings.offsetsMinutes, settings.hrInApp, settings.hrEmail, settings.candidateEmail, settings.candidateWhatsapp], [[1440, 60], true, true, false, false]);
  const scheduledAt = inDays(3);
  const interviewId = await schedule(scheduledAt);
  const list = (await call("GET", `/reminders?interviewId=${interviewId}`)).json.data;
  assert.equal(list.length, 6); // 2 timings x (in-app + 2 active HR emails)
  assert.deepEqual([...new Set(list.map((item) => `${item.audience}:${item.channel}`))].sort(), ["hr:email", "hr:in_app"]);
  assert.deepEqual([...new Set(list.filter((item) => item.channel === "email").map((item) => item.recipient))].sort(), ["hari@example.test", "helen@example.test"]);
  const due = Object.fromEntries(list.filter((item) => item.channel === "in_app").map((item) => [item.offsetMinutes, item.dueAt]));
  assert.equal(Date.parse(scheduledAt) - Date.parse(due[1440]), 24 * HOUR);
  assert.equal(Date.parse(scheduledAt) - Date.parse(due[60]), HOUR);
  assert.ok(list.every((item) => item.status === "Pending"));
});

test("an interview less than 24 hours away only gets the reminders still ahead of it", async () => {
  const soon = new Date(Date.now() + 5 * HOUR).toISOString();
  await schedule(soon);
  assert.deepEqual([...new Set(reminderRows().map((item) => item.offsetMinutes))], [60]);
});

test("due reminders notify HR in-app and by email with the interview details, once", async () => {
  useSmtp();
  const scheduledAt = inDays(3);
  const interviewId = await schedule(scheduledAt);
  const dueAt24 = new Date(Date.parse(scheduledAt) - 24 * HOUR).toISOString();
  const first = await processAt(dueAt24);
  assert.equal(first.length, 3);
  assert.ok(first.every((item) => item.status === "Sent"));
  const [alert] = rows("recruitmentNotifications").filter((row) => row.type === "interview_reminder");
  assert.equal(alert.title, "Interview in 24 hours");
  // FIX: hrSummary no longer includes meeting link (security fix to prevent passcode exposure)
  assert.match(alert.message, /^Ann Perera — Software Developer: .+ at .+ \(Asia\/Colombo\), Online$/);
  assert.equal(alert.interviewId, interviewId);
  assert.deepEqual(transport.sent.map((message) => message.to).sort(), ["hari@example.test", "helen@example.test"]);
  const email = transport.sent[0];
  assert.match(email.subject, /^Interview reminder \(24 hours\): Ann Perera — Software Developer$/);
  // Email to HR still includes meeting link (not a preview/notification)
  for (const expected of ["Candidate: Ann Perera", "Job: Software Developer", "Mode: Online", "Call link: https://meet.example.test/ann", "Instructions: Bring your portfolio."]) {
    assert.ok(email.text.includes(expected), `HR reminder is missing "${expected}"`);
  }
  // Running the sweep again sends nothing more; the 1-hour reminders are still pending.
  assert.equal((await processAt(dueAt24)).length, 0);
  assert.equal(transport.sent.length, 2);
  assert.equal(reminderRows().filter((item) => item.offsetMinutes === 60 && item.status === "Pending").length, 3);
});

test("parallel sweeps send each reminder once", async () => {
  useSmtp();
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore(seed(), { latencyMs: 3 });
  const scheduledAt = inDays(3);
  await schedule(scheduledAt);
  const dueAt = new Date(Date.parse(scheduledAt) - 24 * HOUR).toISOString();
  await Promise.all([processAt(dueAt), processAt(dueAt), processAt(dueAt)]);
  assert.equal(transport.sent.length, 2);
  assert.equal(rows("recruitmentNotifications").filter((row) => row.type === "interview_reminder").length, 1);
});

test("rescheduling cancels the old pending reminders and creates new ones for the new time", async () => {
  useSmtp();
  const first = inDays(3);
  const interviewId = await schedule(first);
  await processAt(new Date(Date.parse(first) - 24 * HOUR).toISOString()); // 24-hour reminders sent
  const moved = inDays(5);
  const patch = await call("PATCH", `/data/recruitmentInterviews/${interviewId}`, { scheduledAt: moved });
  assert.equal(patch.status, 200, patch.text);
  const interview = database.dump("recruitmentInterviews")[interviewId];
  assert.equal(interview.status, "Rescheduled");
  assert.equal(interview.reminderVersion, 2);
  const all = reminderRows();
  assert.equal(all.filter((item) => item.version === 1 && item.status === "Sent").length, 3, "sent reminders are history, not cancelled");
  assert.ok(all.filter((item) => item.version === 1 && item.offsetMinutes === 60).every((item) => item.status === "Cancelled" && item.reason === "The interview was rescheduled"));
  const fresh = all.filter((item) => item.version === 2);
  assert.equal(fresh.length, 6);
  assert.ok(fresh.every((item) => item.status === "Pending" && item.scheduledAtSnapshot === moved));
  // Re-saving the same time creates nothing new.
  await call("PATCH", `/data/recruitmentInterviews/${interviewId}`, { scheduledAt: moved });
  assert.equal(reminderRows().length, all.length);
  // The old time passes without any reminder.
  assert.equal((await processAt(new Date(Date.parse(first) - HOUR).toISOString())).length, 0);
});

for (const status of ["Completed", "No-show", "Cancelled"]) {
  test(`a ${status} interview has its pending reminders cancelled and gets no further reminders`, async () => {
    useSmtp();
    const scheduledAt = inDays(3);
    const interviewId = await schedule(scheduledAt);
    assert.equal((await call("PATCH", `/data/recruitmentInterviews/${interviewId}`, { status })).status, 200);
    assert.ok(reminderRows().every((item) => item.status === "Cancelled" && item.reason === `The interview is ${status}`));
    assert.equal((await processAt(new Date(Date.parse(scheduledAt) - HOUR).toISOString())).length, 0);
    assert.equal(transport.sent.length, 0);
  });
}

test("a reminder that no longer matches its interview is cancelled at send time, never sent", async () => {
  useSmtp();
  const scheduledAt = inDays(3);
  const interviewId = await schedule(scheduledAt);
  // The interview changes without the reminders being re-synced (e.g. a direct data fix).
  database.put("recruitmentInterviews", interviewId, { ...database.dump("recruitmentInterviews")[interviewId], scheduledAt: inDays(4) });
  const results = await processAt(new Date(Date.parse(scheduledAt) - 24 * HOUR).toISOString());
  assert.ok(results.every((item) => item.status === "Cancelled" && item.reason === "The interview was rescheduled"));
  assert.equal(transport.sent.length, 0);
  assert.equal(rows("recruitmentNotifications").filter((row) => row.type === "interview_reminder").length, 0);
});

test("missing SMTP and provider failures are recorded; retry sends failures only once", async () => {
  const scheduledAt = inDays(3);
  await schedule(scheduledAt);
  const dueAt = new Date(Date.parse(scheduledAt) - 24 * HOUR).toISOString();
  await processAt(dueAt);
  const notSent = reminderRows().filter((item) => item.offsetMinutes === 1440 && item.channel === "email");
  assert.ok(notSent.every((item) => item.status === "Not sent" && item.reason === "SMTP email delivery is not configured"));
  assert.equal(reminderRows().find((item) => item.offsetMinutes === 1440 && item.channel === "in_app").status, "Sent");

  useSmtp();
  transport.failFor.add("hari@example.test");
  const helenId = notSent.find((item) => item.recipient === "helen@example.test").id;
  const hariId = notSent.find((item) => item.recipient === "hari@example.test").id;
  assert.equal((await call("POST", `/reminders/${helenId}/retry`, {})).json.data.status, "Sent");
  const failed = await call("POST", `/reminders/${hariId}/retry`, {});
  assert.equal(failed.status, 502);
  assert.equal(database.dump("recruitmentReminders")[hariId].status, "Failed");
  transport.failFor.clear();
  assert.equal((await call("POST", `/reminders/${hariId}/retry`, {})).json.data.status, "Sent");
  assert.equal(database.dump("recruitmentReminders")[hariId].attempts, 3);
  assert.deepEqual(database.dump("recruitmentReminders")[hariId].history.map((item) => item.status), ["Not sent", "Failed", "Sent"]);
  const again = await call("POST", `/reminders/${helenId}/retry`, {});
  assert.equal(again.json.data.status, "Skipped");
  assert.equal(transport.sent.length, 2);
});

test("reminders are stored records: a sweep after a restart sends what became due", async () => {
  useSmtp();
  const scheduledAt = inDays(3);
  await schedule(scheduledAt);
  // Nothing is held in memory: processing reads the stored records, whatever process runs it.
  const { processDueReminders } = await import(`../services/recruitmentReminderService.js?restart=${Date.now()}`);
  const results = await quiet(() => processDueReminders({ now: Date.parse(scheduledAt) - 30 * 60 * 1000 }));
  assert.equal(results.filter((item) => item.status === "Sent").length, 6, "both timings were sent late but before the interview");
  // After the interview time nothing is sent. (The application can only be booked again once the
  // first interview is no longer open.)
  const [first] = rows("recruitmentInterviews");
  database.put("recruitmentInterviews", first.id, { ...database.dump("recruitmentInterviews")[first.id], status: "Cancelled" });
  const late = await schedule(inDays(4));
  const tooLate = await quiet(() => reminders.processDueReminders({ now: Date.parse(database.dump("recruitmentInterviews")[late].scheduledAt) + 60_000 }));
  assert.ok(tooLate.every((item) => item.status === "Skipped"));
});

test("reminder settings: validated, and changes re-sync upcoming interviews", async () => {
  await schedule(inDays(3));
  assert.equal((await call("PUT", "/reminders/settings", { offsetsMinutes: [5], hrInApp: true, hrEmail: true, candidateEmail: false, candidateWhatsapp: false })).status, 400);
  assert.equal((await call("PUT", "/reminders/settings", { offsetsMinutes: [60], hrInApp: true })).status, 400);
  const saved = await call("PUT", "/reminders/settings", { offsetsMinutes: [120], hrInApp: true, hrEmail: false, candidateEmail: false, candidateWhatsapp: false });
  assert.equal(saved.status, 200, saved.text);
  assert.deepEqual(saved.json.data.synced, { created: 1, cancelled: 6 });
  const pending = reminderRows().filter((item) => item.status === "Pending");
  assert.deepEqual(pending.map((item) => [item.offsetMinutes, item.channel]), [[120, "in_app"]]);
});

test("interview statuses are validated and separate from application statuses", async () => {
  const interviewId = await schedule(inDays(3));
  assert.equal((await call("PATCH", `/data/recruitmentInterviews/${interviewId}`, { status: "Hired" })).status, 400);
  assert.equal((await call("PATCH", `/data/recruitmentInterviews/${interviewId}`, { status: "Completed" })).status, 200);
  assert.equal(database.dump("recruitmentApplications").app1.status, "Shortlisted", "neither scheduling nor completing an interview changes HR's status");
  assert.equal(rows("recruitmentEvents").length, 0, "no shortlist/rejection automation was triggered");
});
