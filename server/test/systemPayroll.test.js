// Automatic payroll: calculation, HR corrections with audit, holds and the two-stage leave conflict.
// In-memory database with the real Salary Terms and readiness services. Fictional data only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPayrollReadinessService } from "../services/payrollReadinessService.js";
import { createSalaryTermService } from "../services/salaryTermService.js";
import { createSystemPayrollService, CHANGED_SINCE_SAVED, MANUAL_IN_SYSTEM_MONTH } from "../services/systemPayrollService.js";
import { calculateAttendance } from "../utils/attendanceCalculation.js";
import { workingDatesInMonth } from "../utils/payrollPeriod.js";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const HR = { name: "Test HR" };
const source = { type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-1", issueDate: "2026-11-05", documentDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "" };
const daily = (date, over = {}) => {
  const record = { employeeId: "A", recordType: "dailyDetailed", date, attendanceStatus: "Present", clockIn: "09:00", clockOut: "19:00", breakSource: "1:00", ...over };
  return { ...record, calculation: calculateAttendance(record) };
};

const setup = async ({ worked = true } = {}) => {
  const database = createFakeFirestore({ employees: { A: { name: "Ada Fictional", role: "Employee", status: "Active", department: "SEO", joiningDate: "2026-12-01" } } });
  const terms = createSalaryTermService({ database });
  const term = await terms.create("A", { effectiveFromMonth: "2026-12", amount: 26000, currency: "LKR", inclusiveOfAllowances: true, source }, HR);
  await terms.confirm(term.id, { version: term.version, finalized: true }, HR);
  let tick = 0;
  const payroll = createSystemPayrollService({
    database,
    evaluate: createPayrollReadinessService({ database, terms, today: () => "2027-03" }).evaluate,
    payslipNumberFor: async () => "999SE0001",
    now: () => `2027-02-01T00:00:${String(tick++).padStart(2, "0")}Z`,
  });
  const audit = () => Object.values(database.dump("payrollAuditLog") || {});
  const saved = () => database.dump("payrollRecords").A_2027_01 || database.dump("payrollRecords")["A_2027-01"];
  // A month worked in full; put() replaces one day of it.
  const put = (date, over) => database.put("attendanceRecords", `day-${date}`, daily(date, over));
  if (worked) for (const date of workingDatesInMonth("2027-01")) put(date);
  return { database, terms, payroll, audit, saved, put };
};
const refused = (status, pattern) => (error) => error.statusCode === status && pattern.test(error.message);

test("the calculation uses salary and attendance, and saving writes the record and an audit entry", async () => {
  const world = await setup();
  world.put("2027-01-04", { attendanceStatus: "Absent", clockIn: "", clockOut: "", breakSource: "" });
  const view = await world.payroll.view("A", "2027-01");
  assert.deepEqual([view.calculation.netPay, view.calculation.absentDays, view.netPay, view.blockers, view.record], ["25000.00", 1, "25000.00", [], null]);
  assert.equal(Object.keys(world.database.dump("payrollRecords") || {}).length, 0, "reviewing writes nothing");
  const record = await world.payroll.save("A", "2027-01", {}, HR);
  assert.deepEqual([record.source, record.total, record.netPay, record.currency, record.paymentStatus, record.payslipNumber], ["system", 25000, "25000.00", "LKR", "Unpaid", "999SE0001"]);
  assert.equal(world.audit()[0].action, "payroll.calculated");
  assert.equal(await world.payroll.hold("A", "2027-01", world.saved()), "");
});

test("a correction needs a reason, is recorded with who and when, and changing it needs another", async () => {
  const world = await setup();
  const bonus = { label: "Project bonus", type: "add", amount: "1000", reason: "Approved by the manager on 30 Jan" };
  await assert.rejects(() => world.payroll.save("A", "2027-01", { adjustments: [{ ...bonus, reason: "ok" }] }, HR), refused(400, /reason/));
  await assert.rejects(() => world.payroll.save("A", "2027-01", { adjustments: [{ ...bonus, type: "deduct", amount: "99999" }] }, HR), refused(400, /more than the pay/));
  const first = await world.payroll.save("A", "2027-01", { adjustments: [bonus] }, HR);
  assert.deepEqual([first.netPay, first.adjustments[0].by], ["27000.00", "Test HR"]);
  await assert.rejects(() => world.payroll.save("A", "2027-01", { adjustments: [] }, HR), refused(400, /reason/));
  const second = await world.payroll.save("A", "2027-01", { adjustments: [], changeReason: "Bonus withdrawn by the manager" }, HR);
  assert.equal(second.netPay, "26000.00");
  const last = world.audit().at(-1);
  assert.deepEqual([last.action, last.reason, last.before.record.netPay, last.after.netPay], ["payroll.recalculated", "Bonus withdrawn by the manager", "27000.00", "26000.00"]);
});

test("attendance changed after saving holds the record until it is calculated and saved again", async () => {
  const world = await setup();
  await world.payroll.save("A", "2027-01", {}, HR);
  world.put("2027-01-04", { attendanceStatus: "Absent", clockIn: "", clockOut: "", breakSource: "" });
  assert.equal(await world.payroll.hold("A", "2027-01", world.saved()), CHANGED_SINCE_SAVED);
  assert.equal((await world.payroll.view("A", "2027-01")).changedSinceSaved, true);
  await world.payroll.save("A", "2027-01", {}, HR);
  assert.equal(await world.payroll.hold("A", "2027-01", world.saved()), "");
});

test("an attendance conflict cannot be saved over, and keeps holding a saved record", async () => {
  const world = await setup();
  await world.payroll.save("A", "2027-01", {}, HR);
  world.put("2027-01-04", { attendanceStatus: "Absent" });
  await assert.rejects(() => world.payroll.save("A", "2027-01", {}, HR), refused(409, /Attendance Conflict/i));
  assert.match(await world.payroll.hold("A", "2027-01", world.saved()), /2027-01-04/);
});

test("a hand-entered record in a system month is held, and replaced only with a reason", async () => {
  const world = await setup();
  world.database.put("payrollRecords", "A_2027-01", { employeeId: "A", period: "2027-01", total: 20000, paymentStatus: "Unpaid", updatedAt: "2026-12-30T00:00:00Z" });
  assert.equal(await world.payroll.hold("A", "2027-01", world.saved()), MANUAL_IN_SYSTEM_MONTH);
  await assert.rejects(() => world.payroll.save("A", "2027-01", {}, HR), refused(400, /reason/));
  const record = await world.payroll.save("A", "2027-01", { changeReason: "Replace the typed figures with the calculation" }, HR);
  assert.equal(record.source, "system");
  assert.equal(world.audit().at(-1).action, "payroll.manualRecordReplaced");
  assert.equal(world.audit().at(-1).before.record.total, 20000, "the old figures are kept in the audit");
});

test("Paid records are never recalculated, and earlier months are not calculated at all", async () => {
  const world = await setup();
  world.database.put("payrollRecords", "A_2027-01", { employeeId: "A", period: "2027-01", total: 1, paymentStatus: "Paid" });
  await assert.rejects(() => world.payroll.save("A", "2027-01", {}, HR), refused(409, /Paid/));
  assert.equal(await world.payroll.hold("A", "2027-01", world.saved()), "");
  await assert.rejects(() => world.payroll.view("A", "2026-12"), refused(409, /hand-entered/));
});

test("an approved-leave conflict takes two stages, each with a reason, before the month can be saved", async () => {
  const world = await setup();
  world.database.put("leaveRequests", "l1", { employeeId: "A", type: "Annual leave", startDate: "2027-01-05", endDate: "2027-01-05", days: 1, status: "Approved" });
  world.put("2027-01-05");
  const { evidenceKey } = (await world.payroll.view("A", "2027-01")).leaveConflicts[0];
  await assert.rejects(() => world.payroll.save("A", "2027-01", {}, HR), refused(409, /Approved leave/));
  const decide = (body) => world.payroll.decideLeaveConflict("A", "2027-01-05", { evidenceKey, reason: "Checked the door log", ...body }, HR);
  await assert.rejects(() => decide({ stage: 2, outcome: "worked" }), refused(409, /stage 1/));
  await assert.rejects(() => decide({ stage: 1, finding: "attendance_genuine", reason: "no" }), refused(400, /reason/));
  await assert.rejects(() => decide({ stage: 1, finding: "attendance_genuine", evidenceKey: "old" }), refused(409, /changed/));
  await decide({ stage: 1, finding: "attendance_genuine" });
  await assert.rejects(() => world.payroll.save("A", "2027-01", {}, HR), refused(409, /Approved leave/));
  await decide({ stage: 2, outcome: "worked" });
  const record = await world.payroll.save("A", "2027-01", {}, HR);
  assert.deepEqual([record.netPay, record.calculation.unpaidLeaveDays], ["26000.00", 0]);
  assert.equal(world.database.dump("leaveRequests").l1.status, "Approved", "the leave request is not rewritten");
  assert.deepEqual(world.audit().filter((entry) => entry.action.includes("leaveConflict")).map((entry) => entry.by), ["Test HR", "Test HR"]);
});

// Company policy: only verified hours are paid. Missing attendance is still never an absence or a blocker.
test("a finished month with no attendance at all pays nothing, without recording an absence", async () => {
  const world = await setup({ worked: false });
  const view = await world.payroll.view("A", "2027-01");
  assert.deepEqual([view.netPay, view.calculation.absentDays, view.calculation.deductions.total, view.blockers], ["0.00", 0, "26000.00", []]);
  assert.ok(view.calculation.days.every((day) => day.effect === "none"));
  // Zero is saved only when HR confirms it, with a reason, and sees why it is zero.
  assert.ok(view.zeroPay.length);
  await assert.rejects(world.payroll.save("A", "2027-01", {}, HR), /comes to zero/);
  await assert.rejects(world.payroll.save("A", "2027-01", { confirmZeroPay: true }, HR), /reason/);
  const record = await world.payroll.save("A", "2027-01", { confirmZeroPay: true, changeReason: "Fictional: did not work this month" }, HR);
  assert.deepEqual([record.netPay, record.payslipNumber], ["0.00", "999SE0001"]);
  assert.equal(await world.payroll.hold("A", "2027-01", world.saved()), "");
  assert.match(await world.payroll.hold("A", "2027-01", { ...world.saved(), zeroPayConfirmed: undefined }), /has not been confirmed/);
  assert.equal(Object.keys(world.database.dump("attendanceRecords") || {}).length, 0, "no attendance is created");
});

test("absent, incomplete, flagged and unapproved-leave days are each unpaid once", async () => {
  const world = await setup();
  const put = (id, date, over) => world.put(date, over);
  put("no-out", "2027-01-04", { clockOut: "" });
  put("no-in", "2027-01-05", { clockIn: "" });
  put("flagged", "2027-01-06", { breakSource: "" });
  put("leave-mark", "2027-01-07", { attendanceStatus: "Leave", clockIn: "", clockOut: "", breakSource: "" });
  put("absent", "2027-01-08", { attendanceStatus: "Absent", clockIn: "", clockOut: "", breakSource: "" });
  for (const [id, status, date] of [["pending", "Pending", "2027-01-11"], ["rejected", "Rejected", "2027-01-12"]]) {
    world.database.put("leaveRequests", id, { employeeId: "A", type: "Annual Leave", startDate: date, endDate: date, days: 1, status });
  }
  const view = await world.payroll.view("A", "2027-01");
  assert.deepEqual([view.calculation.absentDays, view.calculation.unpaidLeaveDays, view.calculation.shortSeconds, view.netPay, view.blockers], [1, 0, 0, "21000.00", []]);
  await world.payroll.save("A", "2027-01", {}, HR);
  assert.equal(await world.payroll.hold("A", "2027-01", world.saved()), "");
});


// The increment is part of the confirmed monthly salary: it is reported, never paid a second time.
test("a salary increase is saved for the payslip and is not added to the pay", async () => {
  const world = await setup({ worked: false });
  const nov = await world.terms.create("A", { effectiveFromMonth: "2026-11", amount: 20000, currency: "LKR", inclusiveOfAllowances: true, source }, HR);
  await world.terms.confirm(nov.id, { version: nov.version, finalized: true }, HR);
  for (const date of workingDatesInMonth("2027-01")) world.put(date);
  world.put("2027-01-04", { attendanceStatus: "Absent", clockIn: "", clockOut: "", breakSource: "" });
  const record = await world.payroll.save("A", "2027-01", {}, HR);
  assert.deepEqual(record.calculation.salaryIncrease, { previousSalary: "20000.00", increment: "6000.00", updatedSalary: "26000.00" });
  // 26,000 less one absent day of 26. With the increment added twice this would be 31,000.
  assert.deepEqual([record.netPay, record.total, record.calculation.salary], ["25000.00", 25000, "26000.00"]);
  assert.equal(await world.payroll.hold("A", "2027-01", world.saved()), "");
});

test("without an earlier, lower confirmed salary no increment is reported or invented", async () => {
  const only = await setup();
  assert.equal((await only.payroll.save("A", "2027-01", {}, HR)).calculation.salaryIncrease, undefined);
  for (const [amount, confirmed] of [[30000, true], [20000, false]]) {
    const world = await setup();
    const nov = await world.terms.create("A", { effectiveFromMonth: "2026-11", amount, currency: "LKR", inclusiveOfAllowances: true, source }, HR);
    if (confirmed) await world.terms.confirm(nov.id, { version: nov.version, finalized: true }, HR);
    assert.equal((await world.payroll.save("A", "2027-01", {}, HR)).calculation.salaryIncrease, undefined, `${amount} ${confirmed}`);
  }
});

test("a calculated month stores HR's attendance check, and short days must be classified first", async () => {
  const world = await setup();
  world.put("2027-01-04", { clockOut: "18:00" });
  const service = world.payroll;
  const view = await service.view("A", "2027-01");
  const fullDays = view.calculation.days.filter((day) => day.effect === "full_day").length;
  await assert.rejects(service.save("A", "2027-01", { verification: null }, HR), { statusCode: 400, message: /Confirm that you have checked/ });
  await assert.rejects(service.save("A", "2027-01", { verification: { confirmed: true } }, HR), { statusCode: 400, message: /Classify every short day/ });
  const saved = await service.save("A", "2027-01", { verification: { confirmed: true, classifications: { "2027-01-04": "half_day" } } }, HR);
  assert.deepEqual([saved.verification.fullDays, saved.verification.halfDays, saved.netPay], [fullDays, 1, view.netPay]);
});
