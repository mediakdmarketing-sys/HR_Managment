import assert from "node:assert/strict";
import test from "node:test";
import { dateQuestionOf } from "../utils/attendanceDateQuestion.js";
import { calculateAttendance } from "../utils/attendanceCalculation.js";
import { normalizeAttendanceTimes } from "../utils/attendanceTime.js";

const row = { recordType: "dailyDetailed", date: "2026-12-03", day: "Thu", dateSource: "03-12-26", clockIn: "8:00 AM", clockOut: "6:00 PM", breakSource: "1", attendanceStatus: "Present" };

test("a date that reads two ways stays a question until HR confirms it", () => {
  assert.deepEqual(dateQuestionOf(row), { written: "03-12-26", readAs: "2026-12-03", other: "2026-03-12" });
  assert.match(calculateAttendance(row).review.join(), /could also be 2026-03-12/);
  // Editing the record's date does not answer it.
  assert.ok(dateQuestionOf({ ...row, date: "2026-12-04" }));
  const confirmed = { ...row, dateConfirmation: { written: "03-12-26" } };
  assert.equal(dateQuestionOf(confirmed), null);
  assert.deepEqual(calculateAttendance(confirmed).review, []);
});

test("the question survives conversion from a Sri Lanka sheet", () => {
  const converted = normalizeAttendanceTimes({ ...row, clockIn: "8:00 AM", clockOut: "5:00 PM" }, "Asia/Colombo");
  assert.notEqual(converted.date, row.date);
  assert.equal(converted.dateSource, undefined);
  assert.equal(dateQuestionOf(converted).written, "03-12-26");
  assert.match(calculateAttendance(converted).review.join(), /could also be 2026-03-12/);
});

test("dates with only one real reading ask nothing", () => {
  assert.equal(dateQuestionOf({ ...row, dateSource: "13-12-26" }), null);
  assert.equal(dateQuestionOf({ ...row, dateSource: "05-05-26" }), null);
  assert.equal(dateQuestionOf({ ...row, dateSource: "05-06-26" }), null);
  assert.equal(dateQuestionOf({ date: "2026-12-03" }), null);
});
