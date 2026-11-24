// Attendance placed in New York time, against the Firebase EMULATORS (real Firestore transactions,
// which refuse values the in-memory test database accepts, such as undefined fields). Project
// "demo-hrms-test". No email is sent. Fictional data only. Not the real project.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EMULATOR_PROJECT, assertEmulatorOnly, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { importAttendanceRecords, getAttendanceRecords } = await import("../../services/attendanceService.js");
const { updateRecord, deleteRecord, getRecord } = await import("../../services/attendanceRecordService.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const NY = "America/New_York";
const LK = "Asia/Colombo";
const HR = { id: "HR1", name: "Hana Admin" };

const row = (extra = {}) => ({
  recordType: "dailyDetailed", rowNumber: 2, employeeId: "EX1", date: "2026-12-01", day: "Tue",
  clockIn: "6:30 PM", clockOut: "4:30 AM", attendanceStatus: "Present", leave: "",
  hoursSource: "10", breakSource: "1", productiveSource: "", ...extra,
});
const stored = async (collection) => Object.fromEntries((await firestore.collection(collection).get()).docs.map((doc) => [doc.id, doc.data()]));

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("employees").doc("EX1").set({ name: "Quin Clean", email: "quin@example.test", department: "SEO", status: "Active" });
});

test("[emulator] a Sri Lanka sheet is saved in New York time with its original text, and read back unchanged", async () => {
  const result = await importAttendanceRecords([row()], HR.id, { sourceTimeZone: LK, actorName: HR.name });
  assert.deepEqual([result.imported, result.failed], [1, 0], JSON.stringify(result.results));
  const record = (await stored("attendanceRecords"))["EX1_2026-12-01"];
  assert.deepEqual(
    [record.date, record.clockIn, record.clockOut, record.clockInAt, record.clockOutAt, record.clockOutDate, record.timeZone, record.timeZoneStatus, record.sourceTimeZone],
    ["2026-12-01", "8:00 AM", "6:00 PM", "2026-12-01T13:00:00.000Z", "2026-12-01T23:00:00.000Z", "2026-12-01", NY, "official", LK],
  );
  assert.deepEqual(record.source, { timeZone: LK, date: "2026-12-01", day: "Tue", clockIn: "6:30 PM", clockOut: "4:30 AM" });
  assert.deepEqual([record.calculation.result, record.calculation.actualHours, record.calculation.shortfallHours], ["full_day", 9, 0]);

  const [listed] = await getAttendanceRecords();
  assert.deepEqual(listed.calculation, record.calculation, "a current record is not recalculated on read");
  const audit = Object.values(await stored("attendanceAuditLog"));
  assert.equal(audit[0].after.timeZone, "New York time (sheet in Sri Lanka time)");
});

test("[emulator] a sheet with no stated zone is saved flagged, and HR's confirmation places it and moves its day", async () => {
  await importAttendanceRecords([row({ date: "2026-12-02", day: "Wed", clockIn: "1:00 AM", clockOut: "11:00 AM" })], HR.id, { actorName: HR.name });
  let all = await stored("attendanceRecords");
  assert.deepEqual(Object.keys(all), ["EX1_2026-12-02"]);
  assert.deepEqual([all["EX1_2026-12-02"].timeZoneStatus, all["EX1_2026-12-02"].calculation.result, "clockInAt" in all["EX1_2026-12-02"]], ["unconfirmed", "not_calculated", false]);

  const values = { date: "2026-12-02", day: "Wed", clockIn: "1:00 AM", clockOut: "11:00 AM", attendanceStatus: "Present", leave: "", hoursSource: "10", breakSource: "1", productiveSource: "" };
  const confirmed = await updateRecord("EX1_2026-12-02", { version: 0, values: { ...values, confirmTimeZone: LK } }, HR);
  assert.equal(confirmed.id, "EX1_2026-12-01");
  all = await stored("attendanceRecords");
  assert.deepEqual(Object.keys(all), ["EX1_2026-12-01"], "the record moved; none was left behind");
  assert.deepEqual([all["EX1_2026-12-01"].clockIn, all["EX1_2026-12-01"].clockOut, all["EX1_2026-12-01"].clockOutDate, all["EX1_2026-12-01"].calculation.result], ["2:30 PM", "12:30 AM", "2026-12-02", "full_day"]);
  assert.equal("timeZoneReview" in all["EX1_2026-12-01"], false, "the flag was cleared");
  const { history } = await getRecord("EX1_2026-12-01");
  assert.deepEqual(history.map((entry) => entry.action), ["created", "updated"]);
  assert.deepEqual([history[1].before.timeZone, history[1].after.timeZone], ["not confirmed", "New York time (sheet in Sri Lanka time)"]);
});

test("[emulator] a night shift across midnight and a clock-change night are stored and measured in real time", async () => {
  const result = await importAttendanceRecords([
    row({ date: "2026-12-01", day: "Tue", clockIn: "10:00 PM", clockOut: "7:30 AM", hoursSource: "9.5", breakSource: "0.5" }),
    row({ rowNumber: 3, date: "2026-03-07", day: "Sat", clockIn: "8:00 PM", clockOut: "5:00 AM", hoursSource: "", breakSource: "0" }),
    row({ rowNumber: 4, date: "2026-03-08", day: "Sun", clockIn: "2:30 AM", clockOut: "10:00 AM", hoursSource: "", breakSource: "0" }),
  ], HR.id, { sourceTimeZone: NY });
  assert.deepEqual([result.imported, result.failed], [3, 0], JSON.stringify(result.results));
  const all = await stored("attendanceRecords");
  const night = all["EX1_2026-12-01"];
  assert.deepEqual([night.clockOutDate, night.calculation.result, night.calculation.actualHours], ["2026-12-02", "full_day", 9]);
  const spring = all["EX1_2026-03-07"];
  assert.deepEqual([spring.calculation.result, spring.calculation.actualHours, spring.calculation.shortfallHours], ["short", 8, 1]);
  const gap = all["EX1_2026-03-08"];
  assert.deepEqual([gap.timeZoneStatus, gap.calculation.result], ["unconfirmed", "not_calculated"], "a time that does not exist is flagged, not converted");
  assert.match(gap.timeZoneReview[0], /does not exist in New York time/);
});

test("[emulator] one working day is never saved twice, and an edit keeps the import's own record", async () => {
  await importAttendanceRecords([row({ clockIn: "8:00 AM", clockOut: "6:00 PM" })], HR.id, { sourceTimeZone: NY });
  const again = await importAttendanceRecords([row()], HR.id, { sourceTimeZone: LK });
  assert.deepEqual([again.imported, again.duplicates], [0, 1]);
  assert.equal(Object.keys(await stored("attendanceRecords")).length, 1);

  const values = { date: "2026-12-01", day: "Tue", clockIn: "8:00 AM", clockOut: "5:00 PM", attendanceStatus: "Present", leave: "", hoursSource: "9", breakSource: "1", productiveSource: "" };
  const edited = await updateRecord("EX1_2026-12-01", { version: 0, values }, HR);
  assert.deepEqual([edited.clockOutAt, edited.calculation.result, edited.calculation.shortfallHours], ["2026-12-01T22:00:00.000Z", "short", 1]);
  const deleted = await deleteRecord("EX1_2026-12-01", { version: 1, reason: "Wrong sheet was imported." }, HR);
  assert.equal(deleted.id, "EX1_2026-12-01");
  assert.deepEqual(await stored("attendanceRecords"), {});
  assert.equal(Object.keys(await stored("attendanceAuditLog")).length, 3, "created, updated and deleted are all recorded");
});
