import assert from "node:assert/strict";
import { test } from "node:test";
import { excelDateQuestion, swappedDate } from "../src/utils/excelDates.js";

test("only dates whose day and month can change places are swapped", () => {
  assert.equal(swappedDate("2026-01-12"), "2026-12-01");
  assert.equal(swappedDate("2026-12-25"), "");
  assert.equal(swappedDate("2026-05-05"), "");
  assert.equal(swappedDate("not a date"), "");
});

test("HR is asked unless the Day column fits only the stored date", () => {
  assert.deepEqual(excelDateQuestion("2026-01-12"), { stored: "2026-01-12", swapped: "2026-12-01" });
  // 12 January 2026 is a Monday, 1 December 2026 a Tuesday.
  assert.equal(excelDateQuestion("2026-01-12", "Monday"), null);
  assert.ok(excelDateQuestion("2026-01-12", "Tue"));
  assert.ok(excelDateQuestion("2026-01-12", ""));
  // 3 December and 12 March 2026 are both Thursdays.
  assert.ok(excelDateQuestion("2026-03-12", "Thu"));
});
