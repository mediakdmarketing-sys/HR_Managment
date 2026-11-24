// One employee's daily attendance for a hand-entered payroll month, as payroll pays it.
//
// Company policy: employees are paid for the verified payable hours they worked, and for the paid leave of
// the company leave policy (see leaveEntitlement.js). A worked day pays its productive hours, up to the 9
// required (no overtime; the unpaid break is already taken off). Absent, unpaid leave, Sunday, an open
// conflict or hours that cannot be calculated pay nothing. A past working day with no record at all is a
// Leave Day, unpaid. This only reads attendance records: payroll never writes them, and no record is
// created for a Leave Day.
import { createHash } from "node:crypto";
import { absentConflictOf, calculateAttendance, canonicalStatus, REQUIRED_SECONDS } from "./attendanceCalculation.js";
import { isSundayDate } from "./officialTime.js";
import { workingDatesInMonth } from "./payrollPeriod.js";

const kindOf = (record, calculation) => {
  if (isSundayDate(record.date)) return "sunday";
  if (absentConflictOf(record)?.state === "unresolved") return "conflict";
  const status = canonicalStatus(record.attendanceStatus);
  if (status === "Absent") return "absent";
  if (status === "Leave") return "leave";
  if (calculation.result === "full_day") return "full";
  return calculation.result === "short" ? "short" : "unverified";
};

const payableOf = (kind, calculation) => {
  if (kind === "full") return REQUIRED_SECONDS;
  return kind === "short" ? REQUIRED_SECONDS - calculation.shortfallSeconds : 0;
};

/**
 * `records` are one employee's.
 *   paidLeave    { "YYYY-MM-DD": { fraction, name } }: company-policy paid holidays and approved paid leave;
 *   unpaidLeave  [date]: approved leave that is not paid, shown as such;
 *   today, startDate, endDate: a working day before today, inside the employment, with no record is a Leave Day.
 *     Without `today` nothing is classified as missing.
 */
export const attendanceSheetOf = (records, period, { paidLeave = {}, unpaidLeave = [], today = "", startDate = "", endDate = "" } = {}) => {
  const own = records
    .filter((record) => String(record.date || "").startsWith(`${period}-`))
    .sort((a, b) => a.date.localeCompare(b.date));

  const recordedDays = own.map((record) => {
    const calculation = calculateAttendance(record);
    const kind = kindOf(record, calculation);
    return {
      date: record.date,
      status: record.attendanceStatus || "",
      clockIn: record.clockIn || "",
      clockOut: record.clockOut || "",
      totalHours: calculation.actualHours !== null && calculation.breakHours !== null ? Math.round((calculation.actualHours + calculation.breakHours) * 100) / 100 : null,
      breakHours: calculation.breakHours,
      productiveHours: calculation.actualHours,
      workedSeconds: calculation.productiveSeconds || 0,
      payableSeconds: payableOf(kind, calculation),
      kind,
      note: calculation.review?.join("; ") || calculation.note || "",
    };
  });
  // Two records for one date never pay that date twice: the smaller figure stands.
  const byDate = new Map();
  for (const day of recordedDays) {
    byDate.set(day.date, byDate.has(day.date) ? Math.min(byDate.get(day.date), day.payableSeconds) : day.payableSeconds);
  }

  const workingDates = workingDatesInMonth(period);
  const employed = (date) => (!startDate || date >= startDate) && (!endDate || date <= endDate);
  const added = [];
  const leaveDay = (date, kind, payableSeconds, note) => ({ date, status: "", clockIn: "", clockOut: "", totalHours: null, breakHours: null, productiveHours: null, workedSeconds: 0, payableSeconds, kind, note });
  for (const date of workingDates) {
    if (!employed(date)) continue;
    const grant = paidLeave[date];
    if (grant) {
      // Paid leave covers what was not worked, never more than the 9 hour day.
      const granted = Math.round(REQUIRED_SECONDS * (grant.fraction > 0 && grant.fraction < 1 ? grant.fraction : 1));
      const payable = Math.min(REQUIRED_SECONDS, (byDate.get(date) || 0) + granted);
      byDate.set(date, payable);
      const own = recordedDays.filter((day) => day.date === date);
      if (own.length) own.forEach((day) => Object.assign(day, { payableSeconds: payable, kind: "paid_leave", note: grant.name }));
      else added.push(leaveDay(date, "paid_leave", payable, grant.name));
    } else if (!byDate.has(date) && today && date < today) {
      added.push(leaveDay(date, "leave_day", 0, unpaidLeave.includes(date) ? "Approved leave, unpaid" : "No attendance record: unpaid Leave Day"));
    }
  }
  const days = [...recordedDays, ...added].sort((a, b) => a.date.localeCompare(b.date));

  const count = (kind) => days.filter((day) => day.kind === kind).length;
  const requiredSeconds = workingDates.length * REQUIRED_SECONDS;
  const payableSeconds = [...byDate.values()].reduce((sum, seconds) => sum + seconds, 0);
  const counts = {
    recordedDays: recordedDays.length,
    workingDays: workingDates.length,
    missingDays: added.filter((day) => day.kind === "leave_day").length,
    paidLeaveDays: count("paid_leave"),
    fullDays: count("full"),
    shortDays: count("short"),
    absentDays: count("absent"),
    // Every Leave Day once: recorded as Leave, or a past working day with no record.
    leaveDays: count("leave") + count("leave_day"),
    unverifiedDays: count("unverified"),
    conflictDays: count("conflict"),
    workedSeconds: days.reduce((sum, day) => sum + day.workedSeconds, 0),
    requiredSeconds,
    payableSeconds,
    shortfallSeconds: requiredSeconds - payableSeconds,
  };

  // Changes whenever something payroll reads from the month's records changes.
  const fingerprint = createHash("sha256")
    // Leave Days carry no pay and appear as time passes, so they do not mark a saved payroll as changed.
    .update(JSON.stringify(days.filter((day) => day.kind !== "leave_day").map((day) => [day.date, day.status, day.clockIn, day.clockOut, day.productiveHours, day.kind, day.payableSeconds])))
    .digest("hex")
    .slice(0, 32);

  return { days, counts, fingerprint };
};
