// Working time shown as hours and minutes, from whole seconds. Fictional values only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDuration, sumSeconds } from "../src/utils/duration.js";
import { summariseDays } from "../src/utils/attendanceMonth.js";

test("durations read as hours and minutes, with seconds only when there are some", () => {
  const cases = [[0, "0 min"], [59, "59 s"], [60, "1 min"], [3600, "1 h"], [11400, "3 h 10 min"], [12312, "3 h 25 min 12 s"], [32400, "9 h"], [3601, "1 h 1 s"], [86399, "23 h 59 min 59 s"]];
  for (const [seconds, text] of cases) assert.equal(formatDuration(seconds), text, String(seconds));
});

test("a missing, fractional or negative value is shown as a dash, never as zero", () => {
  for (const value of [null, undefined, "5", NaN, 1.5, -1, Infinity]) assert.equal(formatDuration(value), "—", String(value));
});

test("the documented examples: 3.5 h, 3 h 09 min, 3 h 10 min and 5.58 h", () => {
  assert.equal(formatDuration(12600), "3 h 30 min");
  assert.equal(formatDuration(11340), "3 h 9 min");
  assert.equal(formatDuration(11400), "3 h 10 min");
  assert.equal(formatDuration(20088), "5 h 34 min 48 s");
});

test("sums add whole seconds and ignore values that do not exist", () => {
  assert.equal(sumSeconds([100, 200, null, undefined, "x"]), 300);
  assert.equal(sumSeconds([null, undefined]), null);
  assert.equal(sumSeconds([]), null);
});

test("monthly totals add seconds, so rounded hours never drift", () => {
  // Three days of 5.58 h: 3 x 20,088 s = 60,264 s = 16 h 44 min 24 s; hours rounded first would give 16.74 h.
  const days = ["2026-11-02", "2026-11-03", "2026-11-04"].map((date) => ({
    date, record: { date, attendanceStatus: "Present", calculation: { result: "short", actualHours: 5.58, shortfallHours: 3.42, breakHours: 1, productiveSeconds: 20088, shortfallSeconds: 12312 } },
  }));
  const summary = summariseDays(days);
  assert.equal(summary.productiveSeconds, 60264);
  assert.equal(summary.shortfallSeconds, 36936);
  assert.equal(formatDuration(summary.productiveSeconds), "16 h 44 min 24 s");
  assert.equal(summary.sundaySeconds, null);
});

test("records without whole seconds still total in hours", () => {
  const days = [{ date: "2026-11-02", record: { date: "2026-11-02", attendanceStatus: "Present", calculation: { result: "full_day", actualHours: 9, shortfallHours: 0 } } }];
  const summary = summariseDays(days);
  assert.equal(summary.productiveSeconds, null);
  assert.equal(summary.productiveHours, 9);
});
