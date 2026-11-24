// Hours HR types into a month with no attendance: a reason is mandatory and is kept with the employee, month,
// hours, user and time. In-memory Firestore, made-up data.
import assert from "node:assert/strict";
import { before, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const person = (name) => ({ name, email: `${name.toLowerCase()}@example.test`, department: "Design", status: "Active" });
const rate = (employeeId) => ({ employeeId, effectiveFromMonth: "2026-10", fullDayRate: 900, increment: 0, createdAt: "2026-10-01T00:00:00Z" });
const database = createFakeFirestore({
  employees: { m1: person("Mira"), m2: person("Nils"), m3: person("Orla") },
  payRates: { r1: rate("m1"), r2: rate("m2"), r3: rate("m3") },
  attendanceRecords: {
    "m3_2026-11-02": { employeeId: "m3", date: "2026-11-02", recordType: "dailyDetailed", attendanceStatus: "Present", clockIn: "8:00 AM", clockOut: "6:00 PM", leave: "", hoursSource: "", breakSource: "1.00", productiveSource: "" },
  },
});
mock.module("../config/firebase.js", { namedExports: { firestore: database, firebaseAuth: {} } });

let payroll;
before(async () => { payroll = await import("../services/payrollService.js"); });

const user = { id: "hr-1", name: "HR Tester" };
const hours = { bonus: 0, payableHours: 18 };
const stored = (collection) => Object.values(database.dump(collection) || {});

test("without attendance, typed hours are refused when the reason is missing, empty or only spaces", async () => {
  for (const correctionReason of [undefined, "", "     ", " \n\t ", { text: "not a string" }]) {
    await assert.rejects(payroll.saveRecord("m1", "2026-11", hours, user, { correctionReason }), { statusCode: 400, message: /Give a reason/ }, JSON.stringify(correctionReason));
  }
  await assert.rejects(payroll.saveRecord("m1", "2026-11", hours, user, { correctionReason: "x".repeat(501) }), { statusCode: 400, message: /500/ });
  assert.deepEqual([stored("payrollRecords"), stored("payrollAuditLog"), stored("attendanceRecords").length], [[], [], 1]);
});

test("with a reason, the hours are paid and the employee, month, hours, user, time and reason are recorded", async () => {
  const saved = await payroll.saveRecord("m1", "2026-11", hours, user, { correctionReason: "  Signed paper timesheet.  " });
  assert.deepEqual([saved.payableHours, saved.total], [18, 1800]);
  const [entry] = stored("payrollAuditLog");
  assert.deepEqual([entry.employeeId, entry.period, entry.manualHoursWithoutAttendance, entry.by, entry.byId, entry.reason], ["m1", "2026-11", 18, "HR Tester", "hr-1", "Signed paper timesheet."]);
  assert.ok(Date.parse(entry.at));
  const [shown] = await payroll.payrollHistory("m1", "2026-11");
  assert.deepEqual([shown.reason, shown.manualHoursWithoutAttendance, shown.by, shown.at], ["Signed paper timesheet.", 18, "HR Tester", entry.at]);
  // No attendance was made up.
  assert.equal(stored("attendanceRecords").length, 1);
});

test("saving those hours again needs a reason again, and changing them keeps the longer rule", async () => {
  await assert.rejects(payroll.saveRecord("m1", "2026-11", hours, user), { statusCode: 400, message: /Give a reason/ });
  await assert.rejects(payroll.saveRecord("m1", "2026-11", { ...hours, payableHours: 27 }, user, { correctionReason: "short" }), { statusCode: 400, message: /at least 10/ });
  await payroll.saveRecord("m1", "2026-11", { ...hours, payableHours: 27 }, user, { correctionReason: "A third day was verified." });
  assert.deepEqual(stored("payrollAuditLog").map((entry) => entry.manualHoursWithoutAttendance).sort(), [18, 27]);
});

test("a first entry needs any non-blank reason, and zero typed hours count as typed", async () => {
  await assert.rejects(payroll.saveRecord("m2", "2026-11", { bonus: 0, payableHours: 0 }, user), { statusCode: 400 });
  await payroll.saveRecord("m2", "2026-11", { bonus: 0, payableHours: 9 }, user, { correctionReason: "Audit" });
});

test("a month with attendance is calculated as before, with no reason", async () => {
  const saved = await payroll.saveRecord("m3", "2026-11", { bonus: 0 }, user);
  assert.deepEqual([saved.payableHours, saved.total], [9, 900]);
  const [shown] = await payroll.payrollHistory("m3", "2026-11");
  assert.deepEqual([shown.reason, shown.manualHoursWithoutAttendance], ["", null]);
});
