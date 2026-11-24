import test from "node:test";
import assert from "node:assert/strict";
import { calculateWorkbookPayrollPreview, buildPayslip, getEarnings, previewHoursPay } from "../src/payslips/payslipData.js";

const workbookEntry = (incentiveNetTreatment = "unconfirmed") => ({
  basicSalary: 2600,
  allowance: 300,
  incentive: 250,
  noPayLeaveDays: 2,
  missingLeadsHours: 9,
  workingDayDivisor: 26,
  hoursPerDay: 9,
  currency: "USD",
  incentiveNetTreatment,
});

test("workbook payslip preview shows pending net until HR configures incentive treatment", () => {
  const pending = calculateWorkbookPayrollPreview(workbookEntry());
  assert.equal(pending.grossSalary, 2900);
  assert.equal(pending.noPayLeaveDeduction, 200);
  assert.equal(pending.missingLeadsDeduction, 100);
  assert.equal(pending.netPay, null);
  assert.equal(calculateWorkbookPayrollPreview(workbookEntry("include")).netPay, 2850);
});

test("pay is payable hours at the full-day rate over 9, in whole cents", () => {
  assert.deepEqual(previewHoursPay({ payableSeconds: 216 * 3600, fullDayRate: 1000 }), { hourlyRate: 111.11, hoursAmount: 24000, total: 24000 });
  assert.equal(previewHoursPay({ payableSeconds: 3600, fullDayRate: 1000, bonus: 5 }).total, 116.11);
  // The rate already includes the increment: passing one adds nothing.
  assert.equal(previewHoursPay({ payableSeconds: 3600, fullDayRate: 1000, increment: 5 }).total, 111.11);
  assert.equal(previewHoursPay({ payableSeconds: 0, fullDayRate: 1000 }).total, 0);
});

test("the employee's payslip shows only the salary summary", () => {
  const record = { period: "2026-11", payBasis: "hours-v1", payableSeconds: 216 * 3600, shortfallSeconds: 9 * 3600, fullDayRate: 1000, hourlyRate: 111.11, hoursAmount: 24000, increment: 500, total: 24500, legacyCurrency: "LKR", paymentStatus: "Paid", payslipNumber: "999DI0001", workbookBreakdown: { netPay: 99, currency: "USD" } };
  const payslip = buildPayslip({ id: "EMP-1", name: "Example", countryCode: "IN", department: "Design" }, record);
  assert.deepEqual(payslip.earnings, [{ label: "Salary", amount: 24000 }, { label: "Increment", amount: 500 }]);
  assert.deepEqual([payslip.total, payslip.paymentCurrency, payslip.employmentCountry, payslip.paymentStatus], [24500, "LKR", "IN", "Paid"]);
  assert.equal(payslip.attendanceBreakdown, undefined);
  assert.equal(payslip.workbookBreakdown, undefined, "the workbook is a reference, never on the payslip");
});

test("on the current basis the increment is shown, not added, and a bonus is its own line", () => {
  const record = { period: "2026-12", payBasis: "hours-v2", hoursAmount: 24000, bonus: 500, increment: 10000, total: 24500, legacyCurrency: "LKR", payslipNumber: "999DI0001" };
  const payslip = buildPayslip({ id: "EMP-1", name: "Example" }, record);
  assert.deepEqual(payslip.earnings, [{ label: "Salary", amount: 24000 }, { label: "Bonus", amount: 500 }]);
  assert.deepEqual([payslip.incrementIncluded, payslip.total], [10000, 24500]);
});

test("a record saved before the hours policy keeps its own saved figures", () => {
  const record = { period: "2026-10", fullDays: 2, halfDays: 1, laggingHours: 0, fullDayRate: 100, halfDayRate: 50, laggingHourRate: 20, increment: 10, legacyCurrency: "LKR" };
  assert.equal(getEarnings(record).total, 260);
  const payslip = buildPayslip({ id: "EMP-1", name: "Example" }, record);
  assert.deepEqual([payslip.earnings, payslip.total], [[{ label: "Salary", amount: 250 }, { label: "Increment", amount: 10 }], 260]);
});

test("a calculated month's payslip shows the salary, each HR correction and the net pay", () => {
  const record = { source: "system", period: "2027-01", payslipNumber: "TEST-1", currency: "LKR", netPay: "24500.00", adjustments: [{ label: "Project bonus", type: "add", amount: "500.00" }], calculation: {} };
  const payslip = buildPayslip({ id: "e1", name: "Test One" }, record);
  assert.deepEqual(payslip.earnings, [{ label: "Salary", amount: 24000 }, { label: "Project bonus", amount: 500 }]);
  assert.equal(payslip.total, 24500);
});

test("a salary increase is listed for information and never added to the pay", () => {
  const calculation = { salaryIncrease: { previousSalary: "30000.00", increment: "10000.00", updatedSalary: "40000.00" } };
  const record = { source: "system", period: "2027-01", payslipNumber: "TEST-2", currency: "LKR", netPay: "36000.00", adjustments: [], calculation };
  const payslip = buildPayslip({ id: "e1", name: "Test One" }, record);
  assert.deepEqual(payslip.salaryInfo, [{ label: "Previous salary", amount: 30000 }, { label: "Increment amount", amount: 10000 }, { label: "Updated monthly salary", amount: 40000 }]);
  assert.deepEqual(payslip.earnings, [{ label: "Earned salary (actual payable hours)", amount: 36000 }]);
  assert.equal(payslip.total, 36000);
  assert.equal(payslip.earnings.reduce((sum, row) => sum + row.amount, 0), payslip.total);
  // No increase on record: the payslip is as before, and a hand-entered month never gets the section.
  assert.equal(buildPayslip({ id: "e1" }, { ...record, calculation: {} }).salaryInfo, undefined);
  assert.equal(buildPayslip({ id: "e1" }, { period: "2026-12", payBasis: "hours-v2", hoursAmount: 100, total: 100, increment: 10 }).salaryInfo, undefined);
});

test("a letter's employee details are offered only where stated, and a different value is marked", async () => {
  const { employeeFields, rateFill } = await import("../src/utils/offerLetter.js");
  const document = { fileName: "letter.pdf", facts: { employeeName: "Nila Fictional", startDate: "2026-11-05", jobTitle: "Developer", department: "", fullDayRate: { amount: "1600", currency: "LKR", fromMonth: "" }, increment: null } };
  const fields = employeeFields(document, { name: "Nila Fictional", designation: "Intern" });
  assert.deepEqual(fields.map((item) => [item.field, item.same, item.differs]), [["name", true, false], ["joiningDate", false, false], ["designation", false, true]]);
  assert.deepEqual(employeeFields(document, {}, [{ field: "startDate" }]).map((item) => item.field), ["name", "designation"]);
  assert.deepEqual([rateFill(document).form.effectiveFromMonth, rateFill(document).form.fullDayRate, rateFill(document).form.increment], ["2026-11", "1600", ""]);
});
