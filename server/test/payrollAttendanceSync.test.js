// A saved payroll and the attendance it was made from: what is flagged, what is never touched.
import assert from "node:assert/strict";
import { before, beforeEach, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const database = createFakeFirestore();
let payroll;

before(async () => {
  mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore: database, firebaseAuth: {}, storageBucket: {}, admin: {} } });
  mock.module(new URL("../services/auditService.js", import.meta.url).href, { namedExports: { logAudit: async () => {}, writeAuditEntry: async () => true } });
  payroll = await import("../services/payrollService.js");
});

const PERIOD = "2026-11";
const hr = { id: "HR1", name: "Hana Admin" };
const put = (collection, id, data) => database.collection(collection).doc(id).set(data);
const day = (employeeId, date, clockOut = "6:00 PM") => put("attendanceRecords", `${employeeId}_${date}`, {
  recordType: "dailyDetailed", employeeId, date, day: "Mon", clockIn: "8:00 AM", clockOut, attendanceStatus: "Present", breakSource: "1",
});
const rowOf = async (employeeId) => (await payroll.listPayroll(PERIOD)).find((item) => item.id === employeeId);
// Saved the way HR saves it: every short day classified first.
const save = async (employeeId, entry = {}) => {
  const short = (await rowOf(employeeId)).attendanceSheet.days.filter((item) => item.kind === "short");
  return payroll.saveRecord(employeeId, PERIOD, { bonus: 0, ...entry }, hr, {
    correctionReason: "Fictional reason for this test.",
    verification: { confirmed: true, classifications: Object.fromEntries(short.map((item) => [item.date, "short_day"])) },
  });
};

let number = 0;
let id;
beforeEach(async () => {
  id = `E${++number}`;
  await put("employees", id, { name: `Fictional ${id}`, email: `${id}@example.test`, department: "SEO", status: "Active" });
  await put("payRates", `${id}_${PERIOD}`, { employeeId: id, effectiveFromMonth: PERIOD, fullDayRate: 900, increment: 0 });
});

test("hours typed with no attendance are flagged once attendance is recorded", async () => {
  await save(id, { payableHours: 100 });
  assert.equal((await rowOf(id)).attendanceChanged, false);
  await day(id, "2026-11-02");
  const row = await rowOf(id);
  assert.equal(row.attendanceChanged, true);
  assert.equal(row.latestPay.payableSeconds, 9 * 3600);
  assert.equal(row.latestPay.total, 900);
  assert.equal(row.record.total, 10000, "the saved figures are not rewritten");
  await assert.rejects(payroll.confirmPayment({ employeeId: id, period: PERIOD, user: hr }), { statusCode: 409 });
});

test("saving again on the latest attendance clears the flag; the bonus is part of the latest figure", async () => {
  await day(id, "2026-11-02");
  await save(id, { bonus: 50 });
  await day(id, "2026-11-02", "1:00 PM");
  assert.equal((await rowOf(id)).latestPay.total, 450);
  await save(id, { bonus: 50 });
  const row = await rowOf(id);
  assert.equal(row.attendanceChanged, false);
  assert.equal(row.latestPay, null);
  assert.equal(row.record.total, 450);
});

test("a paid month is never changed; HR is told only about attendance touched after the payment", async () => {
  await day(id, "2026-11-02");
  await save(id);
  const audit = (at) => database.collection("attendanceAuditLog").doc().set({ employeeId: id, date: "2026-11-02", at });
  await audit("2020-01-01T00:00:00.000Z");
  await payroll.confirmPayment({ employeeId: id, period: PERIOD, user: hr });
  const paid = (await rowOf(id)).record;
  assert.equal((await rowOf(id)).attendanceChangedAfterPayment, false);
  await audit("2999-01-01T00:00:00.000Z");
  await day(id, "2026-11-02", "1:00 PM");
  const row = await rowOf(id);
  assert.deepEqual([row.attendanceChangedAfterPayment, row.attendanceChanged, row.latestPay], [true, false, null]);
  assert.deepEqual(row.record, paid);
});

test("a shared payslip link stops working once its figures are out of date", async () => {
  await day(id, "2026-11-02");
  await save(id);
  const pdf = Buffer.from("%PDF-1.4 fictional").toString("base64");
  const first = await payroll.sharePayslip(id, PERIOD, pdf);
  assert.ok(await payroll.getSharedPayslip(first.token));
  await day(id, "2026-11-02", "1:00 PM");
  assert.equal(await payroll.getSharedPayslip(first.token), null, "attendance changed");
  await save(id);
  assert.equal(await payroll.getSharedPayslip(first.token), null, "the payroll was saved again");
  const second = await payroll.sharePayslip(id, PERIOD, pdf);
  assert.ok(await payroll.getSharedPayslip(second.token));
});
