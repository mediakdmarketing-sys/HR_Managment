// Phase 3A.1: exact whole-second productive time and shortfall. In-memory database; fictional
// employees only. A frozen copy of the Phase 1 calculation (fixtures/attendanceCalculation.baseline.js)
// is the reference for the golden-corpus test: every pre-existing field must stay identical.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";
import { absentConflictOf, ABSENT_CONFLICT_MESSAGE, calculateAttendance, durationMinutes, durationSeconds, exactTimeOf, REQUIRED_SECONDS } from "../utils/attendanceCalculation.js";
import { calculateAttendance as baselineCalculate } from "./fixtures/attendanceCalculation.baseline.js";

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
const { getRecord, updateRecord } = await import("../services/attendanceRecordService.js");

const NY = { sourceTimeZone: "America/New_York" };
const day = (extra = {}) => ({
  recordType: "dailyDetailed", rowNumber: 2, employeeId: "EX1", date: "2026-11-02", day: "Mon",
  clockIn: "8:00 AM", clockOut: "6:00 PM", attendanceStatus: "Present", leave: "",
  hoursSource: "", breakSource: "1", productiveSource: "", ...extra,
});
const exact = (extra) => {
  const { productiveSeconds, shortfallSeconds, secondsRounded } = calculateAttendance(day(extra));
  return [productiveSeconds, shortfallSeconds, secondsRounded];
};

test("durationSeconds converts every supported format exactly", () => {
  const cases = [["5.58", 20088], ["7.5", 27000], ["8.99", 32364], ["9", 32400], ["0", 0], ["3:10", 11400], ["8h 30m", 30600], ["8h", 28800], ["45m", 2700], ["30s", 30], ["0.01", 36]];
  for (const [text, seconds] of cases) assert.deepEqual(durationSeconds(text), { seconds, rounded: false }, text);
  assert.equal(durationSeconds("soon"), null);
  assert.equal(durationSeconds(""), null);
  assert.equal(durationSeconds("1:75"), null);
});

test("an input finer than one second is rounded half up once and reported", () => {
  assert.deepEqual(durationSeconds("0.0001"), { seconds: 0, rounded: true }); // 0.36 s
  assert.deepEqual(durationSeconds("0.00014"), { seconds: 1, rounded: true }); // 0.504 s: just over half
  assert.deepEqual(durationSeconds("0.000139"), { seconds: 1, rounded: true }); // 0.5004 s
  assert.deepEqual(durationSeconds("0.0001388"), { seconds: 0, rounded: true }); // 0.49968 s: just under half
  // Exactly half a second: 0.5 s = 0.5 / 3600 h is not a finite decimal, so build it from clock instants.
  const half = calculateAttendance(day({
    timeZoneStatus: "official", clockInAt: "2026-11-02T13:00:00.000Z", clockOutAt: "2026-11-02T23:00:00.500Z", breakSource: "1", hoursSource: "", productiveSource: "",
  }));
  assert.deepEqual([half.productiveSeconds, half.secondsRounded], [32401, true], "36000.5 s span minus 3600 s break, half up");
  const under = calculateAttendance(day({
    timeZoneStatus: "official", clockInAt: "2026-11-02T13:00:00.000Z", clockOutAt: "2026-11-02T23:00:00.499Z", breakSource: "1",
  }));
  assert.deepEqual([under.productiveSeconds, under.secondsRounded], [32400, true]);
});

test("whole-second inputs are never flagged as rounded", () => {
  for (const extra of [{}, { productiveSource: "9" }, { productiveSource: "5.58" }, { productiveSource: "8h 30m" }, { productiveSource: "45m" }, { productiveSource: "30s" }]) {
    assert.equal(calculateAttendance(day(extra)).secondsRounded, false, JSON.stringify(extra));
  }
});

// A sheet row whose clock times agree with HR's Productivity (clock in 6:00 AM, a 1 h break).
const agreeing = (productiveSource, clockOut) => exact({ clockIn: "6:00 AM", clockOut, breakSource: "1", productiveSource });
test("the documented examples: 3.5 h, 3 h 09 min, 3 h 10 min and 5.58 h", () => {
  assert.deepEqual(agreeing("3.5", "10:30 AM"), [12600, 19800, false]); // 5 h 30 min short
  assert.deepEqual(agreeing("3:09", "10:09 AM"), [11340, 21060, false]); // short by 5 h 51 min
  assert.deepEqual(agreeing("3:10", "10:10 AM"), [11400, 21000, false]);
  assert.deepEqual(agreeing("5.58", "12:35 PM"), [20088, 12312, false]); // 3 h 25 min 12 s short
});

test("eight productive hours are exactly one hour short; nine or more has no shortfall", () => {
  assert.deepEqual(exact({ clockOut: "5:00 PM" }), [28800, 3600, false]);
  assert.deepEqual(exact({ clockOut: "6:00 PM" }), [32400, 0, false]);
  assert.deepEqual(exact({ clockOut: "8:00 PM" }), [39600, 0, false], "hours above nine earn nothing and have no shortfall");
  assert.equal(calculateAttendance(day({ clockOut: "6:00 PM" })).requiredSeconds, REQUIRED_SECONDS);
});

test("HR's Productivity wins over the clock times, as before", () => {
  assert.deepEqual(exact({ hoursSource: "10.00", productiveSource: "9.00" }), [32400, 0, false]);
  assert.deepEqual(exact({ hoursSource: "10.00", productiveSource: "8.99" }), [32364, 36, false]);
});

test("a Sunday keeps the time worked but has no shortfall", () => {
  const c = calculateAttendance(day({ date: "2026-11-01", day: "Sun" }));
  assert.deepEqual([c.productiveSeconds, c.shortfallSeconds, c.result], [32400, null, "not_calculated"]);
  assert.equal(c.actualHours, 9);
});

test("a day with no result, an Absent or Leave day carries no seconds", () => {
  for (const extra of [{ clockOut: "" }, { attendanceStatus: "Absent", clockIn: "", clockOut: "" }, { attendanceStatus: "Leave", clockIn: "", clockOut: "" }]) {
    const c = calculateAttendance(day(extra));
    assert.deepEqual([c.productiveSeconds, c.shortfallSeconds, c.secondsRounded], [null, null, false], JSON.stringify(extra));
    assert.equal(c.requiredSeconds, REQUIRED_SECONDS);
  }
});

test("overnight and daylight-saving days are measured as real elapsed seconds", () => {
  // 2026-11-01 is the day the clocks go back in New York: 2:00 AM to 10:00 AM is 9 real hours.
  const back = calculateAttendance(day({ date: "2026-11-02", timeZoneStatus: "official", clockInAt: "2026-11-02T13:00:00.000Z", clockOutAt: "2026-11-02T23:00:00.000Z", breakSource: "1" }));
  assert.equal(back.productiveSeconds, 32400);
  const overnight = calculateAttendance(day({ timeZoneStatus: "official", clockInAt: "2026-11-02T22:00:00.000Z", clockOutAt: "2026-11-03T07:00:00.000Z", breakSource: "1", clockIn: "5:00 PM", clockOut: "2:00 AM" }));
  assert.deepEqual([overnight.productiveSeconds, overnight.shortfallSeconds], [28800, 3600]);
  // Spring forward (2027-03-14): 1:00 AM to 10:00 AM New York is 8 real hours.
  const forward = calculateAttendance(day({ date: "2027-03-14", day: "Sun", timeZoneStatus: "official", clockInAt: "2027-03-14T06:00:00.000Z", clockOutAt: "2027-03-14T14:00:00.000Z", breakSource: "1" }));
  assert.deepEqual([forward.productiveSeconds, forward.shortfallSeconds], [25200, null], "a Sunday keeps the time worked and has no shortfall");
  const forwardMonday = calculateAttendance(day({ date: "2027-03-15", day: "Mon", timeZoneStatus: "official", clockInAt: "2027-03-15T12:00:00.000Z", clockOutAt: "2027-03-15T22:00:00.000Z", breakSource: "1" }));
  assert.equal(forwardMonday.productiveSeconds, 32400);
});

test("the clock-time tolerance of 1.8 minutes still behaves as before", () => {
  const within = calculateAttendance(day({ hoursSource: "10.03", productiveSource: "9.03" }));
  assert.equal(within.result, "full_day");
  const outside = calculateAttendance(day({ hoursSource: "10.20", productiveSource: "9.20" }));
  assert.equal(outside.result, "not_calculated");
  assert.equal(outside.productiveSeconds, null);
});

test("an actual value just under nine hours stays Short, never silently Full", () => {
  // 8.99995 h is 32399.82 s: the result stays as the minute rule gives it, and the rounding is reported.
  const c = calculateAttendance(day({ productiveSource: "8.99995", clockOut: "6:00 PM" }));
  assert.equal(c.result, baselineCalculate(day({ productiveSource: "8.99995", clockOut: "6:00 PM" })).result);
  assert.equal(c.result, "short");
  assert.deepEqual([c.shortfallSeconds, c.secondsRounded], [0, true]);
  assert.equal(c.actualHours, 9, "the two-decimal hours are unchanged from Phase 1");
});

// ---- Golden corpus: the Phase 1 function against the new one on every pre-existing field ------

const PRE_EXISTING = ["ruleVersion", "actualHours", "shortfallHours", "breakHours", "result", "note", "review"];
const pick = (calculation) => Object.fromEntries(PRE_EXISTING.map((key) => [key, calculation[key]]));

const corpus = () => {
  const records = [];
  const clocks = ["", "6:00 AM", "8:00 AM", "9:15 AM", "1:21 PM", "13:21", "x", "11:59 PM"];
  const outs = ["", "1:00 PM", "5:00 PM", "6:00 PM", "7:30 PM", "12:05 AM", "17:61"];
  const durations = ["", "0", "1", "0.62", "1.10", "45m", "1h", "0:30", "bad"];
  const hours = ["", "8.08", "10.00", "10.33", "9", "7:30", "8h 30m"];
  const productives = ["", "4.50", "9.00", "9.32", "7.15", "5.58", "8h", "30s", "nope"];
  const statuses = ["Present", "Absent", "Leave", "No clock out", "Half day", "Weird"];
  const dates = ["2026-11-02", "2026-11-07", "2026-11-08", "2026-12-25"];
  let n = 0;
  for (const clockIn of clocks) for (const clockOut of outs) for (const breakSource of durations) {
    const record = day({ clockIn, clockOut, breakSource, hoursSource: hours[n % hours.length], productiveSource: productives[(n * 3) % productives.length], attendanceStatus: statuses[n % statuses.length], date: dates[n % dates.length] });
    records.push(record);
    n += 1;
  }
  for (let i = 0; i < 120; i += 1) {
    // Records placed in New York time, with instants.
    const start = Date.UTC(2026, 10, 2, 12 + (i % 4), (i * 7) % 60, 0);
    records.push(day({
      timeZoneStatus: "official", clockInAt: new Date(start).toISOString(), clockOutAt: new Date(start + (4 + (i % 9)) * 3600000 + i * 61000).toISOString(),
      breakSource: durations[i % durations.length], hoursSource: hours[i % hours.length], productiveSource: productives[i % productives.length],
    }));
  }
  // Records whose clock times, break and HR's own figures agree, so most of them have a result.
  const clock = (minutes) => `${Math.floor(minutes / 60) % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${minutes < 720 ? "AM" : "PM"}`;
  const breaks = [["1", 60], ["0.5", 30], ["45m", 45], ["1h", 60], ["0:30", 30]];
  for (let span = 90; span <= 14 * 60; span += 11) {
    const [breakSource, breakMinutes] = breaks[span % breaks.length];
    const productive = span - breakMinutes;
    const withHr = span % 3 === 0;
    records.push(day({
      clockIn: "6:00 AM", clockOut: clock(360 + span), breakSource,
      hoursSource: withHr ? (Math.round((span / 60) * 100) / 100).toFixed(2) : "",
      productiveSource: span % 2 === 0 ? (Math.round((productive / 60) * 100) / 100).toFixed(2) : "",
      date: dates[span % dates.length],
    }));
  }
  records.push(day({ timeZoneStatus: "unconfirmed" }), { recordType: "monthly", date: "2026-11-03", attendanceStatus: "Present" }, {});
  return records;
};

test("golden corpus: every pre-existing field is identical to the Phase 1 calculation", () => {
  const records = corpus();
  assert.ok(records.length > 600, `corpus has ${records.length} records`);
  let decided = 0;
  for (const record of records) {
    const before = baselineCalculate(record);
    const after = calculateAttendance(record);
    // The one approved difference: an Absent day with clock times now carries the conflict warning.
    const expected = absentConflictOf(record)
      ? { ...before, review: [...before.review.filter((item) => item !== "Clock times are recorded on a day marked Absent"), ABSENT_CONFLICT_MESSAGE] }
      : before;
    assert.deepEqual(pick(after), pick(expected), JSON.stringify(record));
    if (after.result !== "not_calculated") decided += 1;
    // The new fields only exist where the day has a result, and agree with the hours to within rounding.
    if (after.productiveSeconds === null) {
      assert.equal(after.shortfallSeconds, null);
      assert.equal(after.actualHours, null, "seconds exist wherever the hours do");
    } else {
      assert.ok(Math.abs(after.productiveSeconds / 3600 - after.actualHours) <= 0.0051, JSON.stringify(record));
      assert.ok(Number.isInteger(after.productiveSeconds));
      if (after.result === "not_calculated") assert.equal(after.shortfallSeconds, null, "a Sunday has no shortfall");
      else assert.ok(Number.isInteger(after.shortfallSeconds));
      if (after.result === "full_day") assert.equal(after.shortfallSeconds, 0, JSON.stringify(record));
    }
  }
  assert.ok(decided > 40, `only ${decided} decided records in the corpus`);
});

test("golden corpus: durationMinutes is untouched and agrees with durationSeconds", () => {
  for (const text of ["5.58", "7.5", "3:10", "8h 30m", "45m", "30s", "0.01", "9"]) {
    assert.ok(Math.abs(durationMinutes(text) * 60 - durationSeconds(text).seconds) < 1e-6, text);
  }
});

// ---- Integration: the saved record carries the seconds ----------------------------------------

beforeEach(() => {
  database = createFakeFirestore({ employees: { EX1: { name: "Quin Clean", email: "quin@example.test", department: "SEO" } } });
});

test("a saved record stores the new fields; the client cannot supply its own shortfall", async () => {
  await importAttendanceRecords([day({ clockOut: "5:00 PM", shortfallSeconds: 1, productiveSeconds: 99999 })], "HR1", { actorName: "Hana Admin", ...NY });
  const [stored] = Object.values(database.dump("attendanceRecords"));
  assert.equal(stored.calculation.productiveSeconds, 28800);
  assert.equal(stored.calculation.shortfallSeconds, 3600);
  assert.equal(stored.calculation.requiredSeconds, 32400);
  assert.equal(stored.calculation.secondsRounded, false);
  assert.equal(stored.shortfallSeconds, undefined, "a client-supplied seconds field is never stored");
  assert.equal(stored.productiveSeconds, undefined);
  const edited = await updateRecord("EX1_2026-11-02", { version: 0, values: { clockOut: "4:00 PM", shortfallSeconds: 5, calculation: { shortfallSeconds: 5 } } }, { id: "HR1", name: "Hana Admin" });
  assert.equal(edited.calculation.productiveSeconds, 25200);
  assert.equal(edited.calculation.shortfallSeconds, 7200, "editing recalculates, ignoring client-supplied seconds");
});

test("an older stored record loads unchanged and gets its exact time recomputed read-only", async () => {
  await importAttendanceRecords([day({ clockOut: "5:00 PM" })], "HR1", { actorName: "Hana Admin", ...NY });
  const key = "EX1_2026-11-02";
  const raw = database.dump("attendanceRecords")[key];
  // An older record: its stored calculation has none of the new fields.
  const older = { ...raw, calculation: Object.fromEntries(Object.entries(raw.calculation).filter(([field]) => !["productiveSeconds", "shortfallSeconds", "requiredSeconds", "secondsRounded"].includes(field))) };
  await database.collection("attendanceRecords").doc(key).set(older);
  const before = JSON.stringify(database.dump("attendanceRecords"));
  const loaded = await getRecord(key);
  assert.equal(loaded.record.calculation.productiveSeconds, 28800);
  assert.equal(loaded.record.calculation.shortfallSeconds, 3600);
  assert.equal(loaded.record.calculation.actualHours, older.calculation.actualHours, "every other stored value is unchanged");
  assert.equal(loaded.record.calculation.ruleVersion, older.calculation.ruleVersion);
  const list = await getAttendanceRecords({});
  assert.equal((list.records || list).find((record) => record.id === key).calculation.shortfallSeconds, 3600);
  assert.equal(JSON.stringify(database.dump("attendanceRecords")), before, "reading never rewrites a saved record");
});

test("exactTimeOf matches a fresh calculation for the same stored source fields", () => {
  const record = day({ clockIn: "6:00 AM", clockOut: "12:35 PM", productiveSource: "5.58" });
  assert.deepEqual(exactTimeOf(record), { productiveSeconds: 20088, shortfallSeconds: 12312, requiredSeconds: 32400, secondsRounded: false });
});
