// The working calendar for a payroll month, from the same rules Attendance uses.
//
// Monday to Saturday are working days; Sunday is the weekly non-working day. A month is a calendar
// month of New York dates. Everything here works on date text (YYYY-MM-DD) and never on local
// midnight, so the result is the same on any server or browser time zone.
import { REQUIRED_MINUTES } from "./attendanceCalculation.js";
import { isSundayDate, officialToday } from "./officialTime.js";

/** Required productive hours per working day: the one figure Attendance and Payroll both use. */
export const REQUIRED_PRODUCTIVE_HOURS = REQUIRED_MINUTES / 60;

export const isValidMonth = (month) => typeof month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(month);

/** Every date of a month, "2026-12" -> ["2026-12-01", ..., "2026-12-31"]; [] for an invalid month. */
export const datesInMonth = (month) => {
  if (!isValidMonth(month)) return [];
  const [year, number] = month.split("-").map(Number);
  const length = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return Array.from({ length }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
};

export const sundaysInMonth = (month) => datesInMonth(month).filter(isSundayDate);
/** Monday to Saturday dates. */
export const workingDatesInMonth = (month) => datesInMonth(month).filter((date) => !isSundayDate(date));
/** How many Monday-to-Saturday days the month has: the divisor for the daily rate. */
export const workingDaysInMonth = (month) => workingDatesInMonth(month).length;

/** The month New York is in now ("2026-12"). */
export const currentOfficialMonth = (now = new Date()) => officialToday(now).slice(0, 7);

/**
 * The first month the system calculates (D10). Earlier months are hand-entered records that are never
 * recalculated or changed.
 */
export const CUTOVER_MONTH = "2027-01";
export const isSystemMonth = (month) => isValidMonth(month) && month >= CUTOVER_MONTH;
