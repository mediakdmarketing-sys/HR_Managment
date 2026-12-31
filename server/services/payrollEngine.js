// Payroll calculation engine (Phase 3A.4, rule version payroll-9h-v1). Pure: no database, no clock, no writes.
//
// Per working date (Monday to Saturday) the FIRST rule that applies wins:
//   1. an open approved-leave/attendance conflict (D4) is a real blocker;
//   2. an unresolved "Absent with clock times" day is a real blocker: neither absent nor worked;
//   3. leave classified paid for that date: no deduction;
//   4. leave classified unpaid for that date: one day of unpaid leave;
//   5. attendance HR recorded as Absent: one day of absence;
//   6. a complete attendance result: full day, no deduction; short, the exact shortfall in seconds;
//   7. a past working day of the employment with NO record at all: a LEAVE DAY, unpaid (effect "leave_day");
//      no attendance or leave record is created for it;
//   8. anything else (a day still to come, an incomplete or flagged record, status Leave without leave): NO VERIFIED
//      HOURS, so it is not paid (company policy: pay is only for payable hours). Not an absence, not a blocker.
// Each missed second is counted in exactly one category, so nothing is deducted twice. Nothing is generated.
// The leave classification of each date is an INPUT (see utils/leaveEntitlement.js). A part day of leave is applied
// first and attendance decides the rest of that day.
import { absentConflictOf, canonicalStatus, exactTimeOf, REQUIRED_SECONDS } from "../utils/attendanceCalculation.js";
import { conflictBlocker, conflictDaysOf } from "../utils/attendanceConflict.js";
import { fromCents, shareOfCents, toCents, toCount } from "../utils/money.js";
import { workingDatesInMonth } from "../utils/payrollPeriod.js";

export const PAYROLL_RULE_VERSION = "payroll-hours-v3";
export const CONFLICT_BLOCKER = "ATTENDANCE_LEAVE_CONFLICT";

const hasReview = (calculation) => Array.isArray(calculation?.review) && calculation.review.length > 0;

/**
 * The exact figures of one stored record. A record saved before whole seconds existed is recomputed from its own
 * source fields (never stored); if that does not reproduce the hours HR sees, the record is not used.
 */
const figuresOf = (record) => {
  const stored = record.calculation;
  if (!stored) return { state: "incomplete" };
  if (stored.productiveSeconds !== undefined) return { calculation: stored };
  const exact = exactTimeOf(record);
  const hours = exact.productiveSeconds === null ? null : Math.round((exact.productiveSeconds / 3600) * 100) / 100;
  const storedHours = stored.actualHours ?? null;
  if ((hours === null) !== (storedHours === null) || (hours !== null && Math.abs(hours - storedHours) > 0.005)) return { state: "mismatch" };
  return { calculation: { ...stored, ...exact } };
};

/** What one record means for pay: "absent_conflict", "absent", "full_day", "short" (with seconds) or no effect (with why). */
export const classifyRecord = (record) => {
  if (!record) return { effect: "none", reason: "no_record" };
  const status = canonicalStatus(record.attendanceStatus) || String(record.attendanceStatus || "").trim();
  if (absentConflictOf(record)?.state === "unresolved") return { effect: "absent_conflict" };
  if (status === "Absent") return { effect: "absent" };
  if (status === "Leave") return { effect: "none", reason: "leave_status_without_approved_leave" };
  const figures = figuresOf(record);
  if (figures.state === "mismatch") return { effect: "none", reason: "ATTENDANCE_RESULT_MISMATCH" };
  const calculation = figures.calculation;
  if (!calculation || hasReview(calculation) || !["full_day", "short"].includes(calculation.result)) return { effect: "none", reason: "incomplete" };
  if (calculation.result === "full_day") return { effect: "full_day" };
  if (!Number.isSafeInteger(calculation.shortfallSeconds) || calculation.shortfallSeconds < 0 || calculation.shortfallSeconds > REQUIRED_SECONDS) return { effect: "none", reason: "incomplete" };
  return { effect: "short", shortSeconds: calculation.shortfallSeconds, secondsRounded: calculation.secondsRounded === true };
};

// What HR sees of the day's attendance beside its effect on pay. It takes no part in any amount.
const timesOf = (records) => {
  const [record] = records || [];
  if (!record) return {};
  const calculation = record.calculation || {};
  return { clockIn: record.clockIn || "", clockOut: record.clockOut || "", breakHours: calculation.breakHours ?? null, productiveHours: calculation.actualHours ?? null };
};

// Several records for one date count only when they all mean the same thing.
const classifyDate = (records) => {
  if (records.length === 0) return classifyRecord(null);
  const [first, ...rest] = records.map(classifyRecord);
  return rest.every((other) => other.effect === first.effect && other.shortSeconds === first.shortSeconds) ? first : { effect: "none", reason: "conflicting_records" };
};

/**
 * One employee's month.
 *   salary     { amount, currency }: from the payroll-strict Salary Terms check;
 *   records    that employee's attendance records (other dates and Sundays are ignored);
 *   leave      { "YYYY-MM-DD": { paid: boolean, fraction?, reason? } }: ONLY approved leave and paid holidays, already
 *              classified. A fraction below 1 is a part day of leave; attendance then decides the rest of the day;
 *   conflicts  dates with an open approved-leave/attendance conflict;
 *   additions  [{ label, amount, reason }]: HR-entered, never created automatically.
 */
export const calculatePay = ({ month, salary, records = [], leave = {}, conflicts = [], additions = [], today = "", startDate = "", endDate = "" }) => {
  const workingDates = workingDatesInMonth(month);
  if (workingDates.length === 0) throw new RangeError("A month (YYYY-MM) is required");
  const salaryCents = toCents(salary?.amount);
  const byDate = new Map();
  for (const record of records) {
    if (!byDate.has(record.date)) byDate.set(record.date, []);
    byDate.get(record.date).push(record);
  }
  const openConflicts = new Set(conflicts);
  const absentConflicts = conflictDaysOf(records, month);
  const unreviewed = new Set(absentConflicts.map((day) => day.date));
  const blockedDates = [];
  const days = [];
  // Everything deducted is counted in exact seconds of the 9 hour day, so part days stay exact.
  let absentSeconds = 0;
  let unpaidLeaveSeconds = 0;
  let shortSeconds = 0;
  let unverifiedSeconds = 0;
  let secondsRounded = false;
  let missingDays = 0;
  // Seconds paid for the working days up to today, noted when the first later day is reached.
  let daysToDate = 0;
  let earnedSeconds = null;
  const paidSoFar = () => daysToDate * REQUIRED_SECONDS - absentSeconds - unpaidLeaveSeconds - shortSeconds - unverifiedSeconds;

  for (const date of workingDates) {
    if (today && date > today) earnedSeconds ??= paidSoFar();
    else daysToDate += 1;
    if (openConflicts.has(date)) {
      blockedDates.push(date);
      unverifiedSeconds += REQUIRED_SECONDS;
      days.push({ date, effect: "conflict" });
      continue;
    }
    if (unreviewed.has(date)) {
      unverifiedSeconds += REQUIRED_SECONDS;
      days.push({ date, effect: "absent_conflict" });
      continue;
    }
    const classified = Object.hasOwn(leave, date) ? leave[date] : null;
    let covered = 0;
    let leaveFields = {};
    if (classified) {
      // Only an explicit grant is paid; anything not exactly `paid: true` is unpaid (D19h).
      const paid = classified.paid === true;
      const fraction = classified.fraction > 0 && classified.fraction < 1 ? classified.fraction : 1;
      // Hundredths of the day, read from the decimal text: 9 hours is a whole multiple of 100 seconds.
      covered = (REQUIRED_SECONDS / 100) * parseInt(String(toCents(fraction)), 10);
      if (!paid) unpaidLeaveSeconds += covered;
      leaveFields = { leave: paid ? "paid" : "unpaid", leaveFraction: fraction, ...(classified.reason ? { reason: classified.reason } : {}) };
      if (covered >= REQUIRED_SECONDS) {
        days.push({ date, effect: paid ? "paid_leave" : "unpaid_leave", ...leaveFields });
        continue;
      }
    }
    let day = classifyDate(byDate.get(date) || []);
    const rest = REQUIRED_SECONDS - covered;
    if (day.reason === "no_record" && !classified && date < today && (!startDate || date >= startDate) && (!endDate || date <= endDate)) {
      day = { effect: "leave_day" };
      unpaidLeaveSeconds += rest;
      missingDays += 1;
    }
    if (day.effect === "absent") absentSeconds += rest;
    if (day.effect === "none") unverifiedSeconds += rest;
    if (day.effect === "short") {
      const missed = day.shortSeconds > covered ? day.shortSeconds - covered : 0;
      shortSeconds += missed;
      secondsRounded = secondsRounded || day.secondsRounded === true;
    }
    days.push({ date, ...day, ...leaveFields, ...timesOf(byDate.get(date)) });
  }

  earnedSeconds ??= paidSoFar();
  const workingDays = workingDates.length;
  const monthSeconds = toCount(workingDays) * toCount(REQUIRED_SECONDS);
  const absence = shareOfCents(salaryCents, absentSeconds, monthSeconds);
  const unpaidLeave = shareOfCents(salaryCents, unpaidLeaveSeconds, monthSeconds);
  const shortTime = shareOfCents(salaryCents, shortSeconds, monthSeconds);
  const unverified = shareOfCents(salaryCents, unverifiedSeconds, monthSeconds);
  const totalDeductions = absence + unpaidLeave + shortTime + unverified;
  const requiredSeconds = workingDays * REQUIRED_SECONDS;
  const payableSeconds = requiredSeconds - absentSeconds - unpaidLeaveSeconds - shortSeconds - unverifiedSeconds;
  const absentDays = absentSeconds / REQUIRED_SECONDS;
  const unpaidLeaveDays = unpaidLeaveSeconds / REQUIRED_SECONDS;
  const added = additions.map((item) => ({ label: String(item.label || ""), reason: String(item.reason || ""), cents: toCents(item.amount) }));
  const additionsTotal = added.reduce((sum, item) => sum + item.cents, 0n);
  const afterDeductions = salaryCents > totalDeductions ? salaryCents - totalDeductions : 0n;

  return {
    ruleVersion: PAYROLL_RULE_VERSION,
    month,
    currency: salary.currency,
    workingDays,
    salary: fromCents(salaryCents),
    // Rates are shown rounded; the arithmetic takes exact shares of the salary, which is the same hourly basis.
    dailyRate: fromCents(shareOfCents(salaryCents, 1, workingDays)),
    hourlyRate: fromCents(shareOfCents(salaryCents, 1, workingDays * 9)),
    absentDays,
    unpaidLeaveDays,
    missingDays,
    shortSeconds,
    unverifiedSeconds,
    workedSeconds: records.filter((record) => String(record.date || "").startsWith(`${month}-`)).reduce((sum, record) => sum + (figuresOf(record).calculation?.productiveSeconds || 0), 0),
    requiredSeconds,
    payableSeconds,
    secondsRounded,
    deductions: { absence: fromCents(absence), unpaidLeave: fromCents(unpaidLeave), shortTime: fromCents(shortTime), unverified: fromCents(unverified), total: fromCents(totalDeductions) },
    additions: added.map((item) => ({ label: item.label, reason: item.reason, amount: fromCents(item.cents) })),
    additionsTotal: fromCents(additionsTotal),
    netPay: fromCents(afterDeductions + additionsTotal),
    // The part of the salary earned by the working days up to today (additions not included).
    earnedToDate: fromCents(shareOfCents(salaryCents, today ? earnedSeconds : 0, monthSeconds)),
    blockers: [
      ...(blockedDates.length ? [{ code: CONFLICT_BLOCKER, message: "Approved leave and recorded work disagree and HR has not finished deciding.", action: "Complete both conflict stages.", dates: blockedDates }] : []),
      ...(absentConflicts.length ? [conflictBlocker(absentConflicts)] : []),
    ],
    days,
  };
};
