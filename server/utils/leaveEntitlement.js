// Which leave is paid. PURE: no database, no clock.
//
// Company policy (the Leave Policy of the signed Offer Letter, confirmed 2026-12-24 as applying to every
// employee): after 3 completed months from joining, five paid holidays a year - 1 January, 4 July,
// 25 December, and two cultural holidays with approval given beforehand. All other leave is UNPAID,
// approved or not. The company's default leave balances grant nothing, and approval alone never makes
// leave paid. Individually recorded "leave terms" are kept as records but do not change pay.
import { officialToday } from "./officialTime.js";
import { datesInMonth } from "./payrollPeriod.js";
import { datesBetween, workingDatesBetween } from "./leaveDays.js";
import { CULTURAL_LEAVE_TYPE, normalizeLeavePolicyName } from "./leavePolicy.js";

const REAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** The New York date a request was approved on; "" when no approval time is recorded. */
const approvalDate = (reviewedAt) => (Number.isNaN(Date.parse(reviewedAt || "")) ? "" : officialToday(new Date(reviewedAt)));

export { CULTURAL_LEAVE_TYPE };
export const COMPANY_LEAVE_TERMS = [{
  id: "company-policy",
  status: "active",
  effectiveFrom: "0000-01-01",
  createdAt: "",
  eligibleAfterMonths: 3,
  fixedHolidays: [
    { monthDay: "01-01", name: "New Year's Day" },
    { monthDay: "07-04", name: "Independence Day" },
    { monthDay: "12-25", name: "Christmas Day" },
  ],
  paidLeave: [{ leaveType: CULTURAL_LEAVE_TYPE, daysPerYear: 2, priorApproval: true }],
  document: { type: "offerLetter", reference: "Company leave policy" },
}];

/** The date `months` completed months after `date`; a missing day (31 -> February) rolls to the next month's first. */
export const addMonths = (date, months) => {
  if (!REAL_DATE.test(String(date || "")) || datesBetween(date, date).length !== 1) return "";
  const [year, month, day] = date.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const length = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  if (day > length) return new Date(Date.UTC(year, month + months, 1)).toISOString().slice(0, 10);
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), day)).toISOString().slice(0, 10);
};

/** The terms in force on a date: the latest effective, not withdrawn, record. */
export const termsOn = (terms, date) => (terms || [])
  .filter((term) => term.status === "active" && term.effectiveFrom <= date)
  .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || String(a.createdAt).localeCompare(String(b.createdAt)))
  .at(-1) || null;

const eligibility = (term, joiningDate) => {
  if (!term.eligibleAfterMonths) return { from: term.effectiveFrom };
  const from = addMonths(joiningDate, term.eligibleAfterMonths);
  return from ? { from } : { from: "", reason: "No joining date is recorded, so eligibility cannot be checked." };
};

/** The paid holidays of one month the employee is eligible for: the fixed ones and those HR added. */
export const holidaysIn = (month, joiningDate, terms = COMPANY_LEAVE_TERMS, companyDays = {}) => {
  const found = [];
  for (const date of datesInMonth(month)) {
    const term = termsOn(terms, date);
    const holiday = companyDays[date] ? { name: companyDays[date] } : term?.fixedHolidays?.find((item) => item.monthDay === date.slice(5));
    if (!term || !holiday) continue;
    const { from } = eligibility(term, joiningDate);
    if (from && date >= from) found.push({ date, name: holiday.name });
  }
  return found;
};

// A part day is only understood for a request of one date; otherwise every working date of the range is leave.
const fractionOf = (request, dates) => {
  const days = Number(request.days);
  return dates.length === 1 && days > 0 && days < 1 ? days : 1;
};

/**
 * Every working date of every approved request, classified. Paid days of a type are used up in date order
 * within each calendar year, so the order HR approved the requests in never matters.
 * Returns [{ requestId, type, date, fraction, paid, reason, termsId }].
 */
export const classifyLeave = ({ requests = [], terms = COMPANY_LEAVE_TERMS, joiningDate = "", companyDays = {} }) => {
  const rows = requests
    .filter((request) => request.status === "Approved")
    .flatMap((request) => {
      const dates = workingDatesBetween(request.startDate, request.endDate);
      const fraction = fractionOf(request, dates);
      const approvedOn = approvalDate(request.reviewedAt);
      return dates.map((date) => ({ requestId: request.id, type: String(request.type || ""), date, fraction, approvedOn }));
    })
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.requestId).localeCompare(String(b.requestId)));

  const used = new Map();
  return rows.map(({ approvedOn, ...row }) => {
    const term = termsOn(terms, row.date);
    const unpaid = (reason) => ({ ...row, paid: false, reason, termsId: term?.id || "" });
    if (!term) return unpaid("No paid leave applies on this date.");
    const { from, reason } = eligibility(term, joiningDate);
    if (!from) return unpaid(reason);
    if (row.date < from) return unpaid(`Paid leave starts on ${from}.`);
    // A holiday HR added counts like the fixed ones, and uses up nothing.
    const holiday = companyDays[row.date] ? { name: companyDays[row.date] } : (term.fixedHolidays || []).find((item) => item.monthDay === row.date.slice(5));
    if (holiday) return { ...row, paid: true, reason: `Paid holiday: ${holiday.name}.`, termsId: term.id };
    const grant = (term.paidLeave || []).find((item) => normalizeLeavePolicyName(item.leaveType) === normalizeLeavePolicyName(row.type));
    if (!grant) return unpaid(`${row.type || "This"} leave is not paid under the company leave policy.`);
    if (grant.priorApproval && !(approvedOn && approvedOn < row.date)) return unpaid(`A paid ${grant.leaveType.toLowerCase()} needs approval before the day.`);
    const key = `${row.date.slice(0, 4)}|${normalizeLeavePolicyName(grant.leaveType)}`;
    const taken = used.get(key) || 0;
    if (taken + row.fraction > grant.daysPerYear + 1e-9) return unpaid(`The ${grant.daysPerYear} paid ${grant.leaveType} day(s) for ${row.date.slice(0, 4)} are used.`);
    used.set(key, taken + row.fraction);
    return { ...row, paid: true, reason: `${grant.leaveType}: paid under the company leave policy.`, termsId: term.id };
  });
};

/**
 * One row per date, for payroll. Two half days of one date make a full day of leave. `payFraction` is the part payroll
 * applies `paid` to: when only one half is paid it is that half, and attendance decides the rest of the day.
 */
export const leaveByDate = (rows) => {
  const dates = new Map();
  for (const row of rows) dates.set(row.date, [...(dates.get(row.date) || []), row]);
  return [...dates.values()].map((own) => {
    if (own.length === 1) return { ...own[0], payFraction: own[0].fraction };
    const sum = (list) => Math.min(1, list.reduce((total, row) => total + row.fraction, 0));
    const paidRows = own.filter((row) => row.paid);
    return {
      ...own[0],
      requestId: own.map((row) => row.requestId).join("+"),
      type: [...new Set(own.map((row) => row.type))].join(" + "),
      fraction: sum(own),
      paid: paidRows.length > 0,
      payFraction: sum(paidRows.length ? paidRows : own),
      reason: [...new Set((paidRows.length ? paidRows : own).map((row) => row.reason))].join(" "),
    };
  });
};

/** The allocation shown when HR reviews one request (it is classified as if approved). */
export const allocationFor = ({ request, requests, terms = COMPANY_LEAVE_TERMS, joiningDate, companyDays = {}, now = new Date().toISOString() }) => {
  const others = requests.filter((item) => item.id !== request.id);
  // A request still pending is shown as it would be if it were approved now.
  const rows = classifyLeave({ requests: [...others, { ...request, status: "Approved", reviewedAt: request.reviewedAt || now }], terms, joiningDate, companyDays });
  const own = rows.filter((row) => row.requestId === request.id);
  const sum = (list) => Math.round(list.reduce((total, row) => total + row.fraction, 0) * 100) / 100;
  const year = String(request.startDate || "").slice(0, 4);
  const term = termsOn(terms, request.startDate);
  return {
    requestId: request.id,
    leaveType: request.type,
    leaveYear: Number(year) || 0,
    requestedDays: Number(request.days),
    paidDays: sum(own.filter((row) => row.paid)),
    unpaidDays: sum(own.filter((row) => !row.paid)),
    dates: own.map(({ date, fraction, paid, reason }) => ({ date, fraction, paid, reason })),
    terms: term ? { id: term.id, effectiveFrom: term.effectiveFrom, document: term.document, eligibleAfterMonths: term.eligibleAfterMonths } : null,
    entitlements: (term?.paidLeave || []).map((grant) => ({
      leaveType: grant.leaveType,
      daysPerYear: grant.daysPerYear,
      used: sum(rows.filter((row) => row.paid && row.date.startsWith(year) && row.requestId !== request.id && normalizeLeavePolicyName(row.type) === normalizeLeavePolicyName(grant.leaveType))),
    })),
  };
};
