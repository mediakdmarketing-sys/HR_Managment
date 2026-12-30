import assert from "node:assert/strict";
import test from "node:test";
import { attendanceSummaryForDay, directoryEmployees, employeesOnLeaveToday, headcountByDepartment } from "../src/utils/dashboardStats.js";

test("QA B-7: archived employees are not part of the headcount", () => {
  const employees = [{ status: "Active" }, { status: "Inactive" }, { status: "Archived" }];
  assert.equal(directoryEmployees(employees).length, 2);
});

test("QA B-2: the number of employees on leave counts people once, from approved leave covering today", () => {
  const requests = [
    { employeeId: "a", status: "Approved", startDate: "2026-12-15", endDate: "2026-12-17" },
    { employeeId: "a", status: "Approved", startDate: "2026-12-16", endDate: "2026-12-16" },
    { employeeId: "b", status: "Pending", startDate: "2026-12-16", endDate: "2026-12-16" },
    { employeeId: "c", status: "Approved", startDate: "2026-12-17", endDate: "2026-12-18" },
    { employeeId: "hr", status: "Approved", startDate: "2026-12-16", endDate: "2026-12-16" },
  ];
  assert.equal(employeesOnLeaveToday(requests, "2026-12-16"), 2);
});

test("QA B-7: departments that differ only by case or spacing are one bar, standard spelling first", () => {
  const rows = headcountByDepartment([
    { department: "SEO" }, { department: "seo " }, { department: "Web  Development" }, { department: "Legacy Team" }, { department: "" }, {},
  ]);
  assert.deepEqual(rows, [
    { department: "SEO", count: 2 },
    { department: "Unassigned", count: 2 },
    { department: "Legacy Team", count: 1 },
    { department: "Web Development", count: 1 },
  ]);
});

test("QA B-3: the attendance tile counts the day's records by status", () => {
  const summary = attendanceSummaryForDay([
    { date: "2026-12-16", attendanceStatus: "Present" }, { date: "2026-12-16", attendanceStatus: "Present" },
    { date: "2026-12-16", attendanceStatus: "Absent" }, { date: "2026-12-15", attendanceStatus: "Present" },
  ], "2026-12-16");
  assert.deepEqual(summary, { date: "2026-12-16", total: 3, counts: { Present: 2, Absent: 1 } });
  assert.equal(attendanceSummaryForDay([], "2026-12-16").total, 0);
});
