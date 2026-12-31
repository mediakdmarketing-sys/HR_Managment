// Phase 3A.4: money helpers, date expansion and the pure payroll engine. Fictional figures only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { calculatePay, classifyRecord, CONFLICT_BLOCKER, PAYROLL_RULE_VERSION } from "../services/payrollEngine.js";
import { calculateAttendance } from "../utils/attendanceCalculation.js";
import { datesBetween, workingDatesBetween } from "../utils/leaveDays.js";
import { divideHalfUp, fromCents, shareOfCents, toCents, toCount } from "../utils/money.js";
import { CUTOVER_MONTH, isSystemMonth, workingDatesInMonth } from "../utils/payrollPeriod.js";

const LKR = { amount: 40000, currency: "LKR" };
const JAN = workingDatesInMonth("2027-01");

// A saved daily record with its calculation, as Attendance stores it.
const daily = (date, over = {}) => {
  const record = { employeeId: "EMP900", recordType: "dailyDetailed", date, attendanceStatus: "Present", clockIn: "09:00", clockOut: "19:00", breakSource: "1:00", ...over };
  return { ...record, calculation: calculateAttendance(record) };
};
const absent = (date) => daily(date, { attendanceStatus: "Absent", clockIn: "", clockOut: "", breakSource: "" });
// A day from 09:00 with a one hour break, ending at clockOut, optionally with HR's Productivity figure.
const worked = (date, clockOut, productive) => daily(date, { clockOut, ...(productive ? { productiveSource: productive } : {}) });
const short = (date, clockOut) => daily(date, { clockOut });
const fullMonth = (dates = JAN) => dates.map((date) => daily(date));
const runExactly = (records, over = {}) => calculatePay({ month: "2027-01", salary: LKR, records, ...over });
// Only verified hours are paid, so a test about one day's deduction has every other working day worked.
const filled = (records, month = "2027-01") => [...records, ...workingDatesInMonth(month).filter((date) => !records.some((item) => item.date === date)).map((date) => daily(date))];
const run = (records, over = {}) => runExactly(filled(records), over);
const paidAt = (dates, records) => records.filter((record) => !dates.includes(record.date));

// ---------- money ----------
test("money is read from its decimal text as whole cents; anything finer or unclear is refused", () => {
  assert.equal(toCents(40000), 4000000n);
  assert.equal(toCents("40,000.00"), 4000000n);
  assert.equal(toCents("0.1"), 10n);
  assert.equal(toCents(1538.46), 153846n);
  assert.equal(toCents(999999999999.99), 99999999999999n, "a huge value stays exact");
  for (const bad of [0.1 + 0.2, "1.005", -1, "-1", "", null, undefined, "abc", 1e21, Number.NaN, Infinity]) assert.throws(() => toCents(bad), RangeError, String(bad));
  assert.equal(fromCents(3846154n), "38461.54");
  assert.equal(fromCents(5n), "0.05");
  assert.throws(() => toCount(1.5), RangeError);
  assert.throws(() => toCount(-1), RangeError);
});

test("an exact half cent goes UP (not to even, not truncated)", () => {
  assert.equal(divideHalfUp(1n, 2n), 1n);
  assert.equal(divideHalfUp(5n, 2n), 3n, "half-to-even would give 2");
  assert.equal(divideHalfUp(249n, 100n), 2n);
  // Worked example 22: 52,500 x 11,340 s / (24 x 32,400 s) = 765.625 exactly.
  assert.equal(fromCents(shareOfCents(toCents(52500), 11340, 24 * 32400)), "765.63");
  assert.equal(fromCents(shareOfCents(toCents("0.01"), 1, 2)), "0.01");
  assert.equal(fromCents(shareOfCents(toCents("0.01"), 1, 3)), "0.00");
});

test("the engine and the money helpers contain no floating-point money arithmetic", () => {
  const money = readFileSync(fileURLToPath(new URL("../utils/money.js", import.meta.url)), "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
  assert.doesNotMatch(money, /parseFloat|Math\.|toFixed|\* ?100\b|\/ ?100\b(?!n)|Number\(/);
  const engine = readFileSync(fileURLToPath(new URL("../services/payrollEngine.js", import.meta.url)), "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
  const calculation = engine.slice(engine.indexOf("export const calculatePay"));
  assert.doesNotMatch(calculation, /parseFloat|Math\.|toFixed|Number\(|\d\.\d/);
  assert.doesNotMatch(engine, /collection\(|firestore|runTransaction|\.update\(|\.delete\(|fetch\(/i, "the engine is pure");
});

test("leave date expansion is plain date text and never guesses", () => {
  assert.deepEqual(datesBetween("2027-01-30", "2027-02-02"), ["2027-01-30", "2027-01-31", "2027-02-01", "2027-02-02"]);
  assert.deepEqual(workingDatesBetween("2027-01-18", "2027-01-24").length, 6, "Sunday is not a working day");
  for (const [start, end] of [["", "2027-01-01"], ["2027-02-30", "2027-03-01"], ["2027-01-02", "2027-01-01"], ["2027-01-01", "2031-01-01"]]) assert.deepEqual(datesBetween(start, end), []);
});

test("the cut-over is January 2027", () => {
  assert.equal(CUTOVER_MONTH, "2027-01");
  assert.equal(isSystemMonth("2026-12"), false);
  assert.equal(isSystemMonth("2027-01"), true);
  assert.equal(isSystemMonth("2027-13"), false);
});

// ---------- the calculation ----------
test("N is the Monday-to-Saturday count of the month: January 2027 has 26, February 24, December 2026 27", () => {
  assert.equal(runExactly([]).workingDays, 26);
  assert.equal(calculatePay({ month: "2027-02", salary: LKR }).workingDays, 24);
  assert.equal(calculatePay({ month: "2026-12", salary: LKR }).workingDays, 27);
  assert.equal(runExactly([]).ruleVersion, PAYROLL_RULE_VERSION);
});

test("T1: no attendance at all pays nothing, without a blocker or a generated day", () => {
  const result = runExactly([]);
  assert.deepEqual([result.netPay, result.deductions.unverified, result.payableSeconds], ["0.00", "40000.00", 0]);
  assert.deepEqual(result.blockers, []);
  assert.ok(result.days.every((day) => day.effect === "none" && day.reason === "no_record"));
});

test("example 1: every date at nine hours or more pays in full; extra hours are ignored (examples 4)", () => {
  assert.equal(run(fullMonth()).netPay, "40000.00");
  const eleven = fullMonth();
  eleven[0] = daily(JAN[0], { clockOut: "21:00" });
  assert.equal(run(eleven).netPay, "40000.00");
});

test("T4 and examples 2 and 18: an explicit Absent deducts exactly one day each", () => {
  const one = run([...paidAt([JAN[1]], fullMonth()), absent(JAN[1])]);
  assert.deepEqual([one.absentDays, one.deductions.absence, one.netPay], [1, "1538.46", "38461.54"]);
  const three = run([absent(JAN[1]), absent(JAN[2]), absent(JAN[3])]);
  assert.deepEqual([three.deductions.absence, three.netPay], ["4615.38", "35384.62"], "rounded once per category");
  assert.equal(run([absent(JAN[1]), absent(JAN[2])]).deductions.absence, "3076.92");
  assert.equal(run(JAN.slice(0, 5).map(absent)).netPay, "32307.69");
  assert.equal(run(JAN.slice(13).map(absent)).netPay, "20000.00", "example 47: thirteen explicit absences");
});

test("examples 3, 23, 24 and 44: short time is the exact shortfall in seconds", () => {
  const three = run([short(JAN[0], "17:00"), short(JAN[1], "17:30")]);
  assert.deepEqual([three.shortSeconds, three.deductions.shortTime, three.netPay], [12600, "598.29", "39401.71"]);
  const exact = run([worked(JAN[0], "15:50")]);
  assert.deepEqual([exact.shortSeconds, exact.deductions.shortTime, exact.netPay], [11400, "541.31", "39458.69"]);
  const reported = run([worked(JAN[0], "15:35", "5.58")]);
  assert.deepEqual([reported.shortSeconds, reported.deductions.shortTime, reported.netPay], [12312, "584.62", "39415.38"]);
  const eight = run([worked(JAN[0], "18:00")]);
  assert.deepEqual([eight.shortSeconds, eight.deductions.shortTime], [3600, "170.94"], "no half-day rule");
  assert.equal(eight.hourlyRate, "170.94");
  assert.equal(eight.dailyRate, "1538.46");
});

test("example 22: an exact half cent in the month goes up", () => {
  const result = calculatePay({ month: "2027-02", salary: { amount: 52500, currency: "LKR" }, records: filled([worked("2027-02-01", "15:51")], "2027-02") });
  assert.deepEqual([result.shortSeconds, result.deductions.shortTime, result.netPay], [11340, "765.63", "51734.37"]);
});

test("example 5 and the December example: the three categories are rounded separately and added", () => {
  const leave = { [JAN[3]]: { paid: false, reason: "LEAVE_POLICY_MISSING" } };
  const result = run([absent(JAN[1]), short(JAN[0], "15:30")], { leave });
  assert.deepEqual([result.deductions.absence, result.deductions.unpaidLeave, result.deductions.shortTime, result.deductions.total, result.netPay],
    ["1538.46", "1538.46", "598.29", "3675.21", "36324.79"]);
  const december = workingDatesInMonth("2026-12");
  const d9 = calculatePay({ month: "2026-12", salary: LKR, records: filled([absent(december[1]), worked(december[0], "18:00")], "2026-12"), leave: { [december[2]]: { paid: false } } });
  assert.deepEqual([d9.deductions.absence, d9.deductions.shortTime, d9.deductions.unpaidLeave, d9.deductions.total, d9.netPay], ["1481.48", "164.61", "1481.48", "3127.57", "36872.43"]);
});

test("T5: incomplete, unconfirmed, flagged and mismatching records are not verified hours: not paid, not a blocker", () => {
  const cases = {
    noClockOut: daily(JAN[0], { attendanceStatus: "No clock out", clockOut: "" }),
    missingClockOut: daily(JAN[1], { clockOut: "" }),
    unconfirmedZone: daily(JAN[2], { timeZoneStatus: "unconfirmed", clockOut: "12:00" }),
    conflicting: daily(JAN[3], { clockOut: "12:00", productiveSource: "8:00" }),
    olderImport: daily(JAN[4], { recordType: "monthly" }),
  };
  // A short day that carries a review flag is not an HR-approved decision.
  const flagged = short(JAN[5], "17:00");
  flagged.calculation = { ...flagged.calculation, review: ["HR to confirm"] };
  // A record saved before whole seconds existed, whose recomputed time does not reproduce its stored hours.
  const older = short(JAN[6], "17:00");
  older.calculation = { ruleVersion: older.calculation.ruleVersion, result: "short", actualHours: 6.5, shortfallHours: 2.5, review: [] };
  assert.equal(classifyRecord(older).reason, "ATTENDANCE_RESULT_MISMATCH");
  const result = run([...Object.values(cases), flagged, older]);
  assert.deepEqual([result.deductions.unverified, result.netPay], ["10769.23", "29230.77"], "seven unverified days");
  assert.deepEqual(result.blockers, []);
  assert.equal(result.days.filter((day) => day.effect === "none").length, 7);
});

test("a record saved before whole seconds existed that does reproduce its hours is used with exact seconds", () => {
  const older = short(JAN[0], "17:00");
  delete older.calculation.productiveSeconds;
  delete older.calculation.shortfallSeconds;
  const before = JSON.stringify(older);
  assert.deepEqual(classifyRecord(older), { effect: "short", shortSeconds: 7200, secondsRounded: false });
  assert.equal(JSON.stringify(older), before, "the stored record is not changed");
});

test("T6 and T8: status Leave without approved leave is not verified work; Sundays and other months are ignored", () => {
  const status = daily(JAN[0], { attendanceStatus: "Leave", clockIn: "", clockOut: "" });
  assert.equal(run([status, absent("2027-01-03"), absent("2027-02-01"), absent("2026-12-31")]).netPay, "38461.54");
});

test("an Absent day with clock times is a conflict until HR confirms Absent for those values", () => {
  const record = daily(JAN[0], { attendanceStatus: "Absent" });
  assert.equal(classifyRecord(record).effect, "absent_conflict");
  const conflictReview = { decision: "absent", date: record.date, clockIn: record.clockIn, clockOut: record.clockOut };
  assert.equal(classifyRecord({ ...record, conflictReview }).effect, "absent");
  assert.equal(classifyRecord({ ...record, conflictReview: { ...conflictReview, clockOut: "" } }).effect, "absent_conflict");
});

test("two records for one date count only when they mean the same thing", () => {
  assert.equal(run([absent(JAN[0]), absent(JAN[0])]).absentDays, 1);
  const mixed = run([absent(JAN[0]), daily(JAN[0])]);
  assert.equal(mixed.absentDays, 0);
  assert.equal(mixed.days[0].reason, "conflicting_records");
});

test("T15, T16, T20 and D29: only an explicit paid grant is paid; approval never converts unpaid leave", () => {
  const leave = { [JAN[0]]: { paid: true, reason: "PAID_HOLIDAY" }, [JAN[1]]: { paid: false, reason: "LEAVE_APPROVAL_NOT_IN_ADVANCE" }, [JAN[2]]: { approved: true }, [JAN[3]]: { paid: "yes" }, "2027-01-03": { paid: false } };
  const result = run([daily(JAN[1])], { leave });
  assert.deepEqual([result.unpaidLeaveDays, result.deductions.unpaidLeave], [3, "4615.38"], "Sunday leave counts nothing");
  assert.equal(result.days[0].effect, "paid_leave");
  assert.equal(result.days[1].reason, "LEAVE_APPROVAL_NOT_IN_ADVANCE");
  assert.deepEqual(result.blockers, [], "leave classification is never a blocker");
});

test("T17: five unpaid leave dates deduct 7,692.31 for those dates only", () => {
  const leave = Object.fromEntries(JAN.slice(0, 5).map((date) => [date, { paid: false }]));
  const result = run(fullMonth(), { leave });
  assert.deepEqual([result.deductions.unpaidLeave, result.netPay], ["7692.31", "32307.69"]);
});

test("row 9: an open conflict blocks that month and lists its dates", () => {
  const result = run(fullMonth(), { conflicts: [JAN[10]], leave: { [JAN[10]]: { paid: false } } });
  assert.deepEqual([result.blockers[0].code, result.blockers[0].dates, result.unpaidLeaveDays], [CONFLICT_BLOCKER, [JAN[10]], 0]);
});

test("example 43: additions are added after the deductions and are never part of the deduction base", () => {
  const result = run([absent(JAN[0])], { additions: [{ label: "Bonus", amount: "5,000.00", reason: "Project delivery" }] });
  assert.deepEqual([result.deductions.total, result.additionsTotal, result.netPay], ["1538.46", "5000.00", "43461.54"]);
  assert.equal(run([]).additionsTotal, "0.00", "none is created automatically");
  assert.throws(() => run([], { additions: [{ amount: -1 }] }), RangeError);
});

test("net pay never goes below zero before additions", () => {
  const leave = Object.fromEntries(JAN.map((date) => [date, { paid: false }]));
  const result = run([], { leave, salary: { amount: "100.01", currency: "LKR" } });
  assert.equal(result.netPay, "0.00");
});

test("earned so far counts only the working days up to today", () => {
  // March 2027 has 27 working days; the 1st to the 3rd have passed, one of them without a record.
  const records = ["2027-03-01", "2027-03-02"].map((date) => ({ date, attendanceStatus: "Present", calculation: { result: "full_day", productiveSeconds: 32400, shortfallSeconds: 0, review: [] } }));
  const month = { month: "2027-03", salary: { amount: "27000", currency: "LKR" }, records };
  assert.equal(calculatePay({ ...month, today: "2027-03-04" }).earnedToDate, "2000.00");
  assert.equal(calculatePay({ ...month, today: "2027-02-28" }).earnedToDate, "0.00");
});
