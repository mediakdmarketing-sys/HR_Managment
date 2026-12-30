import assert from "node:assert/strict";
import { test } from "node:test";
import { afterEmploymentProblem, endDateAtArchive, endDateProblem, latestWorkedDate } from "../utils/employmentEnd.js";

const records = [
  { date: "2026-11-02", attendanceStatus: "Present" },
  { date: "2026-11-20", attendanceStatus: "Half day" },
  { date: "2026-11-25", attendanceStatus: "Absent" },
  { date: "2026-11-26", attendanceStatus: "Leave" },
  { date: "2027-01-05", attendanceStatus: "Present" },
];

test("the latest worked day ignores Absent, Leave and days after the archive", () => {
  assert.equal(latestWorkedDate(records, "2026-12-30"), "2026-11-20");
  assert.equal(latestWorkedDate([], "2026-12-30"), "");
});

test("archiving keeps HR's date, else the latest attendance, else the archive day", () => {
  assert.deepEqual(endDateAtArchive({ employee: { lastWorkingDate: "2026-12-01" }, records, today: "2026-12-30" }), { date: "2026-12-01", source: "manual" });
  assert.deepEqual(endDateAtArchive({ employee: {}, records, today: "2026-12-30" }), { date: "2026-11-20", source: "latest_attendance" });
  assert.deepEqual(endDateAtArchive({ employee: {}, records: [], today: "2026-12-30" }), { date: "2026-12-30", source: "archive_date" });
});

test("an edited end date is validated", () => {
  const problem = (date) => endDateProblem({ employee: { joiningDate: "2026-06-01" }, date, records: records.slice(0, 2), today: "2026-12-30" });
  assert.equal(problem("2026-11-20"), "");
  assert.match(problem(""), /needs an employment end date/);
  assert.match(problem("2026-02-30"), /valid/);
  assert.match(problem("2027-01-01"), /future/);
  assert.match(problem("2026-05-01"), /joining date/);
  assert.match(problem("2026-11-10"), /attendance record after 2026-11-10 \(latest 2026-11-20\)/);
});

test("attendance is refused only after an archived employee's end date", () => {
  const archived = { status: "Archived", lastWorkingDate: "2026-11-20" };
  assert.equal(afterEmploymentProblem(archived, "2026-11-20"), "");
  assert.match(afterEmploymentProblem(archived, "2026-11-21"), /last working date is 2026-11-20/);
  assert.equal(afterEmploymentProblem({ status: "Active", lastWorkingDate: "2026-11-20" }, "2026-11-21"), "");
});
