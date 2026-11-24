// The employment end date of an archived employee. It is kept in the employee's `lastWorkingDate`,
// the one date that attendance, Leave Days, payroll and leave links already read.
import { canonicalStatus } from "./attendanceCalculation.js";

const REAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
// A day marked Absent or Leave is not a day the person worked.
const NOT_WORKED = new Set(["Absent", "Leave"]);

export const endDateOf = (employee) => {
  const date = String(employee?.lastWorkingDate || "").trim();
  return REAL_DATE.test(date) ? date : "";
};

/** The latest day, up to `upTo`, on which the employee's attendance says they worked. "" if none. */
export const latestWorkedDate = (records, upTo) => (records || [])
  .filter((record) => REAL_DATE.test(String(record.date || "")) && record.date <= upTo && !NOT_WORKED.has(canonicalStatus(record.attendanceStatus)))
  .map((record) => record.date)
  .sort()
  .at(-1) || "";

/**
 * The end date to use when HR archives: a date HR already entered is kept, otherwise the latest
 * attendance day, otherwise the day of archiving.
 */
export const endDateAtArchive = ({ employee, records, today }) => {
  const entered = endDateOf(employee);
  if (entered) return { date: entered, source: "manual" };
  const worked = latestWorkedDate(records, today);
  return worked ? { date: worked, source: "latest_attendance" } : { date: today, source: "archive_date" };
};

const isCalendarDate = (date) => REAL_DATE.test(date) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;

/** Why `date` cannot be an archived employee's end date, or "" when it can. */
export const endDateProblem = ({ employee, date, records, today }) => {
  if (!date) return "An archived employee needs an employment end date.";
  if (!REAL_DATE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || !isCalendarDate(date)) return "Enter a valid employment end date.";
  if (date > today) return "The employment end date of an archived employee cannot be in the future.";
  const joined = String(employee?.joiningDate || "").trim();
  if (REAL_DATE.test(joined) && date < joined) return `The employment end date cannot be before the joining date (${joined}).`;
  const later = (records || []).filter((record) => REAL_DATE.test(String(record.date || "")) && record.date > date).map((record) => record.date).sort();
  if (later.length) return `There ${later.length === 1 ? "is an attendance record" : `are ${later.length} attendance records`} after ${date} (latest ${later.at(-1)}). Choose a later end date, or delete the wrong records first.`;
  return "";
};

/** Why attendance may not be added on `date` for this employee, or "". */
export const afterEmploymentProblem = (employee, date) => {
  const end = employee?.status === "Archived" ? endDateOf(employee) : "";
  return end && date > end ? `This employee is archived and their last working date is ${end}.` : "";
};
