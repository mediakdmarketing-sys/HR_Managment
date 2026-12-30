// The statement an employee checks before payroll is paid. PURE: no database, no clock.
//
// Nothing here calculates pay. The money is copied from the saved payroll record (the figures that will
// be paid), and the dates from the attendance sheet payroll reads. A short day stays a short day: only a
// Status HR saved as Half day is called one.
import { canonicalStatus } from "./attendanceCalculation.js";
import { weekdayOf } from "./officialTime.js";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const KINDS = {
  full: "Full day",
  short: "Short day",
  absent: "Absent (not paid)",
  leave: "Leave (not paid)",
  leave_day: "Missing attendance (unpaid Leave Day)",
  paid_leave: "Paid leave or holiday",
  sunday: "Sunday (not paid)",
  conflict: "Waiting for HR review",
  unverified: "Incomplete or unverified",
};
const round = (value) => Math.round(value * 100) / 100;
const money = (value) => (Number.isFinite(Number(value)) ? round(Number(value)) : 0);

const dayRow = (day) => {
  const half = canonicalStatus(day.status) === "Half day";
  return {
    date: day.date,
    day: WEEKDAYS[weekdayOf(day.date)],
    status: day.status || "",
    clockIn: day.clockIn,
    clockOut: day.clockOut,
    breakHours: day.breakHours,
    productiveHours: day.productiveHours,
    result: `${KINDS[day.kind] || day.kind}${half ? " · HR marked Half day" : ""}`,
    note: day.note || "",
  };
};

const attendanceSummary = (sheet) => {
  const { counts, days } = sheet;
  const unpaidLeave = days.filter((day) => day.kind === "leave" || (day.kind === "leave_day" && /^Approved leave/.test(day.note))).length;
  const sum = (field) => round(days.reduce((total, day) => total + (day.kind === "sunday" ? 0 : day[field] || 0), 0));
  return {
    scheduledWorkingDays: counts.workingDays,
    recordedDays: counts.recordedDays,
    fullDays: counts.fullDays,
    halfDays: days.filter((day) => canonicalStatus(day.status) === "Half day").length,
    shortDays: counts.shortDays,
    absentDays: counts.absentDays,
    paidLeaveDays: counts.paidLeaveDays,
    unpaidLeaveDays: unpaidLeave,
    missingDays: days.filter((day) => day.kind === "leave_day" && !/^Approved leave/.test(day.note)).length,
    daysNeedingReview: days.filter((day) => ["conflict", "unverified"].includes(day.kind)).length,
    productiveHours: sum("productiveHours"),
    breakHours: sum("breakHours"),
    shortfallHours: round(days.filter((day) => day.kind === "short").reduce((total, day) => total + Math.max(0, 9 - (day.productiveHours || 0)), 0)),
  };
};

// Months the system calculates: its own saved calculation and HR's corrections.
const systemSalary = (record) => {
  const calculation = record.calculation || {};
  const deductions = calculation.deductions || {};
  const corrections = record.adjustments || [];
  const earnings = [
    { label: "Monthly salary", amount: money(calculation.salary) },
    ...(calculation.additions || []).map((item) => ({ label: item.label, amount: money(item.amount) })),
    ...corrections.filter((item) => item.type !== "deduct").map((item) => ({ label: item.type === "bonus" ? `Bonus: ${item.label}` : item.label, amount: money(item.amount) })),
  ];
  const taken = [
    { label: "Absence", amount: money(deductions.absence) },
    { label: "Unpaid leave and missing days", amount: money(deductions.unpaidLeave) },
    { label: "Short hours", amount: money(deductions.shortTime) },
    { label: "Unverified days", amount: money(deductions.unverified) },
    ...corrections.filter((item) => item.type === "deduct").map((item) => ({ label: item.label, amount: money(item.amount) })),
  ].filter((item) => item.amount > 0);
  return {
    basis: "Monthly salary",
    monthlySalary: money(calculation.salary),
    fullDayRate: null,
    hourlyRate: money(calculation.hourlyRate),
    payableHours: calculation.payableSeconds === undefined ? null : round(calculation.payableSeconds / 3600),
    earnings,
    deductions: taken,
    netPay: money(record.netPay),
  };
};

// Hand-entered months pay the saved payable hours at the Full Day Rate; nothing is deducted afterwards.
const hoursSalary = (record) => ({
  basis: "Full Day Rate (paid for payable hours)",
  monthlySalary: null,
  fullDayRate: money(record.fullDayRate),
  hourlyRate: money(record.hourlyRate),
  payableHours: money(record.payableHours),
  earnings: [
    { label: "Pay for payable hours", amount: money(record.hoursAmount) },
    ...(record.bonus ? [{ label: "Bonus", amount: money(record.bonus) }] : []),
  ],
  deductions: [],
  netPay: money(record.total),
});

/** Why no statement can be made from this record; "" when one can. */
export const statementProblem = (record) => {
  if (!record) return "Save this employee's payroll for the month first. The statement shows the saved figures.";
  if (record.paymentStatus === "Paid") return "This month is already paid, so there is nothing to confirm.";
  if (record.source !== "system" && record.payBasis !== "hours-v2") return "Edit and save this payroll again first. It was saved before the current pay rules.";
  return "";
};

export const buildStatement = ({ employee, period, record, sheet }) => {
  const salary = record.source === "system" ? systemSalary(record) : hoursSalary(record);
  const total = (list) => round(list.reduce((sum, item) => sum + item.amount, 0));
  return {
    period,
    currency: record.currency || record.legacyCurrency || "LKR",
    employee: {
      id: employee.id,
      name: employee.name || "",
      designation: employee.designation || employee.role || "Employee",
      department: employee.department || "Unassigned",
      employmentCountry: employee.countryOfEmployment || employee.countryCode || "",
    },
    attendance: attendanceSummary(sheet),
    days: sheet.days.map(dayRow),
    salary: {
      ...salary,
      fullDaysPaid: sheet.counts.fullDays,
      totalEarnings: total(salary.earnings),
      totalDeductions: total(salary.deductions),
    },
  };
};
