// "Absent" with clock times is a conflict HR must decide before the month can be confirmed or paid.
// Real services and the real attendance route on an in-memory database; fictional people and figures.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import express from "express";
import { workingDatesInMonth } from "../utils/payrollPeriod.js";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const TOKENS = { "token-hr": "u-hr", "token-finance": "u-finance", "token-employee": "u-employee", "token-hr-inactive": "u-off", "token-stranger": "u-none" };
const person = (name, extra = {}) => ({ name, email: `${name.split(" ")[0].toLowerCase()}@example.test`, department: "SEO", status: "Active", role: "Employee", joiningDate: "2026-11-02", ...extra });
const people = () => ({
  EX1: person("Quin Clean"), EX2: person("Nila Fictional"),
  S1: { uid: "u-hr", name: "Hana Admin", role: "HR", status: "Active" },
  S2: { uid: "u-finance", name: "Fay Finance", role: "Finance", status: "Active" },
  S3: { uid: "u-employee", name: "Eli Example", role: "Employee", status: "Active" },
  S4: { uid: "u-off", name: "Ola Former", role: "HR", status: "Inactive" },
});

const payRates = () => Object.fromEntries(["EX1", "EX2"].map((id) => [id, { employeeId: id, effectiveFromMonth: "2026-01", fullDayRate: 1000, increment: 0, createdAt: "2026-01-01T00:00:00Z" }]));
let database;
// The services keep their collection references, so these look the current database up on each use.
const firestore = {
  collection: (name) => ({
    doc: (id) => database.collection(name).doc(id),
    get: () => database.collection(name).get(),
    where: (...args) => database.collection(name).where(...args),
  }),
  runTransaction: (work) => database.runTransaction(work),
};
const firebaseAuth = {
  verifyIdToken: async (token) => {
    if (!TOKENS[token]) throw Object.assign(new Error("bad token"), { code: "auth/argument-error" });
    return { uid: TOKENS[token], auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: "password" } };
  },
};
mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore, firebaseAuth, storageBucket: {}, admin: {} } });

database = createFakeFirestore({ employees: people(), payRates: payRates() });
const { importAttendanceRecords } = await import("../services/attendanceService.js");
const records = await import("../services/attendanceRecordService.js");
const payroll = await import("../services/payrollService.js");
const { calculatePay, classifyRecord } = await import("../services/payrollEngine.js");
const { createPayrollReadinessService } = await import("../services/payrollReadinessService.js");
const { absentConflictOf, calculateAttendance, ABSENT_CONFLICT_MESSAGE } = await import("../utils/attendanceCalculation.js");
const { default: router } = await import("../routes/attendance.route.js");

const HR = { id: "u-hr", name: "Hana Admin" };
const WHY = "Checked with the team lead and the door log.";
// January 2027: 26 working days. 40,000 / 26 = 1,538.46 a day; one hour = 170.94.
const MONTH = "2027-01";
// A month that is still typed in by hand.
const MANUAL = "2026-12";
const day = (date, extra = {}) => ({
  recordType: "dailyDetailed", rowNumber: 2, employeeId: "EX1", date,
  day: new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }),
  clockIn: "", clockOut: "", attendanceStatus: "Absent", leave: "", hoursSource: "", breakSource: "1", productiveSource: "", ...extra,
});
const CLOCKED = { clockIn: "8:00 AM", clockOut: "5:00 PM" };
const add = async (...rows) => {
  const result = await importAttendanceRecords(rows, HR.id, { actorName: HR.name, sourceTimeZone: "America/New_York" });
  assert.equal(result.imported, rows.length, JSON.stringify(result.results));
};
const stored = (id) => database.dump("attendanceRecords")[id];
const audit = () => Object.values(database.dump("attendanceAuditLog"));
const salary = { amount: "40000", currency: "LKR" };
// Every other working day worked in full, so only the day under test changes the pay.
const pay = (employeeId = "EX1") => {
  const own = Object.values(database.dump("attendanceRecords")).filter((item) => item.employeeId === employeeId);
  const rest = workingDatesInMonth(MONTH).filter((date) => !own.some((item) => item.date === date)).map((date) => {
    const record = { employeeId, recordType: "dailyDetailed", date, attendanceStatus: "Present", clockIn: "09:00", clockOut: "19:00", breakSource: "1:00" };
    return { ...record, calculation: calculateAttendance(record) };
  });
  return calculatePay({ month: MONTH, salary, records: [...own, ...rest] });
};
const readiness = (period = MONTH) => createPayrollReadinessService({ database: firestore, terms: { payrollEligibility: async () => ({ ok: true, salary, blockers: [] }) } }).readiness(period);
const ready = async (id, period) => (await readiness(period)).employees.find((item) => item.id === id);
const entry = { fullDayRate: 1000, increment: 0 };
// A month without daily records: HR enters the verified hours.
const typed = { ...entry, payableHours: 180 };
const ID = "EX1_2027-01-04";
const resolve = (body, id = ID) => records.resolveConflict(id, { reason: WHY, version: stored(id)?.version ?? 0, ...body }, HR);

beforeEach(() => { database = createFakeFirestore({ employees: people(), payRates: payRates() }); });

test("Absent without clock times keeps the existing full-day deduction", async () => {
  await add(day("2027-01-04"));
  assert.equal(absentConflictOf(stored(ID)), null);
  const result = pay();
  assert.deepEqual([result.absentDays, result.deductions.absence, result.blockers], [1, "1538.46", []]);
});

for (const [label, clocks] of [["Clock In only", { clockIn: "8:00 AM" }], ["Clock Out only", { clockOut: "5:00 PM" }], ["both clock times", CLOCKED]]) {
  test(`Absent with ${label} is a conflict: neither absent nor worked`, async () => {
    await add(day("2027-01-04", clocks));
    assert.equal(absentConflictOf(stored(ID)).state, "unresolved");
    assert.equal(classifyRecord(stored(ID)).effect, "absent_conflict");
    const { record } = await records.getRecord(ID);
    assert.equal(record.conflict.state, "unresolved");
    // A lone Clock Out cannot be placed in New York time, so that warning is kept alongside.
    assert.equal(record.calculation.review.at(-1), ABSENT_CONFLICT_MESSAGE);
    const result = pay();
    assert.deepEqual([result.absentDays, result.shortSeconds, result.deductions.total, result.days.find((item) => item.date === "2027-01-04").effect], [0, 0, "1538.46", "absent_conflict"]);
    assert.deepEqual([result.blockers[0].code, result.blockers[0].dates], ["ATTENDANCE_ABSENT_CONFLICT", ["2027-01-04"]]);
  });
}

test("an open conflict blocks readiness, payment, payslip sharing and the bank draft for that employee and month only", async () => {
  await add(day("2026-12-07", CLOCKED), day("2026-12-07", { employeeId: "EX2" }));
  database = createFakeFirestore({ employees: { ...people(), EX1: { ...people().EX1, countryCode: "LK" }, EX2: { ...people().EX2, countryCode: "LK" } }, attendanceRecords: database.dump("attendanceRecords"), payRates: payRates() });
  await payroll.saveRecord("EX1", MANUAL, entry, HR);
  await payroll.saveRecord("EX2", MANUAL, entry, HR);

  const quin = await ready("EX1", MANUAL);
  assert.equal(quin.state, "needs_action");
  assert.equal(quin.preview, null, "no amount is shown for a held month");
  const blocker = quin.blockers.find((item) => item.code === "ATTENDANCE_ABSENT_CONFLICT");
  assert.deepEqual(blocker.days, [{ date: "2026-12-07", status: "Absent", clockIn: "8:00 AM", clockOut: "5:00 PM" }]);
  await assert.rejects(payroll.confirmPayment({ employeeId: "EX1", period: MANUAL, user: HR }), { statusCode: 409, message: /Attendance Conflict/ });
  await assert.rejects(payroll.sharePayslip("EX1", MANUAL, "JVBERg=="), { statusCode: 409 });
  const draft = await payroll.prepareBankExport({ period: MANUAL, countryCode: "LK" });
  assert.equal(draft.find((row) => row.employeeId === "EX1").amount, "");
  assert.notEqual(draft.find((row) => row.employeeId === "EX2").amount, "");
  const rows = await payroll.listPayroll(MANUAL);
  assert.deepEqual(rows.find((row) => row.id === "EX1").attendanceConflictDates, ["2026-12-07"]);
  assert.deepEqual(rows.find((row) => row.id === "EX2").attendanceConflictDates, []);
  // The other employee is unaffected: their own absence is still calculated and payable.
  assert.equal(await ready("EX2", MANUAL), undefined);
  assert.equal((await payroll.confirmPayment({ employeeId: "EX2", period: MANUAL, user: HR })).paymentStatus, "Paid");
  // Another month of the same employee is not held.
  await payroll.saveRecord("EX1", "2026-11", typed, HR, { correctionReason: WHY });
  assert.equal((await payroll.confirmPayment({ employeeId: "EX1", period: "2026-11", user: HR })).paymentStatus, "Paid");
});

test("months the system does not calculate still list the conflict", async () => {
  await add(day("2026-12-07", CLOCKED));
  const result = await readiness("2026-12");
  assert.deepEqual([result.systemMonth, result.employees.map((item) => [item.id, item.blockers[0].code])], [false, [["EX1", "ATTENDANCE_ABSENT_CONFLICT"]]]);
});

test("a Sunday is not a working day, so it never holds up pay", async () => {
  await add(day("2026-12-06", CLOCKED));
  assert.deepEqual(pay().blockers, []);
  await payroll.saveRecord("EX1", MANUAL, entry, HR);
  assert.equal((await payroll.confirmPayment({ employeeId: "EX1", period: MANUAL, user: HR })).paymentStatus, "Paid");
});

test("an ordinary edit cannot make an open conflict disappear; a delete needs a reason and is audited", async () => {
  await add(day("2027-01-04", CLOCKED));
  const before = stored(ID);
  await assert.rejects(records.updateRecord(ID, { values: { attendanceStatus: "Present" }, version: 0 }, HR), { statusCode: 409 });
  await assert.rejects(records.updateRecord(ID, { values: { clockIn: "", clockOut: "" }, version: 0 }, HR), { statusCode: 409 });
  await assert.rejects(records.deleteRecord(ID, { version: 0 }, HR), { statusCode: 400 });
  assert.deepEqual(stored(ID), before);
  // A wrongly imported day can be removed, so the corrected one can be imported.
  await records.deleteRecord(ID, { version: 0, reason: WHY }, HR);
  assert.equal(stored(ID), undefined);
  const removed = audit().find((item) => item.action === "deleted");
  assert.deepEqual([removed.reason, removed.before.attendanceStatus, removed.before.clockIn], [WHY, "Absent", "8:00 AM"]);
});

test("Confirm Absent: status kept, full-day deduction applies, original and decision audited", async () => {
  await add(day("2027-01-04", CLOCKED));
  const result = await resolve({ decision: "absent" });
  assert.deepEqual([result.attendanceStatus, result.conflict.state, result.calculation.review, result.payrollEffect], ["Absent", "confirmed_absent", [], "none"]);
  const saved = stored(ID);
  assert.deepEqual([saved.conflictReview.decision, saved.conflictReview.reason, saved.conflictReview.by, saved.original.clockIn, saved.version], ["absent", WHY, HR, "8:00 AM", 1]);
  assert.ok(!Number.isNaN(Date.parse(saved.conflictReview.at)));
  const event = audit().find((item) => item.action === "confirmed_absent");
  assert.deepEqual([event.reason, event.by, event.before.attendanceStatus, event.after.attendanceStatus, event.before.clockOut], [WHY, HR, "Absent", "Absent", "5:00 PM"]);
  assert.deepEqual([pay().absentDays, pay().deductions.absence], [1, "1538.46"]);
  // Changing the times afterwards reopens the conflict.
  await records.updateRecord(ID, { values: { clockOut: "6:00 PM" }, version: 1 }, HR);
  assert.equal(absentConflictOf(stored(ID)).state, "unresolved");
});

test("Confirm Worked: the verified hours are used, and the original values stay in the audit", async () => {
  await add(day("2027-01-04", { clockIn: "8:00 AM" }));
  const result = await resolve({ decision: "worked", values: { clockOut: "5:00 PM" } });
  assert.deepEqual([result.attendanceStatus, result.clockOut, result.calculation.result, result.calculation.shortfallSeconds], ["Present", "5:00 PM", "short", 3600]);
  assert.equal(result.conflict, undefined);
  const event = audit().find((item) => item.action === "confirmed_worked");
  assert.deepEqual([event.before.attendanceStatus, event.before.clockOut, event.after.attendanceStatus, event.after.clockOut, event.reason, event.by], ["Absent", "", "Present", "5:00 PM", WHY, HR]);
  const calculated = pay();
  assert.deepEqual([calculated.absentDays, calculated.deductions.shortTime, calculated.deductions.total, calculated.blockers], [0, "170.94", "170.94", []]);
  assert.equal((await ready("EX1")).preview.netPay, "1367.52");
});

test("Confirm Worked on a day whose time zone was never placed needs HR to state the zone", async () => {
  await add(day("2027-01-04", { clockOut: "5:00 PM" }));
  await assert.rejects(resolve({ decision: "worked", values: { clockIn: "8:00 AM" } }), { statusCode: 400, message: /cannot be calculated/ });
  const result = await resolve({ decision: "worked", values: { clockIn: "8:00 AM", confirmTimeZone: "America/New_York" } });
  assert.deepEqual([result.attendanceStatus, result.calculation.result, result.calculation.productiveSeconds], ["Present", "short", 8 * 3600]);
});

test("a second confirmation and invalid confirmations are rejected and change nothing", async () => {
  await add(day("2027-01-04", CLOCKED), day("2027-01-05"));
  const refused = async (body, statusCode, id = ID) => {
    const before = JSON.stringify([database.dump("attendanceRecords"), audit().length]);
    await assert.rejects(records.resolveConflict(id, body, HR), { statusCode });
    assert.equal(JSON.stringify([database.dump("attendanceRecords"), audit().length]), before);
  };
  await refused({ decision: "maybe", reason: WHY, version: 0 }, 400);
  await refused({ decision: "absent", reason: "short", version: 0 }, 400);
  await refused({ decision: "absent", version: 0 }, 400);
  await refused({ decision: "absent", reason: WHY, version: 7 }, 409);
  await refused({ decision: "worked", reason: WHY, version: 0, values: { attendanceStatus: "Leave" } }, 400);
  await refused({ decision: "worked", reason: WHY, version: 0, values: { clockOut: "" } }, 400);
  await refused({ decision: "worked", reason: WHY, version: 0, values: { breakSource: "" } }, 400);
  await refused({ decision: "absent", reason: WHY, version: 0 }, 409, "EX1_2027-01-05");
  await refused({ decision: "absent", reason: WHY, version: 0 }, 404, "EX1_2027-01-30");
  await resolve({ decision: "absent" });
  await refused({ decision: "absent", reason: WHY, version: 1 }, 409);
  await refused({ decision: "worked", reason: WHY, version: 1 }, 409);
});

test("a Paid payroll record is never changed by a decision", async () => {
  await add(day("2026-12-08", { employeeId: "EX1", attendanceStatus: "Present", ...CLOCKED }));
  await payroll.saveRecord("EX1", MANUAL, entry, HR);
  await payroll.confirmPayment({ employeeId: "EX1", period: MANUAL, user: HR });
  await add(day("2026-12-07", CLOCKED));
  const paid = database.dump("payrollRecords")[`EX1_${MANUAL}`];
  const result = await resolve({ decision: "absent" }, "EX1_2026-12-07");
  assert.equal(result.payrollEffect, "paid_unchanged");
  assert.deepEqual(database.dump("payrollRecords")[`EX1_${MANUAL}`], paid);
});

test("an unpaid payroll record must be saved again before it can be confirmed", async () => {
  await add(day("2026-12-07", CLOCKED));
  await payroll.saveRecord("EX1", MANUAL, entry, HR);
  const result = await resolve({ decision: "worked", values: {} }, "EX1_2026-12-07");
  assert.equal(result.payrollEffect, "recalculation_required");
  assert.match(database.dump("payrollRecords")[`EX1_${MANUAL}`].recalculationRequired.reason, /2026-12-07/);
  await assert.rejects(payroll.confirmPayment({ employeeId: "EX1", period: MANUAL, user: HR }), { statusCode: 409, message: /save the payroll again/ });
  await assert.rejects(payroll.sharePayslip("EX1", MANUAL, "JVBERg=="), { statusCode: 409 });
  // Saving again without saying why would clear the hold silently, so it is refused and the hold stays.
  await assert.rejects(payroll.saveRecord("EX1", MANUAL, entry, HR), { statusCode: 400, message: /reason/ });
  assert.ok(database.dump("payrollRecords")[`EX1_${MANUAL}`].recalculationRequired);
  await payroll.saveRecord("EX1", MANUAL, entry, HR, { correctionReason: WHY });
  assert.equal(database.dump("payrollRecords")[`EX1_${MANUAL}`].recalculationRequired, undefined);
  assert.equal((await payroll.confirmPayment({ employeeId: "EX1", period: MANUAL, user: HR })).paymentStatus, "Paid");
});

let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/attendance", router);
  await new Promise((done) => { server = app.listen(0, "127.0.0.1", done); });
  base = `http://127.0.0.1:${server.address().port}/api/attendance`;
});
after(() => new Promise((done) => server.close(done)));

test("only an active HR account can resolve a conflict", async () => {
  await add(day("2027-01-04", CLOCKED));
  const post = async (token) => {
    const response = await fetch(`${base}/${ID}/resolve-conflict`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ decision: "absent", reason: WHY, version: 0 }),
    });
    return { status: response.status, text: await response.text() };
  };
  const before = JSON.stringify(stored(ID));
  for (const token of ["token-finance", "token-employee", "token-hr-inactive", "token-stranger"]) {
    const response = await post(token);
    assert.equal(response.status, 403, `${token}: ${response.status} ${response.text}`);
    assert.doesNotMatch(response.text, /Quin|2027|clockIn/, token);
  }
  for (const token of [undefined, "forged"]) assert.equal((await post(token)).status, 401);
  assert.equal(JSON.stringify(stored(ID)), before);
  const allowed = await post("token-hr");
  assert.equal(allowed.status, 200, allowed.text);
  assert.equal(stored(ID).conflictReview.by.name, "Hana Admin");
});
