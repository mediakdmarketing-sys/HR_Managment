// The 9-productive-hour rule, HR's nine columns on the server, and the import's check and
// duplicate handling. In-memory database; fictional employees only.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";
import { calculateAttendance, canonicalStatus, clockMinutes, durationMinutes } from "../utils/attendanceCalculation.js";
import { validateAttendanceRecord } from "../utils/attendanceValidation.js";

let database = createFakeFirestore();
mock.module("../config/firebase.js", {
  namedExports: {
    firestore: {
      collection: (name) => ({
        doc: (id) => database.collection(name).doc(id),
        get: () => database.collection(name).get(),
        where: (...args) => database.collection(name).where(...args),
      }),
      runTransaction: (work) => database.runTransaction(work),
    },
  },
});
const { importAttendanceRecords, getAttendanceRecords } = await import("../services/attendanceService.js");
// These sheets are written in the official time zone; a sheet with no stated zone is flagged instead (see attendanceTimezone.test.js).
const NY = { sourceTimeZone: "America/New_York" };

const day = (extra = {}) => ({
  recordType: "dailyDetailed", rowNumber: 2, employeeId: "EX1", date: "2026-11-02", day: "Mon",
  clockIn: "8:00 AM", clockOut: "6:00 PM", attendanceStatus: "Present", leave: "",
  hoursSource: "", breakSource: "1", productiveSource: "", ...extra,
});
const calc = (extra) => calculateAttendance(day(extra));
const summaryOf = ({ result, actualHours, shortfallHours }) => [result, actualHours, shortfallHours];

beforeEach(() => {
  database = createFakeFirestore({
    employees: {
      EX1: { name: "Quin Clean", email: "quin@example.test", department: "SEO" },
      EX2: { name: "Nila Fictional", email: "nila@example.test", department: "CSR" },
    },
  });
});

// Clock times that give the wanted number of hours from 6:00 AM.
const after = (hours) => {
  const minutes = 6 * 60 + Math.round(hours * 60);
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
};
const sheet = (hoursSource, breakSource, productiveSource, extra) =>
  calc({ clockIn: "6:00 AM", clockOut: after(Number(hoursSource)), hoursSource, breakSource, productiveSource, ...extra });

test("HR's Hours, Break and Productive examples: 9 or more is a Full Day, less is Short by the difference", () => {
  for (const [hours, breakSource, productive, expected] of [
    ["10.32", "1.00", "9.32", ["full_day", 9.32, 0]],
    ["10.33", "1.10", "9.23", ["full_day", 9.23, 0]],
    ["5.12", "0.62", "4.50", ["short", 4.5, 4.5]],
    ["8.08", "0.93", "7.15", ["short", 7.15, 1.85]],
    ["5.55", "0.72", "4.83", ["short", 4.83, 4.17]],
    ["6.50", "0.73", "5.77", ["short", 5.77, 3.23]],
    ["10.00", "1.00", "9.00", ["full_day", 9, 0]],
  ]) assert.deepEqual(summaryOf(sheet(hours, breakSource, productive)), expected, `${hours} - ${breakSource}`);
});

test("without Productivity the clocks and break decide, and the break comes off only once", () => {
  assert.deepEqual(summaryOf(calc()), ["full_day", 9, 0]);
  assert.deepEqual(summaryOf(calc({ breakSource: "2" })), ["short", 8, 1]);
  assert.deepEqual(summaryOf(calc({ clockOut: "5:00 PM", breakSource: "0" })), ["full_day", 9, 0]);
  assert.deepEqual(summaryOf(calc({ hoursSource: "10" })), ["full_day", 9, 0]);
});

test("a Half day is measured by its hours and its Status is left as HR wrote it", () => {
  const record = day({ attendanceStatus: "Half day", clockOut: "2:00 PM" });
  assert.deepEqual(summaryOf(calculateAttendance(record)), ["short", 5, 4]);
  assert.equal(record.attendanceStatus, "Half day");
  assert.deepEqual(summaryOf(calc({ attendanceStatus: "Half day" })), ["full_day", 9, 0]);
});

test("Saturday is a working day; Sunday keeps its hours but has no result or shortfall", () => {
  assert.deepEqual(summaryOf(calc({ date: "2026-11-07", day: "Sat", breakSource: "2" })), ["short", 8, 1]);
  const sunday = calc({ date: "2026-11-08", day: "Sun", breakSource: "2" });
  assert.deepEqual(summaryOf(sunday), ["not_calculated", 8, null]);
  assert.deepEqual([sunday.note, sunday.review], ["Sunday is a holiday", []]);
});

test("missing or contradicting values are not calculated, and the reason is given", () => {
  for (const [extra, reason] of [
    [{ breakSource: "" }, /Break is not recorded/],
    [{ breakSource: "", productiveSource: "9" }, /Break is not recorded/],
    [{ clockOut: "" }, /Clock Out is missing/],
    [{ clockIn: "" }, /Clock In is missing/],
    [{ attendanceStatus: "No clock out", clockOut: "" }, /Clock Out is missing/],
    [{ clockIn: "25:00" }, /Clock In "25:00" is not a valid time/],
    [{ clockIn: "6:00 PM", clockOut: "8:00 AM" }, /overnight shift/],
    [{ breakSource: "11" }, /Break is longer/],
    [{ hoursSource: "9" }, /Hours 9 does not match Clock In to Clock Out \(10 h\)/],
    [{ productiveSource: "8" }, /Productivity 8 does not match/],
    [{ hoursSource: "10", productiveSource: "10" }, /Productivity 10 does not match/],
  ]) {
    const result = calc(extra);
    assert.deepEqual(summaryOf(result), ["not_calculated", null, null], JSON.stringify(extra));
    assert.match(result.review.join(), reason);
  }
  for (const attendanceStatus of ["Absent", "Leave"]) {
    const away = calc({ attendanceStatus, clockIn: "", clockOut: "", breakSource: "" });
    assert.deepEqual([...summaryOf(away), away.review], ["not_calculated", null, null, []]);
  }
});

test("HR's sample sheet figures agree with its clock times", () => {
  for (const [clockIn, clockOut, hoursSource, breakSource, productiveSource, productive] of [
    ["7:08 AM", "1:21 PM", "6.22", "0.63", "5.58", 5.58],
    ["7:01 AM", "12:45 PM", "5.72", "0.50", "5.22", 5.22],
  ]) {
    const result = calc({ clockIn, clockOut, hoursSource, breakSource, productiveSource, attendanceStatus: "Half day" });
    assert.deepEqual([result.result, result.actualHours, result.review], ["short", productive, []]);
  }
});

test("overnight and two-way dates are pointed out", () => {
  // 05-06-26: 5 June is a Friday and 6 May a Wednesday, so the Day column settles it.
  assert.deepEqual(calc({ date: "2026-06-05", day: "Fri", dateSource: "05-06-26" }).review, []);
  // 01-07-26: 1 July and 7 January are both Wednesdays, so HR has to confirm.
  assert.match(calc({ date: "2026-07-01", day: "Wed", dateSource: "01-07-26" }).review.join(), /could also be 2026-01-07/);
});

test("typed rows need both clock times for a worked day", () => {
  const manual = (extra) => validateAttendanceRecord(day(extra), { requireClocks: true });
  assert.match(manual({ clockOut: "" }).error, /No clock out/);
  assert.equal(manual({ clockOut: "", attendanceStatus: "No clock out" }).error, undefined);
  assert.equal(manual({ clockIn: "", clockOut: "", attendanceStatus: "Leave" }).error, undefined);
  assert.equal(validateAttendanceRecord(day({ clockOut: "" })).error, undefined, "an imported sheet is kept and flagged instead");
});

test("clock and duration formats", () => {
  assert.deepEqual(["13:21", "1:21 PM", "1.21 PM", "12:00 AM", "12:00 PM"].map(clockMinutes), [801, 801, 801, 0, 720]);
  assert.deepEqual(["25:00", "13:00 PM", "1.21", "", "soon"].map(clockMinutes), [null, null, null, null, null]);
  assert.deepEqual(["1", "0.5", "1:30", "1h 30m", "45m"].map(durationMinutes), [60, 30, 90, 90, 45]);
  assert.equal(durationMinutes(""), null);
});

test("five statuses in any capitals or spacing; the day must match; optional values may be missing", () => {
  for (const [written, stored] of [["present", "Present"], ["  HALF   day ", "Half day"], ["absent", "Absent"], ["LEAVE", "Leave"], ["No Clock Out", "No clock out"]]) {
    assert.equal(canonicalStatus(written), stored);
    assert.equal(validateAttendanceRecord(day({ attendanceStatus: written })).value.attendanceStatus, stored);
  }
  assert.match(validateAttendanceRecord(day({ attendanceStatus: "Full day" })).error, /Status must be one of/);
  assert.match(validateAttendanceRecord(day({ day: "Tue" })).error, /2026-11-02 is a Monday/);
  const bare = validateAttendanceRecord(day({ hoursSource: undefined, breakSource: undefined, productiveSource: undefined }));
  assert.deepEqual([bare.error, bare.value.hoursSource, bare.value.breakSource, bare.value.productiveSource], [undefined, "", "", ""]);
  assert.match(validateAttendanceRecord(day({ productiveSource: "lots" })).error, /Productivity/);
  assert.match(validateAttendanceRecord(day({ hoursSource: "30" })).error, /Hours/);
});

test("the check saves nothing and reports ready, invalid and repeated rows", async () => {
  const rows = [
    day({ rowNumber: 2 }),
    day({ rowNumber: 3, employeeId: "", email: "nila@example.test", breakSource: "2" }),
    day({ rowNumber: 4 }),
    day({ rowNumber: 5, employeeId: "NOBODY" }),
  ];
  const check = await importAttendanceRecords(rows, "HR1", { dryRun: true, ...NY });
  assert.deepEqual([check.ready, check.duplicates, check.failed], [2, 1, 1]);
  assert.match(check.rows[0].message, /Quin Clean \(EX1\), 2026-11-02: Present, Full Day \(9 h\)/);
  assert.match(check.rows[1].message, /Short: 8 h productive, 1 h short/);
  assert.match(check.rows[2].message, /already in row 2/);
  assert.match(check.rows[3].message, /not found/);
  assert.deepEqual(database.dump("attendanceRecords"), {});
});

test("import keeps source values and the calculation, and never overwrites a day", async () => {
  const first = await importAttendanceRecords([day({ hoursSource: "10.00", productiveSource: "9.00" })], "HR1", NY);
  assert.deepEqual([first.imported, first.duplicates], [1, 0]);
  const saved = database.dump("attendanceRecords")["EX1_2026-11-02"];
  assert.deepEqual([saved.hoursSource, saved.breakSource, saved.productiveSource], ["10.00", "1", "9.00"]);
  assert.deepEqual([saved.calculation.actualHours, saved.calculation.result], [9, "full_day"]);
  assert.equal("workingHours" in saved, false, "the field payroll helpers read must not be added");

  const again = await importAttendanceRecords([day({ clockOut: "3:00 PM" })], "HR1", NY);
  assert.deepEqual([again.imported, again.duplicates], [0, 1]);
  assert.match(again.results[0].reason, /already has a record \(Present, 8:00 AM to 6:00 PM\)\. It is kept/);
  const preview = await importAttendanceRecords([day()], "HR1", { dryRun: true, ...NY });
  assert.deepEqual([preview.ready, preview.duplicates], [0, 1]);
  assert.equal(database.dump("attendanceRecords")["EX1_2026-11-02"].clockOut, "6:00 PM");
  assert.deepEqual(database.dump("attendanceMonthlySummaries"), {});
});

test("older records are shown with the same rule without being rewritten", async () => {
  database.put("attendanceRecords", "EX1_2026-10-01", { employeeId: "EX1", date: "2026-10-01", recordType: "dailyDetailed", clockIn: "8:00", clockOut: "17:00", breakSource: "0", attendanceStatus: "Full day" });
  database.put("attendanceRecords", "EX1_2026-10-02", { employeeId: "EX1", date: "2026-10-02", attendanceStatus: "Present", workingHours: 8, totalBreakTime: 1 });
  database.put("attendanceRecords", "EX1_2026-10-05", { ...day({ date: "2026-10-05", attendanceStatus: "Half day", clockOut: "2:00 PM" }), calculation: { ruleVersion: "9h-actual-v2", result: "pending_policy" } });
  const records = await getAttendanceRecords();
  assert.deepEqual([records[0].calculation.result, records[0].calculation.shortfallHours, records[0].attendanceStatus], ["short", 4, "Half day"]);
  records.shift();
  assert.deepEqual(records.map((record) => [record.date, record.calculation.result]), [["2026-10-02", "not_calculated"], ["2026-10-01", "full_day"]]);
  assert.equal(database.dump("attendanceRecords")["EX1_2026-10-01"].calculation, undefined);
});
