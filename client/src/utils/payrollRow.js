// What one employee's payroll row says on the Payroll page. Pure: it reads the server's answer
// and decides the status, hours and amount shown; the server still enforces every rule.

export const ROW_STATUS = {
  paid: { label: "Paid", tone: "green" },
  hold: { label: "On hold", tone: "red" },
  ready: { label: "Ready to pay", tone: "teal" },
  rate: { label: "Rate needed", tone: "amber" },
  draft: { label: "Draft, not saved", tone: "amber" },
  empty: { label: "Not prepared", tone: "slate" },
};

export const rowState = (employee) => {
  const { record } = employee;
  const paid = record?.paymentStatus === "Paid";
  const conflicts = employee.attendanceConflictDates || [];
  const hold = paid ? ""
    : conflicts.length ? `Attendance conflict on ${conflicts.join(", ")}. Resolve it in Attendance.`
      : employee.paymentHold || (record?.recalculationRequired ? "Attendance was reviewed: open and save this payroll again." : "");
  // A system month is calculated, not typed.
  const calculated = record?.source === "system";
  // Before HR saves anything, the row shows what the attendance records give.
  const draft = !record ? employee.draftPay || null : null;
  const oldBasis = Boolean(record) && !calculated && !record.payBasis;
  // A system record carries its calculation; a hand-entered one its own figures.
  const paidSeconds = oldBasis ? undefined : calculated ? record.calculation.payableSeconds : record ? record.payableSeconds : draft?.payableSeconds;
  const shortSeconds = paidSeconds === undefined ? undefined
    : calculated ? (record.calculation.requiredSeconds ?? 0) - (record.calculation.payableSeconds ?? 0)
      : record ? record.shortfallSeconds : draft.shortfallSeconds;
  const key = paid ? "paid" : hold ? "hold" : record ? "ready" : draft ? (draft.total === null ? "rate" : "draft") : "empty";
  return { key, paid, hold, calculated, draft, oldBasis, paidSeconds, shortSeconds, needsAttention: key === "hold" || key === "rate" };
};

// One description of why a saved, unpaid month must be reviewed; null when nothing changed.
export const reviewNeeded = (employee) => {
  const { record } = employee;
  if (!record || record.paymentStatus === "Paid") return null;
  if (employee.review) return employee.review;
  if (!employee.attendanceChanged && !record.recalculationRequired) return null;
  return {
    reason: record.recalculationRequired?.reason || "Attendance changed",
    changedAt: record.recalculationRequired?.at || "",
    savedAmount: record.total ?? null,
    latestAmount: employee.latestPay?.total ?? null,
  };
};

// The status chips. "Unpaid" is everyone not yet paid, whether or not their payroll is saved.
export const PAYMENT_FILTERS = [
  { id: "All payment statuses", label: "All", matches: () => true },
  { id: "Needs attention", label: "Needs attention", matches: (employee) => rowState(employee).needsAttention },
  { id: "Review required", label: "Review required", matches: (employee) => Boolean(reviewNeeded(employee)), onlyWhenPresent: true },
  { id: "Not prepared", label: "Not saved", matches: (employee) => !employee.record },
  { id: "Unpaid", label: "Unpaid", matches: (employee) => !rowState(employee).paid },
  { id: "Paid", label: "Paid", matches: (employee) => rowState(employee).paid },
];
