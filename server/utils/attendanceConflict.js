// Unresolved "Absent with clock times" days of a payroll month. While one is open the day is neither
// an absence nor a worked day, and that employee's month cannot be confirmed or paid. Sundays are
// not working days, so they never hold up pay.
import { ABSENT_CONFLICT_MESSAGE, absentConflictOf } from "./attendanceCalculation.js";

export const ABSENT_CONFLICT_BLOCKER = "ATTENDANCE_ABSENT_CONFLICT";

const isSunday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay() === 0;

/** The open conflicts among one employee's records for `period` (YYYY-MM), oldest first. */
export const conflictDaysOf = (records, period) => records
  .filter((record) => String(record.date || "").startsWith(`${period}-`) && !isSunday(record.date) && absentConflictOf(record)?.state === "unresolved")
  .map((record) => ({ date: record.date, status: record.attendanceStatus, clockIn: record.clockIn || "", clockOut: record.clockOut || "" }))
  .sort((a, b) => a.date.localeCompare(b.date));

export const conflictBlocker = (days) => ({
  code: ABSENT_CONFLICT_BLOCKER,
  message: ABSENT_CONFLICT_MESSAGE,
  action: "Open the day in Attendance and confirm Absent or Worked.",
  dates: days.map((day) => day.date),
  days,
});
