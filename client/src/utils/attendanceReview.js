// What HR checks before saving a month's payroll, read from the attendance days the server sent. Pure: it counts
// and labels days, and changes neither attendance nor pay.

/** Days of a hand-entered month (the attendance sheet). Sundays are not working days and are left out. */
export const sheetReviewDays = (sheet) => (sheet?.days || []).flatMap((day) => {
  const type = {
    full: "full", short: "short", absent: "absent", leave: "unpaidLeave", paid_leave: "paidLeave", conflict: "conflict",
    leave_day: String(day.note || "").startsWith("Approved leave") ? "unpaidLeave" : "missing",
    unverified: day.clockIn && !day.clockOut ? "noClockOut" : "unverified",
  }[day.kind];
  return type ? [{ date: day.date, type, clockIn: day.clockIn, clockOut: day.clockOut, shortSeconds: type === "short" ? 9 * 3600 - day.payableSeconds : 0 }] : [];
});

/** Days of a calculated month. A future date with no record yet is not counted. */
export const calculationReviewDays = (calculation) => (calculation?.days || []).flatMap((day) => {
  const type = {
    full_day: "full", short: "short", absent: "absent", unpaid_leave: "unpaidLeave", paid_leave: "paidLeave",
    leave_day: "missing", conflict: "conflict", absent_conflict: "conflict",
    none: day.clockIn && !day.clockOut ? "noClockOut" : day.reason === "no_record" ? "" : "unverified",
  }[day.effect];
  return type ? [{ date: day.date, type, clockIn: day.clockIn, clockOut: day.clockOut, shortSeconds: day.shortSeconds || 0 }] : [];
});

export const countReviewDays = (days) => {
  const counts = { full: 0, short: 0, absent: 0, unpaidLeave: 0, paidLeave: 0, missing: 0, noClockOut: 0, unverified: 0, conflict: 0 };
  for (const day of days) counts[day.type] += 1;
  return counts;
};

// Days HR should look at before the month is confirmed.
export const needsAttention = (counts) => counts.short + counts.missing + counts.noClockOut + counts.unverified + counts.conflict > 0;

export const REVIEW_STATUS = {
  auto: { label: "Automatically Calculated", tone: "teal" },
  review: { label: "Needs HR Review", tone: "amber" },
  verified: { label: "HR Verified", tone: "green" },
  prepared: { label: "Payroll Prepared", tone: "green" },
};

export const salaryTermsPath = (employeeId) => `/salary?employee=${encodeURIComponent(employeeId)}`;
