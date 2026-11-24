// The payroll month's working calendar: Monday to Saturday, Sunday the weekly day off, and the one
// required-hours figure Attendance and Payroll share. No database.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { REQUIRED_MINUTES } from "../utils/attendanceCalculation.js";
import {
  REQUIRED_PRODUCTIVE_HOURS, currentOfficialMonth, datesInMonth, isValidMonth, sundaysInMonth, workingDatesInMonth, workingDaysInMonth,
} from "../utils/payrollPeriod.js";

test("working days are the Monday-to-Saturday days actually in the month", () => {
  const expected = [
    ["2026-11", 25], // 30 days, 5 Sundays
    ["2026-12", 27], // 31 days, 4 Sundays
    ["2027-01", 26], // 31 days, 5 Sundays
    ["2026-02", 24], // 28 days, 4 Sundays
    ["2028-02", 25], // 29 days (leap year), 4 Sundays
  ];
  for (const [month, working] of expected) {
    assert.equal(workingDaysInMonth(month), working, month);
    assert.equal(datesInMonth(month).length, working + sundaysInMonth(month).length, month);
  }
});

test("December 2026 has Sundays on the 6th, 13th, 20th and 27th, and no Sunday is a working day", () => {
  assert.deepEqual(sundaysInMonth("2026-12"), ["2026-12-06", "2026-12-13", "2026-12-20", "2026-12-27"]);
  const working = workingDatesInMonth("2026-12");
  assert.equal(working[0], "2026-12-01");
  assert.equal(working.includes("2026-12-20"), false);
  assert.equal(working.includes("2026-12-26"), true, "Saturday is a working day");
});

test("an invalid month has no days", () => {
  for (const month of ["2026-13", "2026-00", "26-12", "2026-1", "", undefined, null]) {
    assert.equal(isValidMonth(month), false, String(month));
    assert.deepEqual(datesInMonth(month), []);
    assert.equal(workingDaysInMonth(month), 0);
  }
});

test("the first day of a month is the first day, on any machine time zone", () => {
  const script = `
    import(${JSON.stringify(new URL("../utils/payrollPeriod.js", import.meta.url).href)}).then((p) => {
      console.log(JSON.stringify([p.datesInMonth("2026-12")[0], p.datesInMonth("2026-12").length, p.workingDaysInMonth("2026-12"), p.currentOfficialMonth(new Date("2027-01-01T02:00:00Z"))]));
    });`;
  const outputs = ["UTC", "Asia/Colombo", "Pacific/Auckland", "America/New_York"].map((TZ) => {
    const run = spawnSync(process.execPath, ["-e", script], { env: { ...process.env, TZ }, encoding: "utf8", cwd: fileURLToPath(new URL("..", import.meta.url)) });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  });
  assert.equal(new Set(outputs).size, 1, outputs.join(" | "));
  // 2:00 AM UTC on 1 January is still 31 December in New York.
  assert.deepEqual(JSON.parse(outputs[0]), ["2026-12-01", 31, 27, "2026-12"]);
  assert.equal(currentOfficialMonth(new Date("2027-01-01T06:00:00Z")), "2027-01");
});

test("Attendance and Payroll use one required-hours figure: 9 productive hours in a 10-hour shift with a 1-hour break", () => {
  assert.equal(REQUIRED_MINUTES, 9 * 60);
  assert.equal(REQUIRED_PRODUCTIVE_HOURS, 9);
  assert.equal(10 - 1, REQUIRED_PRODUCTIVE_HOURS);
  // The browser keeps a copy it cannot import from here; it must not drift from the server's figure.
  const client = readFileSync(new URL("../../client/src/utils/workRules.js", import.meta.url), "utf8");
  assert.match(client, /export const REQUIRED_PRODUCTIVE_HOURS = 9;/);
});
