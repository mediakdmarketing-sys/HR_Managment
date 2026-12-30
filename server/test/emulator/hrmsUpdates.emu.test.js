// Department acknowledgement answers, employee profile photos and HR's nine-column attendance
// against the Firebase EMULATORS (real Firestore transactions, Storage and sign-in tokens,
// project "demo-hrms-test"). No email is sent. Fictional data only. Not the real project.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import express from "express";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth, storageBucket } = await import("../../config/firebase.js");
const { default: userRouter } = await import("../../routes/user.route.js");
const { default: attendanceRouter } = await import("../../routes/attendance.route.js");
const { createAcknowledgementQuestions } = await import("../../services/acknowledgementQuestions.js");
const { importAttendanceRecords } = await import("../../services/attendanceService.js");
const { parseHrAttendance } = await import("../../../client/src/utils/hrDailyAttendance.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const PASSWORD = "Test-pass-12345";
const HR_USER = { name: "Hana Admin", id: "HR1" };
const BUCKET = `${EMULATOR_PROJECT}.appspot.com`;
let server;
let base;
let tokens;

const person = async (id, name, email, role) => {
  const user = await firebaseAuth.createUser({ email, password: PASSWORD });
  await firestore.collection("employees").doc(id).set({ name, email, role, status: "Active", department: "SEO", uid: user.uid });
  const reply = await fetch(`http://${hosts.auth}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
  });
  return (await reply.json()).idToken;
};

before(async () => {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use("/api/users", userRouter);
  app.use("/api/attendance", attendanceRouter);
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api/users`;
});
after(() => server.close());

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`http://${hosts.auth}/emulator/v1/projects/${EMULATOR_PROJECT}/accounts`, { method: "DELETE" });
  tokens = {
    hr: await person("HR1", "Hana Admin", "hana@example.test", "HR"),
    employee: await person("EMP001", "Quin Clean", "quin@example.test", "Employee"),
  };
});

const call = async (token, method, route, body) => {
  const response = await fetch(`${base}${route}`, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, json: await response.json().catch(() => ({})) };
};
const stored = async (collection) => Object.fromEntries((await firestore.collection(collection).get()).docs.map((doc) => [doc.id, doc.data()]));
const objects = async (prefix) => (await storageBucket.getFiles({ prefix }))[0].map((file) => file.name);

test("[emulator] department questions and a candidate's answers are saved, replaced and removed correctly", async () => {
  const ack = createAcknowledgementQuestions({ database: firestore, bucket: storageBucket });
  await ack.saveCommon({ enabled: true, intro: "Thank you for applying for {{job_title}}.", closing: "Please reply.", signature: "HR", questions: [] }, HR_USER);
  const questions = [
    { id: "q_text", label: "Experience", text: "How many years of SEO experience do you have?", kind: "text", required: true, enabled: true },
    { id: "q_voice", label: "Voice", text: "Send a short voice recording.", kind: "voice", required: true, enabled: true },
  ];
  await ack.saveSet({ department: "SEO", ready: true, questions }, HR_USER);
  await ack.saveSet({ department: " seo ", ready: true, questions }, HR_USER);
  assert.equal((await ack.listSets()).length, 1, "the same department was saved twice");

  const job = { id: "job-1", title: "SEO Executive", department: "SEO" };
  const ready = await ack.plan({ job });
  assert.equal(ready.status, "ready");
  const other = await ack.plan({ job: { ...job, department: "CSR" } });
  assert.deepEqual([other.status, other.questions], ["needs_configuration", undefined]);

  const request = { application: { id: "app-1" }, candidate: { id: "cand-1" }, job, planResult: ready, simulated: true };
  await ack.openRequest(request);
  await ack.openRequest(request);
  assert.deepEqual(Object.keys(await stored("recruitmentAckResponses")), ["app-1"]);

  await ack.saveAnswers("app-1", { answers: { q_text: { text: "Three years" } } }, HR_USER);
  await ack.saveAnswers("app-1", { answers: { q_text: { text: "" } } }, HR_USER);
  assert.deepEqual((await ack.getResponse("app-1")).answers, {}, "a cleared answer was kept");

  const recording = { fileName: "intro.mp3", contentType: "audio/mpeg", bytes: Buffer.concat([Buffer.from("ID3"), Buffer.alloc(64, 1)]) };
  const first = (await ack.addRecording("app-1", "q_voice", recording, HR_USER)).answers.q_voice.storagePath;
  assert.deepEqual(await objects("recruitment/ack-responses/app-1/"), [first]);
  const second = (await ack.addRecording("app-1", "q_voice", recording, HR_USER)).answers.q_voice.storagePath;
  assert.deepEqual(await objects("recruitment/ack-responses/app-1/"), [second], "the replaced recording was not removed");

  // A browser without a server session cannot read the file: the rules deny every client.
  const direct = await fetch(`http://${hosts.storage}/v0/b/${BUCKET}/o/${encodeURIComponent(second)}?alt=media`);
  assert.equal(direct.status, 403);
  const rules = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\s+/g, " ").trim();
  assert.equal(rules("./storage.rules"), rules("../../../storage.rules"), "the emulator rules differ from the project's rules");

  await ack.removeRecording("app-1", "q_voice", HR_USER);
  assert.deepEqual(await objects("recruitment/ack-responses/app-1/"), []);
  assert.deepEqual((await ack.getResponse("app-1")).answers, {});
  await ack.addRecording("app-1", "q_voice", recording, HR_USER);
  await ack.removeForApplication("app-1");
  assert.deepEqual(await objects("recruitment/ack-responses/app-1/"), []);
  assert.deepEqual(await stored("recruitmentAckResponses"), {});
});

test("[emulator] only HR can add, read or remove a profile photo; a refused file keeps the old one", async () => {
  const png = { mime: "image/png", data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3, 4]).toString("base64") };
  for (const [token, status] of [[null, 401], [tokens.employee, 403]]) {
    assert.equal((await call(token, "PUT", "/EMP001/photo", png)).status, status);
    assert.equal((await call(token, "GET", "/photos?ids=EMP001")).status, status);
    assert.equal((await call(token, "DELETE", "/EMP001/photo")).status, status);
  }
  assert.deepEqual(await stored("profilePhotos"), {});

  assert.equal((await call(tokens.hr, "PUT", "/EMP001/photo", png)).status, 200);
  assert.equal((await call(tokens.hr, "PUT", "/EMP001/photo", { mime: "image/png", data: Buffer.from("not an image at all").toString("base64") })).status, 400);
  assert.equal((await call(tokens.hr, "PUT", "/NOBODY/photo", png)).status, 404);
  const listed = await call(tokens.hr, "GET", "/photos?ids=EMP001,HR1");
  assert.deepEqual(Object.keys(listed.json.data), ["EMP001"]);
  assert.equal(listed.json.data.EMP001.data, png.data);

  assert.equal((await call(tokens.hr, "DELETE", "/EMP001/photo")).status, 200);
  assert.deepEqual(await stored("profilePhotos"), {});
  const audit = Object.values(await stored("employeeAuditLog")).map((entry) => entry.action).sort();
  assert.deepEqual(audit, ["PROFILE_PHOTO_REMOVED", "PROFILE_PHOTO_UPDATED"]);
});

test("[emulator] a day's sheet for two employees: checked without saving, stored as written, never overwritten", async () => {
  const header = "Employee ID,Date,Day,Clock In,Clock Out,Status,Leave,Hours,Break,Productivity";
  const csv = (first) => [header, first, "HR1,01-12-26,Tue,7:01 AM,12:45 PM,half day,,5.72,0.50,5.22"].join("\r\n");
  const parse = (text) => parseHrAttendance(text);
  // The sheet is written in the official time zone; a sheet with no stated zone is flagged instead.
  const NY = { sourceTimeZone: "America/New_York" };
  const first = "EMP001,01-12-26,Tue,8:00 AM,6:00 PM,Present,,10.00,0.75,9.25";

  const preview = await importAttendanceRecords(parse(csv(first)), "HR1", { dryRun: true, ...NY });
  assert.deepEqual([preview.ready, preview.duplicates, preview.failed], [2, 0, 0], JSON.stringify(preview.rows));
  assert.deepEqual(await stored("attendanceRecords"), {});

  const result = await importAttendanceRecords(parse(csv(first)), "HR1", NY);
  assert.deepEqual([result.imported, result.duplicates, result.skipped, result.failed], [2, 0, 0, 0], JSON.stringify(result.results));
  const saved = await stored("attendanceRecords");
  assert.deepEqual(Object.keys(saved).sort(), ["EMP001_2026-12-01", "HR1_2026-12-01"]);
  const record = saved["EMP001_2026-12-01"];
  assert.deepEqual(
    [record.employeeName, record.clockIn, record.clockOut, record.attendanceStatus, record.hoursSource, record.breakSource, record.productiveSource],
    ["Quin Clean", "8:00 AM", "6:00 PM", "Present", "10.00", "0.75", "9.25"],
  );
  assert.deepEqual([record.calculation.result, record.calculation.actualHours, record.calculation.shortfallHours], ["full_day", 9.25, 0]);
  assert.deepEqual([saved["HR1_2026-12-01"].attendanceStatus, saved["HR1_2026-12-01"].calculation.result], ["Half day", "short"]);
  assert.equal("workingHours" in record, false);

  const again = await importAttendanceRecords(parse(csv("EMP001,01-12-26,Tue,9:00 AM,1:00 PM,Absent,,,,")), "HR1", NY);
  assert.deepEqual([again.imported, again.duplicates], [0, 2]);
  assert.deepEqual(await stored("attendanceRecords"), saved, "an existing record was overwritten");
  for (const untouched of ["payrollRecords", "attendanceMonthlySummaries"]) assert.deepEqual(await stored(untouched), {});
});

const attendance = async (token, method, route, body) => {
  const response = await fetch(`${base.replace("/api/users", "/api/attendance")}${route}`, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, json: await response.json().catch(() => ({})) };
};

test("[emulator] only HR can view, edit or delete attendance; every change is audited in the same transaction", async () => {
  const day = (extra = {}) => ({
    recordType: "dailyDetailed", rowNumber: 2, employeeId: "EMP001", date: "2026-12-01", day: "Tue", clockIn: "8:00 AM", clockOut: "6:00 PM",
    attendanceStatus: "Present", leave: "", hoursSource: "10.00", breakSource: "1", productiveSource: "9.00", ...extra,
  });
  const imported = await attendance(tokens.hr, "POST", "/import", { records: [day(), day({ rowNumber: 3, date: "2026-12-02", day: "Wed" })] });
  assert.equal(imported.status, 200, JSON.stringify(imported.json));
  const id = "EMP001_2026-12-01";
  const values = { date: "2026-12-01", day: "Tue", clockIn: "8:00 AM", clockOut: "5:00 PM", attendanceStatus: "Present", leave: "", hoursSource: "", breakSource: "1", productiveSource: "8.00" };
  const before = await stored("attendanceRecords");

  for (const [token, status] of [[null, 401], [tokens.employee, 403]]) {
    for (const [method, route, body] of [
      ["GET", "/"], ["GET", `/${id}`], ["GET", "/history?employeeId=EMP001&month=2026-12"],
      ["POST", "/import", { records: [day({ date: "2026-12-03", day: "Thu" })] }],
      ["PUT", `/${id}`, { version: 0, values }], ["DELETE", `/${id}`, { version: 0 }],
    ]) assert.equal((await attendance(token, method, route, body)).status, status, `${method} ${route} ${status}`);
  }
  assert.deepEqual(await stored("attendanceRecords"), before);
  assert.equal(Object.keys(await stored("attendanceAuditLog")).length, 2);

  const duplicate = await attendance(tokens.hr, "PUT", `/${id}`, { version: 0, values: { ...values, date: "2026-12-02", day: "Wed" } });
  assert.equal(duplicate.status, 409, JSON.stringify(duplicate.json));
  assert.equal((await attendance(tokens.hr, "PUT", `/${id}`, { version: 0, values: { ...values, day: "Fri" } })).status, 400);
  assert.deepEqual(await stored("attendanceRecords"), before, "a refused edit changed data");

  // Two HR users save the same version at once: one wins, the other is told.
  const both = await Promise.all([values, { ...values, clockOut: "4:00 PM" }].map((change) => attendance(tokens.hr, "PUT", `/${id}`, { version: 0, values: change })));
  assert.deepEqual(both.map((reply) => reply.status).sort(), [200, 409]);
  const edited = (await stored("attendanceRecords"))[id];
  assert.deepEqual([edited.version, edited.original.clockOut, edited.updatedBy], [1, "6:00 PM", { id: "HR1", name: "Hana Admin" }]);

  const view = await attendance(tokens.hr, "GET", `/${id}`);
  assert.deepEqual(view.json.data.history.map((entry) => [entry.action, entry.by.id]), [["created", "HR1"], ["updated", "HR1"]]);

  assert.equal((await attendance(tokens.hr, "DELETE", `/${id}`, { version: 1 })).status, 400, "a delete needs a reason");
  const reason = "Fictional row added by this test.";
  assert.equal((await attendance(tokens.hr, "DELETE", `/${id}`, { version: 0, reason })).status, 409, "a stale delete must be refused");
  assert.equal((await attendance(tokens.hr, "DELETE", `/${id}`, { version: 1, reason })).status, 200);
  assert.deepEqual(Object.keys(await stored("attendanceRecords")), ["EMP001_2026-12-02"]);
  const history = await attendance(tokens.hr, "GET", "/history?employeeId=EMP001&month=2026-12");
  assert.deepEqual(history.json.data.map((entry) => entry.action).sort(), ["created", "created", "deleted", "updated"]);
  assert.deepEqual(await stored("payrollRecords"), {});
});
