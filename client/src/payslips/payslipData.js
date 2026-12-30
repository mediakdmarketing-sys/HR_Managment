// Payslip figures. Pay is for verified payable hours at the hourly rate (full-day rate over the 9
// required hours), plus any bonus. The full-day rate already includes the increment, which is shown and
// not added. The payslip shows only the final summary; the full calculation is in HR's View Details.
// getEarnings reads records saved before this policy.
import { officialToday } from "../utils/officialTime.js";
import { REQUIRED_PRODUCTIVE_HOURS } from "../utils/workRules.js";

const number = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export const calculateWorkbookPayrollPreview = (entry) => {
  const basicSalary = number(entry.basicSalary);
  const allowance = number(entry.allowance);
  const incentive = number(entry.incentive);
  const noPayLeaveDays = number(entry.noPayLeaveDays);
  const missingLeadsHours = number(entry.missingLeadsHours);
  const workingDayDivisor = number(entry.workingDayDivisor);
  const hoursPerDay = number(entry.hoursPerDay);
  if (workingDayDivisor <= 0 || hoursPerDay <= 0) return null;
  const grossSalary = Math.round((basicSalary + allowance) * 100) / 100;
  const noPayLeaveDeduction = Math.round((basicSalary / workingDayDivisor * noPayLeaveDays) * 100) / 100;
  const missingLeadsDeduction = Math.round((basicSalary / workingDayDivisor / hoursPerDay * missingLeadsHours) * 100) / 100;
  const incentiveNetTreatment = String(entry.incentiveNetTreatment || "unconfirmed");
  const netPay = incentiveNetTreatment === "unconfirmed"
    ? null
    : Math.round(
        (grossSalary - noPayLeaveDeduction - missingLeadsDeduction +
          (incentiveNetTreatment === "include" ? incentive : 0)) * 100,
      ) / 100;
  return { grossSalary, noPayLeaveDeduction, missingLeadsDeduction, netPay };
};

/** The same figures the server computes on saving: whole cents and seconds, rounded half up. */
export const previewHoursPay = ({ payableSeconds, fullDayRate, bonus = 0 }) => {
  const rateCents = Math.round(number(fullDayRate) * 100);
  const daySeconds = REQUIRED_PRODUCTIVE_HOURS * 3600;
  const earnedCents = Math.round((rateCents * number(payableSeconds)) / daySeconds);
  return {
    hourlyRate: Math.round(rateCents / REQUIRED_PRODUCTIVE_HOURS) / 100,
    hoursAmount: earnedCents / 100,
    total: (earnedCents + Math.round(number(bonus) * 100)) / 100,
  };
};

export const formatMoney = (amount, currency = "LKR") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2 }).format(amount || 0);

// The payroll month New York is in now (the official calendar), whatever zone the browser is set to.
export const currentPeriod = () => officialToday().slice(0, 7);

// "2026-10" -> "October 2026"
export const formatPeriod = (period) => {
  const [year, month] = period.split("-").map(Number);
  return new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(new Date(year, month - 1, 1));
};

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

export const getEarnings = (entry, currency = entry.currency || "LKR") => {
  const fullDays = number(entry.fullDays);
  const halfDays = number(entry.halfDays);
  const laggingHours = number(entry.laggingHours);
  const fullDayRate = number(entry.fullDayRate);
  const halfDayRate = number(entry.halfDayRate);
  const laggingHourRate = number(entry.laggingHourRate);
  const earnings = [
    { label: "Full days", rate: `${formatMoney(fullDayRate, currency)} / day`, count: plural(fullDays, "day"), amount: fullDays * fullDayRate },
    { label: "Half days", rate: `${formatMoney(halfDayRate, currency)} / half day`, count: plural(halfDays, "day"), amount: halfDays * halfDayRate },
    { label: "Lagging hours", rate: `${formatMoney(laggingHourRate, currency)} / hour`, count: plural(laggingHours, "hr"), amount: laggingHours * laggingHourRate },
    { label: "Increment", count: "—", amount: number(entry.increment) },
  ];
  return { earnings, total: earnings.reduce((sum, row) => sum + row.amount, 0) };
};

// The employee's copy: the salary, anything added to it, and the total. No hours, rates or deductions.
// A paid month shows the person as recorded when paid. Months paid before that was kept show today's details.
const summaryPayslip = (employee, record, { earnings, total, totalLabel, currency }) => ({
  id: employee.id,
  name: record.paidSnapshot?.name || employee.name,
  email: employee.email,
  phone: employee.phone || "",
  designation: record.paidSnapshot?.designation || employee.designation || employee.role || "Employee",
  department: record.paidSnapshot?.department || employee.department || "Unassigned",
  employmentCountry: record.paidSnapshot?.employmentCountry || employee.countryOfEmployment || employee.countryCode || "",
  payPeriod: formatPeriod(record.period),
  payslipNumber: record.payslipNumber,
  paymentCurrency: currency,
  legacyCurrency: currency,
  paymentStatus: record.paymentStatus || "Unpaid",
  earnings,
  total,
  totalLabel,
});

// Everything the payslip sheet and PDF show, from an employee row and its saved record.
export const buildPayslip = (employee, record) => {
  const increment = number(record.increment);
  const withIncrement = (salary) => [{ label: "Salary", amount: salary }, ...(increment ? [{ label: "Increment", amount: increment }] : [])];
  if (record.source === "system") {
    const corrections = (record.adjustments || []).map((item) => ({ label: item.type === "bonus" ? `Bonus: ${item.label}` : item.label, amount: Number(item.amount) * (item.type === "deduct" ? -1 : 1) }));
    const salary = Math.round((Number(record.netPay) - corrections.reduce((sum, row) => sum + row.amount, 0)) * 100) / 100;
    // `salary` is what the payable hours earned. The increase is listed for information and is not an earning.
    const increase = record.calculation?.salaryIncrease;
    const payslip = summaryPayslip(employee, record, { earnings: [{ label: increase ? "Earned salary (actual payable hours)" : "Salary", amount: salary }, ...corrections], total: Number(record.netPay), totalLabel: "Net pay", currency: record.currency });
    if (!increase) return payslip;
    return { ...payslip, salaryInfo: [
      { label: "Previous salary", amount: Number(increase.previousSalary) },
      { label: "Increment amount", amount: Number(increase.increment) },
      { label: "Updated monthly salary", amount: Number(increase.updatedSalary) },
    ] };
  }
  if (record.payBasis === "hours-v2") {
    const bonus = number(record.bonus);
    const earnings = [{ label: "Salary", amount: record.hoursAmount }, ...(bonus ? [{ label: "Bonus", amount: bonus }] : [])];
    return { ...summaryPayslip(employee, record, { earnings, total: record.total, totalLabel: "Net pay", currency: record.legacyCurrency || "LKR" }), incrementIncluded: increment };
  }
  if (record.payBasis) {
    return summaryPayslip(employee, record, { earnings: withIncrement(record.hoursAmount), total: record.total, totalLabel: "Net pay", currency: record.legacyCurrency || "LKR" });
  }
  // Saved before the hours policy: its own saved figures, never recalculated.
  const workbookNet = record.workbookBreakdown?.netPay ?? null;
  if (workbookNet !== null) {
    return summaryPayslip(employee, record, { earnings: [{ label: "Salary", amount: workbookNet }], total: workbookNet, totalLabel: "Net pay", currency: record.workbookBreakdown.currency || "LKR" });
  }
  const { total } = getEarnings(record, record.legacyCurrency || "LKR");
  return summaryPayslip(employee, record, { earnings: withIncrement(total - increment), total, totalLabel: "Net pay", currency: record.legacyCurrency || "LKR" });
};

// How the sheet and PDF lay the figures out: what adds to the pay and what was taken off, each with its
// total. Presentation only: the rows and the net pay are the ones built above.
export const payslipColumns = (payslip) => {
  const earnings = payslip.earnings.filter((row) => !(row.amount < 0));
  const deductions = payslip.earnings.filter((row) => row.amount < 0).map((row) => ({ label: row.label, amount: -row.amount }));
  const sum = (rows) => Math.round(rows.reduce((total, row) => total + number(row.amount), 0) * 100) / 100;
  return { earnings, deductions, totalEarnings: sum(earnings), totalDeductions: sum(deductions) };
};

export const employeeFields = (payslip) => [
  ["Employee name", payslip.name],
  ["Employee ID", payslip.id],
  ["Designation", payslip.designation],
  ["Department", payslip.department],
  ["Employment country", payslip.employmentCountry],
  ["Company email", payslip.email],
  ["Phone no", payslip.phone],
  ["Payment currency", payslip.paymentCurrency],
  ["Payment status", payslip.paymentStatus],
  ...(payslip.incrementIncluded > 0 ? [["Increment (included in salary)", formatMoney(payslip.incrementIncluded, payslip.legacyCurrency)]] : []),
];
