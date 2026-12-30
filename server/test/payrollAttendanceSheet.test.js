// Pay for hours worked: attendance to payable hours, saving, overwrite protection and the audit trail, against an
// in-memory Firestore with made-up data. Requires --experimental-test-module-mocks (npm test sets it).
import assert from "node:assert/strict";
import { before, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const database = createFakeFirestore({
  employees: { e1: { name: "Test One", email: "one@example.test", department: "Design", status: "Active" } },
  // The saved Full Day Rate: payroll takes it from here, never from the request.
  payRates: { r1: { employeeId: "e1", effectiveFromMonth: "2026-11", fullDayRate: 1000, increment: 0, createdAt: "2026-11-01T00:00:00Z" } },
});
mock.module("../config/firebase.js", { namedExports: { firestore: database, firebaseAuth: {} } });

let payroll, sheetOf, requireRecentPassword;
const day = (date, extra = {}) => ({ employeeId: "e1", date, recordType: "dailyDetailed", attendanceStatus: "Present", clockIn: "8:00 AM", clockOut: "6:00 PM", leave: "", hoursSource: "", breakSource: "1.00", productiveSource: "", ...extra });
// 25 Monday-to-Saturday days: 16 with 9 productive hours, 9 with 8.
const dates = Array.from({ length: 30 }, (_, index) => `2026-11-${String(index + 1).padStart(2, "0")}`).filter((date) => new Date(`${date}T00:00:00Z`).getUTCDay() !== 0).slice(0, 25);
const month = dates.map((date, index) => day(date, index < 16 ? {} : { clockOut: "5:00 PM" }));
const put = (record) => database.collection("attendanceRecords").doc(`e1_${record.date}`).set(record);
const attendanceNow = async () => (await database.collection("attendanceRecords").get()).docs.map((doc) => doc.data());
const user = { id: "hr-1", name: "HR Tester" };
const figures = { bonus: 0 };
const row = async () => (await payroll.listPayroll("2026-11"))[0];

before(async () => {
  payroll = await import("../services/payrollService.js");
  ({ attendanceSheetOf: sheetOf } = await import("../utils/payrollAttendanceSheet.js"));
  ({ requireRecentPassword } = await import("../controllers/payroll.controller.js"));
  for (const record of month) await put(record);
});

test("short days pay their hours in proportion; the shortfall is taken once", () => {
  const { counts } = sheetOf(month, "2026-11");
  // 16 days of 9 h and 9 days of 8 h = 216 h of the 225 h November 2026 requires.
  assert.deepEqual([counts.workingDays, counts.fullDays, counts.shortDays, counts.payableSeconds / 3600, counts.requiredSeconds / 3600, counts.shortfallSeconds / 3600], [25, 16, 9, 216, 225, 9]);
  assert.equal(sheetOf(month, "2026-10").counts.payableSeconds, 0);
});

test("breaks and extra hours are not paid; absent, leave, Sunday, unverified and missing days pay nothing", () => {
  const off = { clockIn: "", clockOut: "" };
  const { days, counts } = sheetOf([
    day("2026-11-01"), day("2026-11-02", { attendanceStatus: "Half day", clockOut: "1:00 PM" }), day("2026-11-03", { clockOut: "9:00 PM" }),
    day("2026-11-04", { attendanceStatus: "Absent", ...off }), day("2026-11-05", { attendanceStatus: "Absent" }),
    day("2026-11-06", { attendanceStatus: "Leave", ...off }), day("2026-11-07", { clockOut: "" }),
  ], "2026-11");
  assert.deepEqual(days.map((item) => [item.kind, item.payableSeconds / 3600]), [["sunday", 0], ["short", 4], ["full", 9], ["absent", 0], ["conflict", 0], ["leave", 0], ["unverified", 0]]);
  assert.deepEqual([counts.payableSeconds / 3600, counts.missingDays], [13, 0]);
});

test("a past working day without a record is one unpaid Leave Day; paid holidays and future days are not", () => {
  const records = [day("2026-12-01"), day("2026-12-02", { attendanceStatus: "Leave", clockIn: "", clockOut: "" })];
  const { days, counts } = sheetOf(records, "2026-12", {
    today: "2026-12-08", startDate: "2026-12-01",
    paidLeave: { "2026-12-04": { fraction: 1, name: "Paid holiday" } }, unpaidLeave: ["2026-12-03"],
  });
  // 3, 5 and 7 December are Leave Days; 4 is paid leave; 6 is a Sunday; 8 onwards has not passed.
  assert.deepEqual(days.filter((item) => item.kind === "leave_day").map((item) => item.date), ["2026-12-03", "2026-12-05", "2026-12-07"]);
  assert.deepEqual([counts.recordedDays, counts.missingDays, counts.leaveDays, counts.paidLeaveDays, counts.payableSeconds / 3600], [2, 3, 4, 1, 18]);
  // Nothing before the joining date, and no record is made up for any of them.
  assert.equal(sheetOf([], "2026-12", { today: "2026-12-08", startDate: "2026-12-07" }).counts.missingDays, 1);
  assert.equal(records.length, 2);
  // Leave Days appear as time passes; they do not mark a saved payroll as changed.
  assert.equal(sheetOf(records, "2026-12", { today: "2026-12-05" }).fingerprint, sheetOf(records, "2026-12", { today: "2026-12-20" }).fingerprint);
});

test("Sunday pays nothing even with full attendance, and paid leave never adds to a worked day", () => {
  const { counts } = sheetOf([day("2026-12-06"), day("2026-12-07")], "2026-12", { paidLeave: { "2026-12-07": { fraction: 1, name: "Paid holiday" } } });
  assert.equal(counts.payableSeconds / 3600, 9);
});

test("10 hours less a 1 hour break is 9 productive hours; 9 hours less the break is 8", () => {
  const hours = (clockOut) => sheetOf([day("2026-11-02", { clockOut })], "2026-11").days.map((item) => [item.totalHours, item.breakHours, item.productiveHours, item.payableSeconds / 3600])[0];
  assert.deepEqual(hours("6:00 PM"), [10, 1, 9, 9]);
  assert.deepEqual(hours("5:00 PM"), [9, 1, 8, 8]);
});

test("changing payroll needs a password typed in the last five minutes", () => {
  const answer = (user) => {
    const seen = { status: 200, passed: false };
    const res = { status: (code) => { seen.status = code; return res; }, json: (body) => { seen.body = body; return res; } };
    requireRecentPassword({ user }, res, () => { seen.passed = true; });
    return seen;
  };
  const now = Math.floor(Date.now() / 1000);
  const password = { sign_in_provider: "password" };
  assert.equal(answer({ auth_time: now - 10, firebase: password }).passed, true);
  for (const user of [{ auth_time: now - 3600, firebase: password }, { auth_time: now - 10, firebase: { sign_in_provider: "google.com" } }, { firebase: password }, undefined]) {
    const seen = answer(user);
    assert.equal(seen.passed, false);
    assert.equal(seen.status, 403);
    assert.equal(seen.body.code, "REAUTH_REQUIRED");
  }
});

test("saving pays the attendance hours, keeps an audit trail and never touches attendance", async () => {
  const before = JSON.stringify(await attendanceNow());
  const start = await row();
  assert.deepEqual([start.draftPay.total, start.suggested.fullDayRate, start.suggested.rateFrom], [24000, 1000, "2026-11"]);
  // Before the saved rate starts there is no rate, so no amount: none is assumed and nothing can be saved.
  const earlier = (await payroll.listPayroll("2026-10"))[0];
  assert.deepEqual([earlier.suggested.fullDayRate, earlier.draftPay], [null, null]);
  await assert.rejects(payroll.saveRecord("e1", "2026-10", { bonus: 0, payableHours: 9 }, user), { statusCode: 409, message: /Rate not set/ });
  await payroll.saveRecord("e1", "2026-11", figures, user, { attendanceFingerprint: start.attendanceSheet.fingerprint, expectedUpdatedAt: "" });
  const saved = await row();
  // 216 h x (1,000 / 9) = 24,000.00; the 9 short hours are not added and not deducted again.
  assert.deepEqual([saved.record.total, saved.record.payableHours, saved.record.hourlyRate, saved.record.shortfallSeconds / 3600, saved.record.payBasis], [24000, 216, 111.11, 9, "hours-v2"]);
  assert.equal(JSON.stringify(await attendanceNow()), before);

  await assert.rejects(payroll.saveRecord("e1", "2026-11", { ...figures, payableHours: 225 }, user), { statusCode: 400, message: /reason/ });
  await payroll.saveRecord("e1", "2026-11", { ...figures, payableHours: 225 }, user, { correctionReason: "Approved by the manager.", expectedUpdatedAt: saved.record.updatedAt });
  const latest = (await payroll.payrollHistory("e1", "2026-11")).find((entry) => entry.reason);
  assert.equal(latest.by, "HR Tester");
  assert.ok(latest.at);
  assert.deepEqual(latest.changes.find((change) => change.field === "payableHours"), { field: "payableHours", from: 216, to: 225 });
  assert.equal((await row()).record.total, 25000);
});

test("a stale editor is refused", async () => {
  await assert.rejects(payroll.saveRecord("e1", "2026-11", figures, user, { correctionReason: "A late second editor.", expectedUpdatedAt: "2026-01-01T00:00:00.000Z" }), { statusCode: 409 });
  await assert.rejects(payroll.saveRecord("e1", "2026-11", figures, user, { attendanceFingerprint: "old" }), { statusCode: 409 });
});

test("a later attendance change holds payment until HR saves the figures again", async () => {
  await put(day(dates[0], { clockOut: "3:00 PM" }));
  const changed = await row();
  assert.equal(changed.attendanceChanged, true);
  assert.match(changed.paymentHold, /Attendance changed/);
  assert.equal(changed.record.total, 25000, "saved figures are never rewritten by an attendance change");
  await assert.rejects(payroll.confirmPayment({ employeeId: "e1", period: "2026-11", user }), { statusCode: 409, message: /Attendance changed/ });
  await payroll.saveRecord("e1", "2026-11", figures, user, { correctionReason: "Reviewed after the edit." });
  const reviewed = await row();
  assert.deepEqual([reviewed.attendanceChanged, reviewed.record.payableHours, reviewed.record.total], [false, 213, 23666.67]);
  await payroll.confirmPayment({ employeeId: "e1", period: "2026-11", user });
  await assert.rejects(payroll.saveRecord("e1", "2026-11", figures, user, { correctionReason: "After it was paid." }), { statusCode: 409 });
});

test("an unpaid record saved on the old basis is held until it is saved on hours", async () => {
  await database.collection("attendanceRecords").doc("e1_2026-12-01").set(day("2026-12-01"));
  await database.collection("payrollRecords").doc("e1_2026-12").set({ employeeId: "e1", period: "2026-12", fullDays: 1, halfDays: 0, laggingHours: 2, total: 1200, paymentStatus: "Unpaid" });
  await assert.rejects(payroll.confirmPayment({ employeeId: "e1", period: "2026-12", user }), { statusCode: 409, message: /pay-for-hours-worked/ });
});
