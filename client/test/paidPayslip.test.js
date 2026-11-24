import test from "node:test";
import assert from "node:assert/strict";
import { buildPayslip } from "../src/payslips/payslipData.js";

const later = { id: "EX-1", name: "New Name", department: "Sales", designation: "Lead", countryCode: "LK" };
const record = { period: "2026-11", payBasis: "hours-v2", hoursAmount: 900, total: 900, payslipNumber: "999DE1234", paymentStatus: "Paid" };

test("a paid month reprints with the name and department it was paid under", () => {
  const slip = buildPayslip(later, { ...record, paidSnapshot: { name: "Old Name", department: "Design", designation: "Designer", employmentCountry: "Sri Lanka" } });
  assert.deepEqual([slip.name, slip.department, slip.designation, slip.payslipNumber, slip.total], ["Old Name", "Design", "Designer", "999DE1234", 900]);
});

test("a month paid before that was kept shows today's details", () => {
  assert.equal(buildPayslip(later, record).department, "Sales");
});
