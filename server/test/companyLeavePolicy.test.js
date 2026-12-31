// The company leave policy end to end: eligibility after three months, the five paid holidays, advance
// approval, and what payroll pays. In-memory Firestore, made-up people, a controlled clock.
import assert from "node:assert/strict";
import { before, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-02T15:00:00Z") });

const person = (name, joiningDate) => ({ name, email: `${name.toLowerCase()}@example.test`, department: "Design", status: "Active", role: "Employee", joiningDate });
const rate = (employeeId) => ({ employeeId, effectiveFromMonth: "2026-12", fullDayRate: 900, increment: 0, createdAt: "2026-10-01T00:00:00Z" });
const attendance = (employeeId, date) => ({ employeeId, date, recordType: "dailyDetailed", attendanceStatus: "Present", clockIn: "8:00 AM", clockOut: "6:00 PM", leave: "", hoursSource: "", breakSource: "1.00", productiveSource: "" });
const database = createFakeFirestore({
  // "old" completes three months on 1 November 2026; "new" on 1 February 2027.
  employees: { old: person("Olive", "2026-08-01"), new: person("Nia", "2026-11-01") },
  payRates: { r1: rate("old"), r2: rate("new") },
  attendanceRecords: Object.fromEntries(["old", "new"].flatMap((id) => ["2026-12-01", "2026-12-02"].map((date) => [`${id}_${date}`, attendance(id, date)]))),
});
mock.module("../config/firebase.js", { namedExports: { firestore: database, firebaseAuth: {}, storageBucket: {} } });

let leave, payroll, entitlement;
before(async () => {
  leave = await import("../services/leaveService.js");
  payroll = await import("../services/payrollService.js");
  entitlement = await import("../utils/leaveEntitlement.js");
});

const HR = { id: "hr-1", name: "HR Tester", role: "HR" };
const request = (employeeId, type, date) => leave.createLeaveRequest({ employeeId, type, startDate: date, endDate: date, days: 1, reason: "Made-up reason", createdBy: HR.id });
const approve = async (employeeId, type, date) => leave.updateLeaveStatus((await request(employeeId, type, date)).id, "Approved", HR);

test("only Personal Leave and Cultural holiday can be requested", async () => {
  for (const type of ["Annual leave", "Casual leave", "Medical / sick leave", "Unpaid leave", "annual"]) {
    await assert.rejects(request("old", type, "2026-12-14"), { statusCode: 422 }, type);
  }
  assert.deepEqual((await leave.getLeavePolicies()).map((type) => type.name), ["Personal Leave", "Cultural holiday"]);
});

test("approving Personal Leave never pays it, before or after three months", async () => {
  for (const id of ["old", "new"]) {
    const approved = await approve(id, "Personal Leave", "2026-12-10");
    assert.deepEqual([approved.status, approved.paidDays, approved.unpaidDays], ["Approved", 0, 1]);
  }
});

test("cultural holidays: two paid a year with prior approval, only after three months", async () => {
  const results = [];
  for (const date of ["2026-12-07", "2026-12-08", "2026-12-09"]) results.push((await approve("old", "Cultural holiday", date)).paidDays);
  assert.deepEqual(results, [1, 1, 0]);
  assert.equal((await approve("new", "Cultural holiday", "2026-12-07")).paidDays, 0);
});

test("Personal Leave must be approved before it starts; a late cultural holiday is unpaid", async () => {
  const sameDay = await request("old", "Personal Leave", "2026-11-02");
  const past = await request("old", "Personal Leave", "2026-10-30");
  for (const { id } of [sameDay, past]) {
    await assert.rejects(leave.updateLeaveStatus(id, "Approved", HR), { statusCode: 409, message: /before it starts/ });
    await assert.rejects(leave.getLeaveAllocationPreview(id, HR), { statusCode: 409 });
  }
  for (const { id } of [sameDay, past]) assert.equal((await leave.updateLeaveStatus(id, "Rejected", HR)).status, "Rejected");
  const late = await approve("old", "Cultural holiday", "2026-11-02");
  assert.deepEqual([late.paidDays, late.unpaidDays], [0, 1]);
});

test("five paid holidays in a year: three fixed and two cultural, none invented", () => {
  const months = Array.from({ length: 12 }, (_, index) => `2028-${String(index + 1).padStart(2, "0")}`);
  const fixed = months.flatMap((month) => entitlement.holidaysIn(month, "2026-08-01")).map((item) => item.date);
  assert.deepEqual(fixed, ["2028-01-01", "2028-07-04", "2028-12-25"]);
  const requests = ["2028-03-06", "2028-09-04", "2028-11-06"].map((date, index) => ({ id: `c${index}`, type: "Cultural holiday", status: "Approved", startDate: date, endDate: date, days: 1, reviewedAt: "2028-01-10T15:00:00Z" }));
  const paid = entitlement.classifyLeave({ requests, joiningDate: "2026-08-01" }).filter((row) => row.paid);
  assert.equal(fixed.length + paid.length, 5);
  // Nobody gets one before completing three months.
  assert.deepEqual(entitlement.holidaysIn("2028-01", "2027-10-02"), []);
  assert.equal(entitlement.holidaysIn("2028-01", "2027-10-01").length, 1);
});

test("payroll pays worked days, the fixed holiday and two cultural holidays; other leave pays nothing", async () => {
  mock.timers.setTime(new Date("2027-01-02T15:00:00Z").getTime());
  const rows = await payroll.listPayroll("2026-12");
  const of = (id) => rows.find((row) => row.id === id);
  // 2 worked days, 25 December and 7 and 8 December: 45 h at 100 an hour.
  assert.deepEqual([of("old").attendanceSheet.counts.paidLeaveDays, of("old").attendanceSheet.counts.payableSeconds / 3600, of("old").draftPay.total], [3, 45, 4500]);
  // Not yet eligible: only the 2 worked days.
  assert.deepEqual([of("new").attendanceSheet.counts.paidLeaveDays, of("new").draftPay.total], [0, 1800]);
  const day = (id, date) => of(id).attendanceSheet.days.find((item) => item.date === date);
  assert.deepEqual([day("old", "2026-12-10").kind, day("old", "2026-12-10").payableSeconds], ["leave_day", 0]);
  assert.deepEqual([day("old", "2026-12-09").payableSeconds, day("new", "2026-12-25").payableSeconds], [0, 0]);
  const saved = await payroll.saveRecord("old", "2026-12", { bonus: 0 }, HR);
  assert.deepEqual([saved.total, saved.payableHours], [4500, 45]);
});

test("a holiday HR added is paid like the fixed ones, only after 3 completed months", async () => {
  const { holidaysIn: inMonth, classifyLeave: classify } = await import("../utils/leaveEntitlement.js");
  const companyDays = { "2027-03-08": "Office closed" };
  assert.deepEqual(inMonth("2027-03", "2026-12-08", undefined, companyDays), [{ date: "2027-03-08", name: "Office closed" }]);
  assert.deepEqual(inMonth("2027-03", "2026-12-09", undefined, companyDays), []);
  const request = { id: "r", status: "Approved", type: "Personal Leave", startDate: "2027-03-08", endDate: "2027-03-08", days: 1 };
  assert.equal(classify({ requests: [request], joiningDate: "2026-12-08", companyDays })[0].paid, true);
  assert.equal(classify({ requests: [request], joiningDate: "2026-12-09", companyDays })[0].paid, false);
});
