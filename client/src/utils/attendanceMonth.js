// One employee's month, day by day, and its totals. Productive hours and shortfall come from each
// record's server calculation. A date without a record is shown as such, never as Absent.
// Sunday is a holiday and is not counted as a working day.
import { weekdayName } from "./hrDailyAttendance.js";
import { sumSeconds } from "./duration.js";
import { isOpenConflict } from "./attendanceConflict.js";

const matches = (status, wanted) => String(status || "").toLowerCase().replace(/\s+/g, "") === wanted;
const round = (value) => Math.round(value * 100) / 100;

export const monthDates = (month) => {
  const [year, number] = String(month).split("-").map(Number);
  if (!year || !number || number < 1 || number > 12) return [];
  const length = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return Array.from({ length }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
};

export const isSunday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay() === 0;

/** Monday-to-Saturday days in a month ("2026-12" -> 27): the same count the server's payroll calendar gives. */
export const workingDaysInMonth = (month) => monthDates(month).filter((date) => !isSunday(date)).length;

export const needsReview = (record) => Boolean(record?.calculation?.review?.length);

/** Day numbers as a short list: [1, 4, 5, 6] -> "1, 4–6". */
export const dayRanges = (dates) => {
  const ranges = [];
  for (const day of dates.map((date) => Number(date.slice(-2)))) {
    const last = ranges.at(-1);
    if (last && day === last[1] + 1) last[1] = day;
    else ranges.push([day, day]);
  }
  return ranges.map(([first, last]) => (first === last ? `${first}` : `${first}–${last}`)).join(", ");
};

/** `today` (YYYY-MM-DD): later dates are upcoming, not missing. */
export const buildMonth = (records, employeeId, month, today) => {
  const own = new Map(
    (records || []).filter((record) => record.employeeId === employeeId && String(record.date || "").startsWith(`${month}-`)).map((record) => [record.date, record]),
  );
  return monthDates(month).map((date) => ({
    date,
    day: weekdayName(date),
    record: own.get(date) || null,
    upcoming: Boolean(today) && date > today && !own.has(date),
  }));
};

// The paid holidays of the company leave policy, after three completed months from joining (the server
// decides pay; this only keeps such a date from being shown as a Leave Day).
const PAID_HOLIDAYS = { "01-01": "New Year's Day", "07-04": "Independence Day", "12-25": "Christmas Day" };
export const holidayName = (date) => PAID_HOLIDAYS[date.slice(5)] || "";
const threeMonthsAfter = (date) => {
  const [year, month, day] = date.split("-").map(Number);
  const target = new Date(Date.UTC(year, month + 2, day));
  return (target.getUTCDate() === day ? target : new Date(Date.UTC(year, month + 3, 1))).toISOString().slice(0, 10);
};

/** The cultural holidays approval marked as paid: at most two in a calendar year, the earliest first. */
export const paidCulturalDates = (requests, employeeId) => {
  const dates = requests
    .filter((request) => request.employeeId === employeeId && request.status === "Approved" && request.type === "Cultural holiday")
    .flatMap((request) => (request.leaveAllocation || []).filter((day) => day.paid).map((day) => day.date))
    .sort();
  return dates.filter((date, index) => dates.slice(0, index).filter((earlier) => earlier.startsWith(date.slice(0, 4))).length < 2);
};

/**
 * The dates that count as a Leave Day because there is no record: past working days of the employment that
 * are neither a fixed paid holiday nor an approved cultural holiday. Today is not over, so it is not one. No attendance record is created.
 */
export const leaveDayDates = (days, { today, joiningDate = "", lastWorkingDate = "", paidDates = [] }) => {
  const joined = /^\d{4}-\d{2}-\d{2}$/.test(joiningDate) ? joiningDate : "";
  const eligibleFrom = joined ? threeMonthsAfter(joined) : "";
  return days
    .filter(({ date, record }) => !record && date < today && !isSunday(date)
      && (!joined || date >= joined) && (!lastWorkingDate || date <= lastWorkingDate)
      && !(eligibleFrom && date >= eligibleFrom && holidayName(date))
      && !paidDates.includes(date))
    .map((day) => day.date);
};

/** The month's fixed holidays inside the employment, each with what the company leave policy does with it. */
export const holidaysOfMonth = (days, { joiningDate = "", lastWorkingDate = "" } = {}) => {
  const joined = /^\d{4}-\d{2}-\d{2}$/.test(joiningDate) ? joiningDate : "";
  return days
    .filter(({ date }) => holidayName(date) && (!joined || date >= joined) && (!lastWorkingDate || date <= lastWorkingDate))
    .map(({ date }) => {
      let note = "paid holiday";
      if (isSunday(date)) note = "falls on a Sunday: no pay and no substitute day";
      else if (!joined) note = "no joining date recorded, so eligibility cannot be checked";
      else if (date < threeMonthsAfter(joined)) note = "not a paid holiday in the first 3 months";
      return { date, name: holidayName(date), note };
    });
};

export const summariseDays = (days) => {
  const records = days.map((day) => day.record).filter(Boolean);
  const working = records.filter((record) => !isSunday(record.date));
  const total = (list, field) => {
    const values = list.map((record) => record.calculation?.[field]).filter((value) => typeof value === "number");
    return values.length ? round(values.reduce((sum, value) => sum + value, 0)) : null;
  };
  const count = (status) => working.filter((record) => matches(record.attendanceStatus, status)).length;
  const outcome = (name) => working.filter((record) => record.calculation?.result === name).length;
  return {
    workingDays: working.length,
    // Counted from the hours, whatever Status HR wrote.
    fullDays: outcome("full_day"),
    shortDays: outcome("short"),
    halfDays: count("halfday"),
    // An unresolved conflict is not counted as an ordinary Absent day.
    absentDays: working.filter((record) => matches(record.attendanceStatus, "absent") && !isOpenConflict(record)).length,
    conflictDays: records.filter(isOpenConflict).length,
    leaveDays: count("leave"),
    noClockOutDays: count("noclockout"),
    productiveHours: total(records, "actualHours"),
    sundayHours: total(records.filter((record) => isSunday(record.date)), "actualHours"),
    breakHours: total(records, "breakHours"),
    shortfallHours: total(records, "shortfallHours"),
    // Whole seconds are added, not rounded hours (shown as hours and minutes).
    productiveSeconds: sumSeconds(records.map((record) => record.calculation?.productiveSeconds)),
    sundaySeconds: sumSeconds(records.filter((record) => isSunday(record.date)).map((record) => record.calculation?.productiveSeconds)),
    shortfallSeconds: sumSeconds(records.map((record) => record.calculation?.shortfallSeconds)),
    // Worked days with no result: the shortfall total does not include them.
    uncalculatedDays: working.filter((record) => record.calculation?.result === "not_calculated" && !matches(record.attendanceStatus, "absent") && !matches(record.attendanceStatus, "leave")).length,
    reviewDays: records.filter(needsReview).length,
    missingDays: days.filter((day) => !day.record && !day.upcoming && !isSunday(day.date)).length,
  };
};
