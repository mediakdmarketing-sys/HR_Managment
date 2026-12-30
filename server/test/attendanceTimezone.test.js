// Attendance in the official time zone (New York): placing a sheet's times, the 9-productive-hour
// rule on the company's 10-hour shift with a 1-hour break, shifts that cross midnight, daylight
// saving, sheets with no stated zone, duplicates and edits. In-memory database; fictional
// employees only.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";
import { calculateAttendance, REQUIRED_MINUTES, RULE_VERSION, TIME_ZONE_RULE_VERSION } from "../utils/attendanceCalculation.js";
import { normalizeAttendanceTimes, resolveSourceTimeZone } from "../utils/attendanceTime.js";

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
const { updateRecord } = await import("../services/attendanceRecordService.js");

const NY = "America/New_York";
const LK = "Asia/Colombo";
const HR = { id: "HR1", name: "Hana Admin" };
const records = () => database.dump("attendanceRecords");
const audit = () => Object.values(database.dump("attendanceAuditLog"));

// A sheet row as the importer receives it. 1 December 2026 is a Tuesday.
const row = (extra = {}) => ({
  recordType: "dailyDetailed", rowNumber: 2, employeeId: "EX1", date: "2026-12-01", day: "Tue",
  clockIn: "8:00 AM", clockOut: "6:00 PM", attendanceStatus: "Present", leave: "",
  hoursSource: "10", breakSource: "1", productiveSource: "", ...extra,
});
const placed = (extra, zone = NY) => normalizeAttendanceTimes(row(extra), zone);
const outcome = (extra, zone = NY) => {
  const calculation = calculateAttendance(placed(extra, zone));
  return [calculation.result, calculation.actualHours, calculation.shortfallHours];
};

beforeEach(() => {
  database = createFakeFirestore({ employees: { EX1: { name: "Quin Clean", email: "quin@example.test", department: "SEO" } } });
});

test("the rule is 9 productive hours within a 10-hour shift: below 9 is short by the difference, 9 or more is a full day", () => {
  assert.equal(REQUIRED_MINUTES, 9 * 60);
  // 8:00 AM to 6:00 PM is 10 hours on shift; less the 1-hour break is 9 productive hours.
  assert.deepEqual(outcome({}), ["full_day", 9, 0]);
  // 8 productive hours: 1 hour is short (and is the hour that would be deducted from pay).
  assert.deepEqual(outcome({ clockOut: "5:00 PM", hoursSource: "9" }), ["short", 8, 1]);
  assert.deepEqual(outcome({ clockOut: "2:00 PM", hoursSource: "6", breakSource: "0.5" }), ["short", 5.5, 3.5]);
  // More than 9 is still a full day, with no shortfall and nothing extra: overtime is not calculated.
  const longer = calculateAttendance(placed({ clockOut: "7:30 PM", hoursSource: "11.5" }));
  assert.deepEqual([longer.result, longer.actualHours, longer.shortfallHours], ["full_day", 10.5, 0]);
  assert.equal(Object.keys(longer).some((key) => /overtime|extra|bonus|pay/i.test(key)), false);
});

test("a sheet in New York time keeps its text as written and stores the exact moments", () => {
  const saved = placed({});
  assert.deepEqual(
    [saved.date, saved.clockIn, saved.clockOut, saved.clockInAt, saved.clockOutAt, saved.clockOutDate],
    ["2026-12-01", "8:00 AM", "6:00 PM", "2026-12-01T13:00:00.000Z", "2026-12-01T23:00:00.000Z", "2026-12-01"],
  );
  assert.deepEqual([saved.timeZone, saved.timeZoneStatus, saved.sourceTimeZone, saved.clockOutNextDayInferred], [NY, "official", NY, false]);
  assert.equal(calculateAttendance(saved).ruleVersion, TIME_ZONE_RULE_VERSION);
});

test("daylight saving is applied from the date, not a fixed offset", () => {
  assert.equal(placed({ date: "2026-07-01", day: "Wed" }).clockInAt, "2026-07-01T12:00:00.000Z"); // EDT, UTC-4
  assert.equal(placed({}).clockInAt, "2026-12-01T13:00:00.000Z"); // EST, UTC-5
});

test("a sheet in Sri Lanka time is converted to New York time, and the original is kept", () => {
  // 6:30 PM to 4:30 AM in Sri Lanka is 8:00 AM to 6:00 PM in New York in winter.
  const saved = placed({ clockIn: "6:30 PM", clockOut: "4:30 AM" }, LK);
  assert.deepEqual([saved.date, saved.day, saved.clockIn, saved.clockOut, saved.clockOutDate], ["2026-12-01", "Tue", "8:00 AM", "6:00 PM", "2026-12-01"]);
  assert.deepEqual(saved.source, { timeZone: LK, date: "2026-12-01", day: "Tue", clockIn: "6:30 PM", clockOut: "4:30 AM" });
  assert.deepEqual([saved.sourceTimeZone, saved.timeZone, saved.clockOutNextDayInferred], [LK, NY, true]);
  const calc = calculateAttendance(saved);
  assert.deepEqual([calc.result, calc.actualHours, calc.shortfallHours, calc.review], ["full_day", 9, 0, []]);
  // In summer Sri Lanka is an hour further ahead of New York, so the same New York shift starts an hour earlier there.
  const summer = placed({ date: "2026-07-01", day: "Wed", clockIn: "5:30 PM", clockOut: "3:30 AM" }, LK);
  assert.deepEqual([summer.clockIn, summer.clockOut, summer.clockInAt], ["8:00 AM", "6:00 PM", "2026-07-01T12:00:00.000Z"]);
});

test("the New York working day can differ from the sheet's date, and Clock Out can fall on a later date", () => {
  const saved = placed({ date: "2026-12-02", day: "Wed", clockIn: "1:00 AM", clockOut: "11:00 AM" }, LK);
  assert.deepEqual([saved.date, saved.day, saved.clockIn, saved.clockOut, saved.clockOutDate], ["2026-12-01", "Tue", "2:30 PM", "12:30 AM", "2026-12-02"]);
  assert.equal(saved.source.date, "2026-12-02", "the sheet's own date is kept");
  assert.deepEqual(outcome({ date: "2026-12-02", day: "Wed", clockIn: "1:00 AM", clockOut: "11:00 AM" }, LK), ["full_day", 9, 0]);
});

test("Sunday is decided in New York time", () => {
  // Monday 2:00 AM in Sri Lanka is still Sunday afternoon in New York: a holiday with no result or shortfall.
  const sunday = calculateAttendance(placed({ date: "2026-12-07", day: "Mon", clockIn: "2:00 AM", clockOut: "11:00 AM", hoursSource: "9", breakSource: "0" }, LK));
  assert.equal(placed({ date: "2026-12-07", day: "Mon", clockIn: "2:00 AM", clockOut: "11:00 AM", hoursSource: "9", breakSource: "0" }, LK).date, "2026-12-06");
  assert.deepEqual([sunday.result, sunday.actualHours, sunday.shortfallHours, sunday.note], ["not_calculated", 9, null, "Sunday is a holiday"]);
});

test("a shift that crosses midnight is measured from Clock In to the Clock Out that follows it", () => {
  const night = placed({ clockIn: "10:00 PM", clockOut: "7:30 AM", hoursSource: "9.5", breakSource: "0.5" });
  assert.deepEqual([night.date, night.clockOutDate, night.clockOutNextDayInferred], ["2026-12-01", "2026-12-02", true]);
  const calc = calculateAttendance(night);
  assert.deepEqual([calc.result, calc.actualHours, calc.review], ["full_day", 9, []]);
  // With Hours blank nothing confirms the next-day reading, so it is pointed out for HR rather than trusted silently.
  const unchecked = calculateAttendance(placed({ clockIn: "10:00 PM", clockOut: "7:30 AM", hoursSource: "", breakSource: "0.5" }));
  assert.deepEqual([unchecked.result, unchecked.actualHours], ["full_day", 9]);
  assert.match(unchecked.review.join(" "), /read as the next day/);
  // Equal times are not a 24-hour shift.
  const same = calculateAttendance(placed({ clockIn: "8:00 AM", clockOut: "8:00 AM", hoursSource: "" }));
  assert.equal(same.result, "not_calculated");
});

test("the day the clocks change is measured in real time", () => {
  // 8:00 PM Saturday to 5:00 AM Sunday is nine clock hours, but one hour is skipped when clocks go forward.
  const spring = calculateAttendance(placed({ date: "2026-03-07", day: "Sat", clockIn: "8:00 PM", clockOut: "5:00 AM", hoursSource: "", breakSource: "0" }));
  assert.deepEqual([spring.result, spring.actualHours, spring.shortfallHours], ["short", 8, 1]);
  // A sheet claiming 9 hours for that night disagrees with the clock times and is flagged instead of trusted.
  const claimed = calculateAttendance(placed({ date: "2026-03-07", day: "Sat", clockIn: "8:00 PM", clockOut: "5:00 AM", hoursSource: "9", breakSource: "0" }));
  assert.equal(claimed.result, "not_calculated");
  assert.match(claimed.review.join(" "), /Hours 9 does not match/);
  // When clocks go back the same night is ten hours long.
  const fall = calculateAttendance(placed({ date: "2026-10-31", day: "Sat", clockIn: "8:00 PM", clockOut: "5:00 AM", hoursSource: "", breakSource: "0" }));
  assert.deepEqual([fall.result, fall.actualHours, fall.shortfallHours], ["full_day", 10, 0]);
});

test("a time that does not exist, or happens twice, is flagged and not converted", () => {
  const missing = placed({ date: "2026-03-08", day: "Sun", clockIn: "2:30 AM", clockOut: "10:00 AM", hoursSource: "" });
  assert.equal(missing.timeZoneStatus, "unconfirmed");
  assert.match(missing.timeZoneReview[0], /does not exist in New York time/);
  assert.equal(missing.clockInAt, undefined);
  assert.deepEqual([missing.clockIn, missing.clockOut], ["2:30 AM", "10:00 AM"], "saved as written");
  const twice = placed({ date: "2026-11-01", day: "Sun", clockIn: "1:30 AM", clockOut: "10:00 AM", hoursSource: "" });
  assert.equal(twice.timeZoneStatus, "unconfirmed");
  assert.match(twice.timeZoneReview[0], /happens twice in New York time/);
  const calc = calculateAttendance(twice);
  assert.deepEqual([calc.result, calc.actualHours, calc.shortfallHours], ["not_calculated", null, null]);
  assert.match(calc.review.join(" "), /HR to confirm/);
});

test("a sheet with no stated time zone is saved as written, flagged for HR review, and not calculated", () => {
  for (const given of [undefined, "", "unknown", "UNKNOWN"]) {
    const { zone } = resolveSourceTimeZone(given);
    assert.equal(zone, null);
    const saved = normalizeAttendanceTimes(row(), zone);
    assert.deepEqual([saved.timeZoneStatus, saved.date, saved.clockIn, saved.clockOut, saved.clockInAt], ["unconfirmed", "2026-12-01", "8:00 AM", "6:00 PM", undefined]);
    const calc = calculateAttendance(saved);
    assert.deepEqual([calc.result, calc.actualHours, calc.shortfallHours, calc.note], ["not_calculated", null, null, "Time zone not confirmed"]);
    assert.match(calc.review.join(" "), /time zone .* not confirmed/i);
  }
  // A day with no times at all (Absent) is flagged too: the sheet's zone is a fact about the whole file.
  const absent = calculateAttendance(normalizeAttendanceTimes(row({ attendanceStatus: "Absent", clockIn: "", clockOut: "", hoursSource: "", breakSource: "" }), null));
  assert.equal(absent.review.length, 1);
  assert.deepEqual(resolveSourceTimeZone("Europe/London"), { error: 'Time zone "Europe/London" is not supported. Use America/New_York or Asia/Colombo, or leave it unknown to flag the records for HR review.' });
});

test("an Absent day in a placed sheet needs no conversion and keeps its date", () => {
  const absent = placed({ attendanceStatus: "Absent", clockIn: "", clockOut: "", hoursSource: "", breakSource: "" }, LK);
  assert.deepEqual([absent.timeZoneStatus, absent.date, absent.clockInAt], ["official", "2026-12-01", undefined]);
  assert.deepEqual(calculateAttendance(absent).review, []);
});

test("import: the sheet's zone decides how rows are saved, and an unsupported zone saves nothing", async () => {
  // No zone stated: saved, flagged, not calculated.
  const unknown = await importAttendanceRecords([row()], "HR1");
  assert.equal(unknown.imported, 1);
  assert.deepEqual([records()["EX1_2026-12-01"].timeZoneStatus, records()["EX1_2026-12-01"].calculation.result], ["unconfirmed", "not_calculated"]);
  database = createFakeFirestore({ employees: { EX1: { name: "Quin Clean", email: "quin@example.test", department: "SEO" } } });

  await assert.rejects(importAttendanceRecords([row()], "HR1", { sourceTimeZone: "Europe/London" }), { statusCode: 400, message: /not supported/ });
  assert.deepEqual(records(), {});

  const sri = await importAttendanceRecords([row({ clockIn: "6:30 PM", clockOut: "4:30 AM" })], "HR1", { sourceTimeZone: LK, actorName: HR.name });
  assert.equal(sri.imported, 1);
  const saved = records()["EX1_2026-12-01"];
  assert.deepEqual([saved.clockIn, saved.clockOut, saved.sourceTimeZone, saved.source.clockIn, saved.calculation.result], ["8:00 AM", "6:00 PM", LK, "6:30 PM", "full_day"]);
  assert.equal(audit()[0].after.timeZone, "New York time (sheet in Sri Lanka time)");
});

test("import preview says what a Sri Lanka row becomes in New York time", async () => {
  const preview = await importAttendanceRecords([row({ clockIn: "6:30 PM", clockOut: "4:30 AM" })], "HR1", { sourceTimeZone: LK, dryRun: true });
  assert.equal(preview.ready, 1);
  assert.match(preview.rows[0].message, /Full Day \(9 h\)/);
  assert.match(preview.rows[0].message, /Sri Lanka time 2026-12-01 6:30 PM to 4:30 AM is 2026-12-01 8:00 AM to 6:00 PM in New York time\./);
  assert.deepEqual(records(), {});
});

test("typed (manual) rows are always New York time, whatever zone the file option says", async () => {
  await importAttendanceRecords([row()], "HR1", { source: "manual", sourceTimeZone: LK });
  const saved = records()["EX1_2026-12-01"];
  assert.deepEqual([saved.sourceTimeZone, saved.clockIn, saved.clockInAt], [NY, "8:00 AM", "2026-12-01T13:00:00.000Z"]);
});

test("one working day is never saved twice, whichever zone the second sheet is in", async () => {
  await importAttendanceRecords([row()], "HR1", { sourceTimeZone: NY });
  // The same New York shift, written in Sri Lanka time, is the same working day.
  const again = await importAttendanceRecords([row({ clockIn: "6:30 PM", clockOut: "4:30 AM" })], "HR1", { sourceTimeZone: LK });
  assert.deepEqual([again.imported, again.duplicates], [0, 1]);
  assert.match(again.results[0].reason, /already has a record .* kept and not overwritten/);
  assert.equal(Object.keys(records()).length, 1);
});

test("records saved before time zones existed keep their rule, their values and their results", async () => {
  database.put("attendanceRecords", "EX1_2026-10-05", {
    ...row({ date: "2026-10-05", day: "Mon" }),
    employeeName: "Quin Clean", calculation: { ruleVersion: RULE_VERSION, result: "full_day", actualHours: 9, shortfallHours: 0, review: [], note: "" },
  });
  const [legacy] = await getAttendanceRecords();
  assert.equal(legacy.calculation.ruleVersion, RULE_VERSION, "not recalculated under the new rule version");
  assert.equal(legacy.timeZoneStatus, undefined);
  assert.equal(records()["EX1_2026-10-05"].timeZoneStatus, undefined, "nothing is written back");
  // A new record is held to the time-zone rule, and is not recalculated while it matches.
  await importAttendanceRecords([row()], "HR1", { sourceTimeZone: NY });
  const all = await getAttendanceRecords();
  assert.deepEqual(all.map((record) => record.calculation.ruleVersion), [TIME_ZONE_RULE_VERSION, RULE_VERSION]);
});

test("editing keeps the stored moments unless the date or a clock time changed", async () => {
  await importAttendanceRecords([row({ clockIn: "6:30 PM", clockOut: "4:30 AM" })], "HR1", { sourceTimeZone: LK });
  const original = records()["EX1_2026-12-01"];
  const same = { date: "2026-12-01", day: "Tue", clockIn: "8:00 AM", clockOut: "6:00 PM", attendanceStatus: "Present", leave: "", hoursSource: "10", breakSource: "1", productiveSource: "" };

  const noted = await updateRecord("EX1_2026-12-01", { version: 0, values: { ...same, leave: "note" } }, HR);
  assert.deepEqual([noted.clockInAt, noted.clockOutAt, noted.sourceTimeZone, noted.version], [original.clockInAt, original.clockOutAt, LK, 1]);
  assert.deepEqual(noted.source, original.source);

  // A corrected time is read as New York time; the import's own record (`source`) is not rewritten.
  const edited = await updateRecord("EX1_2026-12-01", { version: 1, values: { ...same, clockOut: "5:00 PM", hoursSource: "9" } }, HR);
  assert.deepEqual([edited.clockOutAt, edited.calculation.result, edited.calculation.shortfallHours], ["2026-12-01T22:00:00.000Z", "short", 1]);
  assert.deepEqual([edited.sourceTimeZone, edited.source.clockOut, edited.timeZoneStatus], [LK, "4:30 AM", "official"]);
  assert.equal(edited.clockInAt, original.clockInAt, "Clock In was not edited");
});

test("HR can confirm the time zone of a flagged record; the change is audited and the day may move", async () => {
  await importAttendanceRecords([row({ date: "2026-12-02", day: "Wed", clockIn: "1:00 AM", clockOut: "11:00 AM" })], "HR1");
  const flagged = records()["EX1_2026-12-02"];
  assert.equal(flagged.timeZoneStatus, "unconfirmed");
  const values = { date: "2026-12-02", day: "Wed", clockIn: "1:00 AM", clockOut: "11:00 AM", attendanceStatus: "Present", leave: "", hoursSource: "10", breakSource: "1", productiveSource: "" };

  const kept = await updateRecord("EX1_2026-12-02", { version: 0, values: { ...values, leave: "checking" } }, HR);
  assert.equal(kept.timeZoneStatus, "unconfirmed", "editing without naming a zone does not assign one");
  await assert.rejects(updateRecord("EX1_2026-12-02", { version: 1, values: { ...values, confirmTimeZone: "Mars/Olympus" } }, HR), { statusCode: 400 });

  const confirmed = await updateRecord("EX1_2026-12-02", { version: 1, values: { ...values, leave: "", confirmTimeZone: LK } }, HR);
  assert.equal(confirmed.id, "EX1_2026-12-01", "the New York working day is the 1st");
  assert.deepEqual([confirmed.date, confirmed.clockIn, confirmed.clockOut, confirmed.timeZoneStatus, confirmed.calculation.result], ["2026-12-01", "2:30 PM", "12:30 AM", "official", "full_day"]);
  assert.deepEqual(Object.keys(records()), ["EX1_2026-12-01"]);
  const entry = audit().filter((item) => item.action === "updated").at(-1);
  assert.deepEqual([entry.before.timeZone, entry.after.timeZone], ["not confirmed", "New York time (sheet in Sri Lanka time)"]);
  assert.equal(confirmed.original.clockIn, "1:00 AM", "the first saved text is kept");
});

test("an older record is edited as before; a time zone is only assigned when HR says so", async () => {
  database.put("attendanceRecords", "EX1_2026-10-05", {
    ...row({ date: "2026-10-05", day: "Mon" }), employeeName: "Quin Clean", historyId: "h1", version: 0,
    calculation: { ruleVersion: RULE_VERSION, result: "full_day", actualHours: 9, shortfallHours: 0, review: [], note: "" },
  });
  const values = { date: "2026-10-05", day: "Mon", clockIn: "8:00 AM", clockOut: "6:00 PM", attendanceStatus: "Present", leave: "", hoursSource: "10", breakSource: "1", productiveSource: "" };
  const edited = await updateRecord("EX1_2026-10-05", { version: 0, values: { ...values, leave: "x" } }, HR);
  assert.deepEqual([edited.timeZoneStatus, edited.clockInAt, edited.calculation.ruleVersion], [undefined, undefined, RULE_VERSION]);
  const confirmed = await updateRecord("EX1_2026-10-05", { version: 1, values: { ...values, confirmTimeZone: NY } }, HR);
  assert.deepEqual([confirmed.timeZoneStatus, confirmed.sourceTimeZone, confirmed.clockInAt, confirmed.calculation.ruleVersion], ["official", NY, "2026-10-05T12:00:00.000Z", TIME_ZONE_RULE_VERSION]);
});
