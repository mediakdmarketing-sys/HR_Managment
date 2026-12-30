// Automatic payroll against the Firebase EMULATORS: real transactions, queries and stored documents.
// Offer Letter leave, approval, the two-stage conflict, save, payment hold and contract renewals.
// Project "demo-hrms-test". Fictional data only.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { EMULATOR_PROJECT, assertEmulatorOnly, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { importAttendanceRecords } = await import("../../services/attendanceService.js");
const payroll = await import("../../services/payrollService.js");
const { updateLeaveStatus } = await import("../../services/leaveService.js");
const { createSalaryTermService } = await import("../../services/salaryTermService.js");
const { createContractService } = await import("../../services/contractService.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const HR = { id: "HR1", name: "Hana Admin", role: "HR" };
const WHY = "Checked with the team lead and the door log.";
const MONTH = "2027-01";
const database = { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) };
const data = async (collection, id) => (await firestore.collection(collection).doc(id).get()).data();
const all = async (collection) => (await firestore.collection(collection).get()).docs.map((document) => ({ id: document.id, ...document.data() }));
const attend = async (date, day, status, clocks = true) => {
  const result = await importAttendanceRecords([{
    recordType: "dailyDetailed", rowNumber: 2, employeeId: "EX1", date, day, clockIn: clocks ? "9:00 AM" : "", clockOut: clocks ? "7:00 PM" : "",
    attendanceStatus: status, leave: "", hoursSource: "", breakSource: "1", productiveSource: "",
  }], HR.id, { actorName: HR.name, sourceTimeZone: "America/New_York" });
  assert.equal(result.imported, 1, JSON.stringify(result.results));
};

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("employees").doc("EX1").set({ name: "Quin Clean", email: "quin@example.test", role: "Employee", department: "SEO", status: "Active", joiningDate: "2026-08-01", countryCode: "LK" });
  const terms = createSalaryTermService({ database });
  const source = { type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-1", issueDate: "2026-11-05", documentDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "" };
  const term = await terms.create("EX1", { effectiveFromMonth: "2026-12", amount: 26000, currency: "LKR", inclusiveOfAllowances: true, source }, HR);
  await terms.confirm(term.id, { version: term.version, finalized: true }, HR);
});

test("[emulator] company leave, approval, conflict decision, save, payment hold and payment are stored", async () => {
  const request = (type, date) => ({ employeeId: "EX1", employeeName: "Quin Clean", type, startDate: date, endDate: date, days: 1, status: "Pending", reason: "Test", createdAt: "2026-12-19T00:00:00Z" });
  await firestore.collection("leaveRequests").doc("paid").set(request("Cultural holiday", "2027-01-11"));
  await firestore.collection("leaveRequests").doc("unpaid").set(request("Personal Leave", "2027-01-12"));
  // Approval must come before the day, so the clock is set for these two decisions.
  mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-20T15:00:00Z") });
  await updateLeaveStatus("paid", "Approved", HR);
  await updateLeaveStatus("unpaid", "Approved", HR);
  mock.timers.reset();
  assert.deepEqual([(await data("leaveRequests", "paid")).paidDays, (await data("leaveRequests", "unpaid")).paidDays, (await data("leaveRequests", "unpaid")).unpaidDays], [1, 0, 1]);

  // Recorded work on the approved unpaid day: two stages before the month can be saved.
  await attend("2027-01-12", "Tue", "Present");
  const [conflict] = (await payroll.systemPayroll.view("EX1", MONTH)).leaveConflicts;
  await assert.rejects(payroll.systemPayroll.save("EX1", MONTH, {}, HR), { statusCode: 409 });
  const decide = (body) => payroll.systemPayroll.decideLeaveConflict("EX1", "2027-01-12", { evidenceKey: conflict.evidenceKey, reason: WHY, ...body }, HR);
  await decide({ stage: 1, finding: "attendance_wrong" });
  await decide({ stage: 2, outcome: "leave" });

  const bonus = { label: "Project bonus", type: "add", amount: "500", reason: "Approved by the manager in January" };
  const saved = await payroll.systemPayroll.save("EX1", MONTH, { adjustments: [bonus] }, HR);
  // 1 January (paid without a request) and the approved cultural holiday, 1000 each, plus the 500 bonus.
  assert.deepEqual([saved.netPay, saved.calculation.unpaidLeaveDays], ["2500.00", 1]);
  const stored = await data("payrollRecords", `EX1_${MONTH}`);
  assert.deepEqual([stored.source, stored.netPay, stored.adjustments[0].reason, stored.paymentStatus], ["system", "2500.00", bonus.reason, "Unpaid"]);
  assert.ok((await all("payrollAuditLog")).some((entry) => entry.action === "payroll.calculated"));

  // Attendance changes after saving: payment is refused until the month is saved again.
  await attend("2027-01-13", "Wed", "Absent", false);
  await assert.rejects(payroll.confirmPayment({ employeeId: "EX1", period: MONTH, user: HR }), { statusCode: 409 });
  assert.equal((await data("payrollRecords", `EX1_${MONTH}`)).paymentStatus, "Unpaid");
  const row = (await payroll.listPayroll(MONTH)).find((item) => item.id === "EX1");
  assert.match(row.paymentHold, /changed after this payroll was saved/);
  await payroll.systemPayroll.save("EX1", MONTH, { adjustments: [bonus] }, HR);
  assert.equal((await payroll.confirmPayment({ employeeId: "EX1", period: MONTH, user: HR })).paymentStatus, "Paid");
  const paidCopy = (await data("payrollRecords", `EX1_${MONTH}`)).paidSnapshot;
  assert.equal(paidCopy.period, MONTH);
  assert.ok(paidCopy.name && paidCopy.department && paidCopy.payslipNumber && paidCopy.paidAt);
  await assert.rejects(payroll.systemPayroll.save("EX1", MONTH, { adjustments: [bonus] }, HR), { statusCode: 409 });
});

test("[emulator] a month with no attendance pays only the named holiday and records no absence", async () => {
  const saved = await payroll.systemPayroll.save("EX1", MONTH, {}, HR);
  // 1 January is a paid holiday for an eligible employee, with or without attendance.
  assert.deepEqual([saved.netPay, saved.calculation.deductions.total], ["1000.00", "25000.00"]);
  assert.ok(saved.payslipNumber);
  assert.equal((await payroll.listPayroll(MONTH)).find((item) => item.id === "EX1").paymentHold, "");
  assert.equal((await payroll.confirmPayment({ employeeId: "EX1", period: MONTH, user: HR })).paymentStatus, "Paid");
  assert.deepEqual(await all("attendanceRecords"), []);
});

test("[emulator] a contract moves to Contract Renewals with its ID and history, and back", async () => {
  const contracts = createContractService({ database });
  const contract = { fullName: "Quin Clean", startDate: "2027-06-01", endDate: "", salaryAmount: "26,000.00", currency: "LKR" };
  const created = await contracts.create({ partyType: "employee", partyId: "EX1", contract }, HR, { passwordRecent: true });
  const moved = await contracts.setRenewal(created.id, { isRenewal: true, version: created.version, reason: WHY }, HR);
  assert.equal(await data("employmentContracts", created.id), undefined);
  assert.equal((await data("contractRenewals", created.id)).renewalHistory[0].reason, WHY);
  assert.equal((await data("employees", "EX1")).joiningDate, "2026-08-01", "the joining date is untouched");
  assert.deepEqual((await contracts.list()).map((item) => [item.id, item.isRenewal]), [[created.id, true]]);
  await contracts.setRenewal(created.id, { isRenewal: false, version: moved.version, reason: WHY }, HR);
  assert.equal(await data("contractRenewals", created.id), undefined);
  assert.equal((await data("employmentContracts", created.id)).renewalHistory.length, 2);
});
