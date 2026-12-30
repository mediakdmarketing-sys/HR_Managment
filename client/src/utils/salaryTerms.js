// Presentation helpers for salary terms (the rules themselves live on the server).
import { instantClock, instantDate } from "./officialTime.js";

export const MIN_NOTE_LENGTH = 10;

// The document types of the plan (D23b). "hrDecision" is the Phase 2 value: it is shown for terms that already
// have it but is not offered for a new one.
export const SOURCE_TYPES = [
  ["offerLetter", "Offer letter"],
  ["employeeAgreement", "Employee agreement"],
  ["employmentAgreement", "Employment agreement"],
  ["employmentContract", "Employment contract"],
  ["laterAmendment", "Later signed amendment"],
  ["other", "Other document"],
];
export const sourceTypeLabel = (type) => SOURCE_TYPES.find(([value]) => value === type)?.[1] || (type === "hrDecision" ? "HR decision (earlier entry)" : "Document");
export const SIGNED_STATUSES = [
  ["signed", "Signed"],
  ["accepted", "Accepted"],
  ["unsigned", "Unsigned"],
  ["unclear", "Unclear"],
];
export const signedStatusLabel = (status) => SIGNED_STATUSES.find(([value]) => value === status)?.[1] || "Not recorded";

/** The first day a term takes effect: the date its document states, or the 1st of its month. */
export const effectiveDateOf = (term) => term?.source?.effectiveDate || (term?.effectiveFromMonth ? `${term.effectiveFromMonth}-01` : "");
/** Does the salary start partway through its month? Payroll will not calculate that month (no part-month rule). */
export const startsMidMonth = (term) => Boolean(term?.effectiveFromMonth) && effectiveDateOf(term) !== `${term.effectiveFromMonth}-01`;

export const STATUS_LABELS = { candidate: "Candidate: not confirmed", confirmed: "Confirmed", withdrawn: "Withdrawn" };

export const CONTRACT_OUTCOMES = {
  match: { label: "Matches the saved contract", tone: "bg-emerald-100 text-emerald-700" },
  discrepancy: { label: "Differs from the saved contract", tone: "bg-red-100 text-red-700" },
  unreadable: { label: "Contract salary unreadable", tone: "bg-amber-100 text-amber-800" },
  no_contract: { label: "No saved contract for this month", tone: "bg-slate-100 text-slate-600" },
};

export const formatMoney = (amount, currency) =>
  typeof amount === "number" ? `${currency || ""} ${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim() : "—";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2026-12" -> "December 2026" (no time zone involved: it is only a label). */
export const monthLabel = (month) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(month || "") ? `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}` : "—");

export const needsContractAcknowledgement = (check) => check?.outcome === "discrepancy" || check?.outcome === "unreadable";

/** Can this confirmation be sent? Mirrors the server's rules so HR sees why a button is disabled. */
export const confirmationProblem = ({ finalized, acknowledge, note }, check) => {
  if (!finalized) return "Tick that this salary is final.";
  if (needsContractAcknowledgement(check)) {
    if (!acknowledge) return "Tick that you have reviewed the difference from the saved contract.";
    if (String(note || "").trim().length < MIN_NOTE_LENGTH) return `Write a note of at least ${MIN_NOTE_LENGTH} characters saying which figure is correct and why.`;
  }
  return "";
};

export const ACTION_LABELS = {
  "salary.candidate.created": "Salary entered as a candidate",
  "salary.candidate.edited": "Candidate salary edited",
  "salary.confirmed": "Salary confirmed",
  "salary.reconfirmed": "Salary confirmed again after a contract change",
  "salary.withdrawn": "Salary withdrawn",
  "salaryDocument.created": "Salary document registered",
  "salaryDocument.edited": "Salary document edited",
  "salaryDocument.superseded": "Salary document superseded",
  "salaryDocument.withdrawn": "Salary document withdrawn",
  "salary.discrepancy.resolved": "Salary document conflict resolved",
};

/** "2026-12-17 3:05 PM New York time" for a saved instant; "—" when there is none. */
export const whenLabel = (instant) => {
  const time = Date.parse(instant || "");
  return Number.isFinite(time) ? `${instantDate(time)} ${instantClock(time)} New York time` : "—";
};

/** Is this confirmed salary disputed because a saved contract changed after HR confirmed it? */
export const isDisputed = (term) => term?.status === "confirmed" && term?.standing?.state === "disputed";

export const disputedTerms = (terms) => (Array.isArray(terms) ? terms.filter(isDisputed) : []);

/** One line saying what changed in a contract. */
export const describeContractChange = (change) => {
  const show = (side) => (side ? `${side.amountText || "no salary written"} ${side.currency || ""}`.trim() : "");
  if (change.kind === "added") return `A contract was added stating ${show(change.after)}.`;
  if (change.kind === "removed") return `A contract that stated ${show(change.before)} was removed.`;
  return `A contract changed from ${show(change.before)} to ${show(change.after)}.`;
};

/** Can this re-confirmation be sent? Mirrors the server's rules so HR sees why a button is disabled. */
export const reconfirmationProblem = ({ acknowledge, note }) => {
  if (!acknowledge) return "Tick that you have reviewed the changed contract.";
  if (String(note || "").trim().length < MIN_NOTE_LENGTH) return `Write a note of at least ${MIN_NOTE_LENGTH} characters saying why this salary is still correct.`;
  return "";
};
