// Attendance summary → payroll record → payment, against an in-memory Firestore.
// Requires --experimental-test-module-mocks (npm test sets it).
import assert from "node:assert/strict";
import { before, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

// Saved Full Day Rates: payroll takes the rate from here, never from the request.
const rate = (employeeId) => ({ employeeId, effectiveFromMonth: "2026-01", fullDayRate: 1000, increment: 0, createdAt: "2026-01-01T00:00:00Z" });
const database = createFakeFirestore({
  payRates: Object.fromEntries(["e1", "e2", "lk1", "lk2", "in1", "us1"].map((id) => [id, rate(id)])),
  employees: {
    e1: { name: "Test One", email: "one@example.test", department: "Design", status: "Active", countryCode: "US" },
    e2: { name: "Test Two", email: "two@example.test", department: "Design", status: "Active" },
  },
  attendanceMonthlySummaries: {
    "e1_2026-10": { employeeId: "e1", month: "2026-10", fullDays: 5, halfDays: 0 },
    "e1_2026-11": { employeeId: "e1", month: "2026-11", fullDays: 20, halfDays: 2 },
  },
});
mock.module("../config/firebase.js", { namedExports: { firestore: database } });

let payroll;
before(async () => { payroll = await import("../services/payrollService.js"); });

const user = { name: "HR Tester" };
const basic = { payableHours: 189, fullDayRate: 1000, increment: 0 };
// Hours typed into a month without attendance always need a reason.
const NO_ATTENDANCE = { correctionReason: "Hours from the signed timesheet." };
const workbook = { basicSalary: 52000, allowance: 0, incentive: 0, noPayLeaveDays: 0, missingLeadsHours: 0, workingDayDivisor: 26, hoursPerDay: 9, currency: "USD", incentiveNetTreatment: "exclude" };
const stored = async () => (await database.collection("payrollRecords").get()).docs;

test("each employee gets only their own attendance summary for the requested month", async () => {
  const rows = await payroll.listPayroll("2026-11");
  const one = rows.find((row) => row.id === "e1");
  assert.equal(one.attendanceSummary.fullDays, 20);
  assert.equal(rows.find((row) => row.id === "e2").attendanceSummary, null);
  assert.equal(one.record, null, "attendance alone never creates a payroll record");
});

test("a hand-entered month reports its daily attendance without turning it into pay figures", async () => {
  const day = (date, extra) => ({ employeeId: "e2", date, recordType: "dailyDetailed", attendanceStatus: "Present", clockIn: "8:00 AM", clockOut: "6:00 PM", leave: "", hoursSource: "", breakSource: "1.00", productiveSource: "", ...extra });
  const off = { clockIn: "", clockOut: "" };
  const added = [day("2026-11-02"), day("2026-11-03", { clockOut: "2:00 PM" }), day("2026-11-04", { attendanceStatus: "Absent", ...off }), day("2026-11-05", { attendanceStatus: "Leave", ...off }), day("2026-11-06", { attendanceStatus: "No clock out", clockOut: "" }), day("2026-10-01")];
  for (const item of added) await database.collection("attendanceRecords").doc(`e2_${item.date}`).set(item);
  const two = (await payroll.listPayroll("2026-11")).find((row) => row.id === "e2");
  assert.deepEqual(two.dailyAttendance, { days: 5, fullDays: 1, shortDays: 1, absentDays: 1, leaveDays: 1, otherDays: 1 });
  assert.equal(two.attendanceSummary, null, "daily records never become a monthly summary");
  assert.equal((await payroll.listPayroll("2026-11")).find((row) => row.id === "e1").dailyAttendance, null);
  assert.equal((await payroll.listPayroll("2027-01")).find((row) => row.id === "e2").dailyAttendance, null);
});

test("saving again updates the same record and keeps the payslip number", async () => {
  const first = await payroll.saveRecord("e1", "2026-11", basic, user, NO_ATTENDANCE);
  await assert.rejects(payroll.saveRecord("e1", "2026-11", { ...basic, payableHours: 180 }, user), { statusCode: 400, message: /reason/ });
  const second = await payroll.saveRecord("e1", "2026-11", { ...basic, payableHours: 180 }, user, { correctionReason: "Day count was typed wrongly." });
  assert.equal((await stored()).length, 1);
  assert.equal(second.payslipNumber, first.payslipNumber);
  assert.equal(second.total, 20000);
});

test("turning the workbook breakdown off removes the old net pay", async () => {
  await payroll.saveRecord("e1", "2026-11", { ...basic, ...workbook }, user, { correctionReason: "Added the workbook breakdown." });
  let record = (await stored())[0].data();
  assert.equal(record.workbookBreakdown.netPay, 52000);
  await payroll.saveRecord("e1", "2026-11", { ...basic, workbookEnabled: false }, user, { correctionReason: "Removed the workbook breakdown." });
  record = (await stored())[0].data();
  assert.equal(record.workbookBreakdown, undefined);
  assert.equal(record.currency, undefined);
  assert.equal(record.workbookEnabled, false);
  const [row] = await payroll.prepareBankExport({ period: "2026-11", countryCode: "US" });
  assert.equal(row.amount, record.total, "the export uses the current total, not the old net pay");
  assert.equal(row.currency, "LKR");
});

test("a paid record is locked", async () => {
  await payroll.confirmPayment({ employeeId: "e1", period: "2026-11", user, reference: "TEST" });
  await assert.rejects(payroll.saveRecord("e1", "2026-11", basic, user), /Paid payroll records cannot be edited/);
  await assert.rejects(payroll.confirmPayment({ employeeId: "e1", period: "2026-11", user }), /already marked Paid/);
});

test("every change to a hand-entered record is in the audit log with who, what and why", () => {
  const entries = Object.values(database.dump("payrollAuditLog"));
  assert.deepEqual(entries.map((item) => item.action).sort(), ["payroll.manualCorrected", "payroll.manualCorrected", "payroll.manualCorrected", "payroll.manualEntered"]);
  assert.ok(entries.every((item) => item.employeeId === "e1" && item.period === "2026-11"), JSON.stringify(entries));
  assert.ok(entries.some((item) => JSON.stringify(item).includes("Day count was typed wrongly.") && JSON.stringify(item).includes("HR Tester")));
});

test("the Sri Lanka and India drafts never mix, check their own fields and name who is in neither", async () => {
  const bank = { bankName: "Fictional Bank", accountHolderName: "Test", accountNumber: "123456789" };
  database.put("employees", "lk1", { name: "Lanka Person", countryCode: "LK", ...bank, bankCode: "7010", bankBranchCode: "001" });
  database.put("employees", "lk2", { name: "Lanka NoCodes", countryCode: "LK", ...bank });
  database.put("employees", "in1", { name: "India Person", countryCode: "IN", ...bank, ifscCode: "HDFC0001234" });
  database.put("employees", "us1", { name: "Other Country", countryCode: "US", ...bank });
  for (const id of ["lk1", "lk2", "in1", "us1"]) await payroll.saveRecord(id, "2026-11", basic, user, NO_ATTENDANCE);

  const lanka = await payroll.prepareBankExport({ period: "2026-11", countryCode: "LK" });
  assert.deepEqual(lanka.map((row) => row.employeeId).sort(), ["lk1", "lk2"]);
  assert.deepEqual(lanka.find((row) => row.employeeId === "lk1").validationErrors, []);
  assert.deepEqual(lanka.find((row) => row.employeeId === "lk2").validationErrors, ["Bank code is missing.", "Branch code is missing."]);
  assert.equal(lanka.find((row) => row.employeeId === "lk1").accountNumber, "123456789");

  const india = await payroll.prepareBankExport({ period: "2026-11", countryCode: "IN" });
  assert.deepEqual(india.map((row) => row.employeeId), ["in1"]);
  assert.deepEqual(india[0].validationErrors, ["Salary currency is LKR; the account is in India. Confirm the Wise conversion."]);
  assert.equal(india[0].ifscCode, "HDFC0001234");

  assert.deepEqual((await payroll.listUnexported("2026-11")).map((item) => item.employeeId), ["us1"]);
});
