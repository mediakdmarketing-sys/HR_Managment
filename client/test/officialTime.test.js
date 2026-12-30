// Showing saved attendance times in New York or Sri Lanka time. Only the display changes: the
// saved record, its status, its calculation and its working date never do. Fictional data only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  DISPLAY_TIME_ZONES, OFFICIAL_TIME_ZONE, SOURCE_TIME_ZONES, SRI_LANKA_TIME_ZONE, UNKNOWN_SOURCE_TIME_ZONE, displayClockTimes, instantClock, instantDate, officialToday, timeZoneLabel,
} from "../src/utils/officialTime.js";
import { currentPeriod } from "../src/payslips/payslipData.js";
import { monthDates, workingDaysInMonth } from "../src/utils/attendanceMonth.js";
import { REQUIRED_PRODUCTIVE_HOURS, SHIFT_HOURS, BREAK_HOURS, WORK_RULE_SUMMARY } from "../src/utils/workRules.js";

// A Sri Lanka sheet row after the server placed it: 8:00 AM to 6:00 PM in New York on Tuesday 1 December 2026.
const placed = {
  date: "2026-12-01", clockIn: "8:00 AM", clockOut: "6:00 PM", timeZoneStatus: "official",
  clockInAt: "2026-12-01T13:00:00.000Z", clockOutAt: "2026-12-01T23:00:00.000Z",
};

test("the same saved record shows the right converted time in each zone", () => {
  const ny = displayClockTimes(placed, OFFICIAL_TIME_ZONE);
  assert.deepEqual([ny.clockIn.text, ny.clockOut.text, ny.clockIn.note, ny.clockOut.note], ["8:00 AM", "6:00 PM", "", ""]);
  const lk = displayClockTimes(placed, SRI_LANKA_TIME_ZONE);
  // 6:30 PM to 4:30 AM the next morning in Sri Lanka, which is a different calendar date from the working day.
  assert.deepEqual([lk.clockIn.text, lk.clockOut.text, lk.clockIn.note, lk.clockOut.note], ["6:30 PM", "4:30 AM", "", "2 Dec"]);
});

test("switching the display zone does not change the saved record", () => {
  const frozen = structuredClone(placed);
  Object.freeze(placed);
  for (const zone of [SRI_LANKA_TIME_ZONE, OFFICIAL_TIME_ZONE, SRI_LANKA_TIME_ZONE]) displayClockTimes(placed, zone);
  assert.deepEqual(placed, frozen);
  assert.equal(displayClockTimes(placed, SRI_LANKA_TIME_ZONE).placed, true);
});

test("daylight saving moves the Sri Lanka equivalent, not the New York time", () => {
  const summer = { ...placed, date: "2026-07-01", clockInAt: "2026-07-01T12:00:00.000Z", clockOutAt: "2026-07-01T22:00:00.000Z" };
  assert.deepEqual([displayClockTimes(summer, OFFICIAL_TIME_ZONE).clockIn.text, displayClockTimes(summer, SRI_LANKA_TIME_ZONE).clockIn.text], ["8:00 AM", "5:30 PM"]);
});

test("a record with no confirmed zone is shown as saved and says why it is not converted", () => {
  const flagged = { date: "2026-12-01", clockIn: "6:30 PM", clockOut: "4:30 AM", timeZoneStatus: "unconfirmed" };
  const older = { date: "2026-10-05", clockIn: "8:00 AM", clockOut: "6:00 PM" };
  for (const [record, status] of [[flagged, "unconfirmed"], [older, "not recorded"]]) {
    const shown = displayClockTimes(record, SRI_LANKA_TIME_ZONE);
    assert.deepEqual([shown.clockIn.text, shown.clockOut.text, shown.placed, shown.status], [record.clockIn, record.clockOut, false, status]);
  }
  assert.deepEqual(displayClockTimes({ date: "2026-12-01", timeZoneStatus: "official", clockInAt: placed.clockInAt, clockOut: "" }).clockOut.text, "—", "No clock out stays blank");
});

test("zone options: New York and Sri Lanka to show; a source zone starts as unknown", () => {
  assert.deepEqual(DISPLAY_TIME_ZONES.map((item) => item.id), ["America/New_York", "Asia/Colombo"]);
  assert.equal(OFFICIAL_TIME_ZONE, "America/New_York");
  assert.equal(SOURCE_TIME_ZONES[0].id, UNKNOWN_SOURCE_TIME_ZONE);
  assert.deepEqual(SOURCE_TIME_ZONES.slice(1).map((item) => item.id), DISPLAY_TIME_ZONES.map((item) => item.id));
  assert.equal(timeZoneLabel(SRI_LANKA_TIME_ZONE), "Sri Lanka time");
  assert.equal(instantClock("2026-12-01T13:00:00.000Z"), "8:00 AM");
  for (const zone of [OFFICIAL_TIME_ZONE, SRI_LANKA_TIME_ZONE]) {
    assert.equal(instantClock("2026-12-01T23:00:00.000Z", zone).includes(String.fromCharCode(0x202f)), false, "a plain space before AM/PM");
  }
  assert.equal(instantDate("2026-12-02T03:00:00.000Z", OFFICIAL_TIME_ZONE), "2026-12-01");
});

test("today, and the payroll month, are New York's whatever the browser's zone is", () => {
  assert.equal(officialToday(new Date("2026-12-06T02:00:00Z")), "2026-12-05");
  const script = `
    import(${JSON.stringify(new URL("../src/utils/officialTime.js", import.meta.url).href)}).then((t) => {
      console.log(JSON.stringify([t.officialToday(new Date("2027-01-01T03:00:00Z")), t.instantClock("2026-12-01T13:00:00.000Z", "Asia/Colombo")]));
    });`;
  const outputs = ["UTC", "Asia/Colombo", "Pacific/Auckland", "America/Los_Angeles"].map((TZ) => {
    const run = spawnSync(process.execPath, ["-e", script], { env: { ...process.env, TZ }, encoding: "utf8", cwd: fileURLToPath(new URL("..", import.meta.url)) });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  });
  assert.equal(new Set(outputs).size, 1, outputs.join(" | "));
  assert.deepEqual(JSON.parse(outputs[0]), ["2026-12-31", "6:30 PM"]);
  assert.match(currentPeriod(), /^\d{4}-(0[1-9]|1[0-2])$/);
});

test("working days: Monday to Saturday, the same count the server's payroll calendar gives", () => {
  for (const [month, working] of [["2026-11", 25], ["2026-12", 27], ["2027-01", 26], ["2026-02", 24], ["2028-02", 25]]) {
    assert.equal(workingDaysInMonth(month), working, month);
  }
  assert.equal(workingDaysInMonth("2026-13"), 0);
  assert.equal(monthDates("2026-12")[0], "2026-12-01");
});

test("the screens' hours rule is 9 productive hours in a 10-hour shift with a 1-hour break", () => {
  assert.deepEqual([REQUIRED_PRODUCTIVE_HOURS, SHIFT_HOURS, BREAK_HOURS], [9, 10, 1]);
  assert.equal(SHIFT_HOURS - BREAK_HOURS, REQUIRED_PRODUCTIVE_HOURS);
  assert.match(WORK_RULE_SUMMARY, /9 productive hours/);
  assert.match(WORK_RULE_SUMMARY, /10-hour shift/);
  assert.doesNotMatch(WORK_RULE_SUMMARY, /overtime/i);
});
