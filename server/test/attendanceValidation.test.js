import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isValidAttendanceDate,
  validateAttendanceRecord,
} from "../utils/attendanceValidation.js";

const validRecord = {
  employeeId: "EMP001",
  date: "2026-10-20",
  attendanceStatus: "Present",
  workingHours: "8.5",
  totalBreakTime: "1",
};

test("accepts valid date, status, and decimal working hours", () => {
  const result = validateAttendanceRecord(validRecord);

  assert.equal(result.error, undefined);
  assert.equal(result.value.workingHours, 8.5);
  assert.equal(result.value.totalBreakTime, 1);
  assert.equal(result.value.attendanceStatus, "Present");
});

test("rejects impossible dates and non-ISO date formats", () => {
  assert.equal(isValidAttendanceDate("2026-02-29"), false);
  assert.equal(isValidAttendanceDate("10/20/2026"), false);
  assert.equal(isValidAttendanceDate("2024-02-29"), true);
});

test("rejects malformed identifiers, unsupported statuses, and invalid hours", () => {
  assert.match(
    validateAttendanceRecord({ ...validRecord, employeeId: "EMP/001" }).error,
    /invalid characters/,
  );
  assert.match(
    validateAttendanceRecord({ ...validRecord, attendanceStatus: "On Time" }).error,
    /Present.*Absent/,
  );
  assert.match(
    validateAttendanceRecord({ ...validRecord, workingHours: "25" }).error,
    /0 to 24/,
  );
  assert.match(
    validateAttendanceRecord({ ...validRecord, totalBreakTime: "-1" }).error,
    /0 to 24/,
  );
});

test("requires employee identification and reports parser-detected malformed rows", () => {
  assert.match(
    validateAttendanceRecord({ ...validRecord, employeeId: "" }).error,
    /Employee ID or email/,
  );
  assert.equal(
    validateAttendanceRecord({ ...validRecord, invalidReason: "Wrong column count" }).error,
    "Wrong column count",
  );
});

test("validates detailed daily attendance clocks and preserves source hour text", () => {
  const record = {
    recordType: "dailyDetailed",
    employeeId: "EMP001",
    date: "2026-11-06",
    day: "Fri",
    clockIn: "08:30 AM",
    clockOut: "17:00",
    attendanceStatus: "Present",
    leave: "",
    hoursSource: "10.32",
    breakSource: "1",
    productiveSource: "9.32",
  };
  const result = validateAttendanceRecord(record);
  assert.equal(result.error, undefined);
  assert.equal(result.value.hoursSource, "10.32");
  assert.equal(result.value.workingHours, undefined);
  assert.match(
    validateAttendanceRecord({ ...record, clockIn: "0.28125" }).error,
    /supported clock format/,
  );
  assert.match(
    validateAttendanceRecord({ ...record, day: "Tuesdayish" }).error,
    /Day must match the date/,
  );
});

test("validates monthly summaries independently and keeps time source values unconverted", () => {
  const record = {
    recordType: "monthlySummary",
    employeeId: "EMP001",
    email: "jane@example.test",
    name: "Jane",
    department: "HR",
    month: "2026-11",
    daysPresent: "14",
    totalHoursSource: "165.97",
    fullDays: "7",
    halfDays: "6",
    otherHoursSource: "4.38",
  };
  const result = validateAttendanceRecord(record);
  assert.equal(result.error, undefined);
  assert.equal(result.value.totalHoursSource, "165.97");
  assert.equal(result.value.otherHoursSource, "4.38");
  assert.equal(result.value.fullDays, 7);
  assert.equal(result.value.halfDays, 6);
  assert.match(
    validateAttendanceRecord({ ...record, month: "November 2026" }).error,
    /YYYY-MM/,
  );
  assert.match(
    validateAttendanceRecord({ ...record, totalHoursSource: "invalid" }).error,
    /non-negative numeric value/,
  );
  assert.match(
    validateAttendanceRecord({ ...record, fullDays: "30.5" }).error,
    /whole number/,
  );
});
