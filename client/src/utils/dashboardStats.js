// Numbers shown on the Dashboard, computed in one place so the Dashboard, the Leave page and the
// Employees list agree (QA defects B-2, B-3, B-7).
import { canonicalDepartment } from "./departments.js";
import { officialToday } from "./officialTime.js";

/** The employees HR sees in the everyday list: archived employees are left out. */
export const directoryEmployees = (employees = []) => employees.filter((employee) => employee.status !== "Archived");

/**
 * How many different employees have approved leave covering `today`.
 * Everyone counts, including HR's own leave: the number answers "who is away today?".
 */
export const employeesOnLeaveToday = (requests = [], today = officialToday()) =>
  new Set(
    requests
      .filter((request) => request.status === "Approved" && request.startDate <= today && request.endDate >= today)
      .map((request) => request.employeeId),
  ).size;

/**
 * Headcount by department. Spellings that differ only in case or spacing are one department
 * ("seo" and "SEO "), shown with the standard spelling when there is one.
 */
export const headcountByDepartment = (employees = []) => {
  const groups = new Map();
  for (const employee of employees) {
    const raw = String(employee.department ?? "").trim().replace(/\s+/g, " ");
    const key = raw.toLowerCase();
    const label = raw ? (canonicalDepartment(raw) || raw) : "Unassigned";
    const group = groups.get(key || "unassigned") || { department: label, count: 0 };
    group.count += 1;
    groups.set(key || "unassigned", group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.department.localeCompare(b.department));
};

/** Attendance records for one day, counted by the HR status written on each record. */
export const attendanceSummaryForDay = (records = [], date = officialToday()) => {
  const ofDay = records.filter((record) => record.date === date);
  const counts = {};
  for (const record of ofDay) {
    const status = record.attendanceStatus || "No status";
    counts[status] = (counts[status] || 0) + 1;
  }
  return { date, total: ofDay.length, counts };
};
