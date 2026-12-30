// The Salary Document Priority Rule (D26, D23b): which salary document applies to an employee in a month.
//
// A PURE function over the salary document register. It reads only the register entries' own fields
// (type, reference, issue date, effective date, signed status, validity, identity confirmation,
// relationship and salary lines). It never looks at an upload date, a file name, `createdAt`/`updatedAt`
// or the document type's rank: no type outranks another.
//
//   1. Candidates: entries that are not superseded or withdrawn and have a salary line covering the month.
//   2. None -> outcome "none" (the existing SALARY_MISSING flow).
//   3. Every candidate states the same amount and currency -> "same_amount"; no ordering is needed.
//   4. The amounts differ: if every candidate has an established issue date, effective date, validity (valid),
//      signed or accepted status, confirmed identity and a stated relationship, and exactly one amount
//      belongs to the latest issue date -> "latest" (a tie on issue date is NOT broken by effective date or type).
//   5. Anything else -> "review": HR must decide (the structured resolution). Nothing is chosen silently.
export const DOCUMENTS_COLLECTION = "salaryDocuments";
export const DOCUMENT_TYPES = ["offerLetter", "employeeAgreement", "employmentAgreement", "employmentContract", "laterAmendment", "other"];
export const VALIDITIES = ["valid", "superseded", "withdrawn", "unclear"];
export const RELATIONSHIPS = ["supersedes", "amends", "standalone", "unclear"];
export const SIGNED_STATUSES = ["signed", "accepted", "unsigned", "unclear"];
export const ALL_INCLUSIVE_VALUES = ["yes", "no", "unknown"];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Amounts have at most two decimals, so cents are exact. */
export const toCents = (amount) => Math.round(Number(amount) * 100);
const keyOf = (statement) => `${toCents(statement.amount)}|${statement.currency}`;

/** The salary lines of a document that cover a month. */
export const coveringLines = (document, month) =>
  (Array.isArray(document?.salaryLines) ? document.salaryLines : []).filter((line) => line.fromMonth <= month && (!line.toMonth || line.toMonth >= month));

/** What a document states for a month: one amount and currency, none (not covering) or ambiguous (two different ones). */
export const statementFor = (document, month) => {
  const lines = coveringLines(document, month);
  if (!lines.length) return null;
  const distinct = new Set(lines.map((line) => `${toCents(line.amount)}|${line.currency}`));
  if (distinct.size > 1) return { ambiguous: true };
  const line = [...lines].sort((a, b) => b.fromMonth.localeCompare(a.fromMonth))[0];
  return { ambiguous: false, amount: Number(line.amount), currency: line.currency, allInclusive: line.allInclusive || "unknown", fromMonth: line.fromMonth, toMonth: line.toMonth || "" };
};

/** Why a document cannot be relied on to order the amounts. Empty when its metadata is established. */
export const problemsOf = (document) => {
  const problems = [];
  if (!ISO_DATE.test(String(document.issueDate || ""))) problems.push("issue_date_unclear");
  if (!ISO_DATE.test(String(document.effectiveDate || ""))) problems.push("effective_date_unclear");
  if (document.validity !== "valid") problems.push("validity_unclear");
  if (!["signed", "accepted"].includes(document.signedStatus)) problems.push("status_unclear");
  if (!document.identityConfirmed?.by) problems.push("identity_unconfirmed");
  if (!RELATIONSHIPS.includes(document.relationship?.kind) || document.relationship.kind === "unclear") problems.push("relationship_unclear");
  return problems;
};

export const PROBLEM_LABELS = Object.freeze({
  issue_date_unclear: "its issue date is missing or unclear",
  effective_date_unclear: "its effective date is missing or unclear",
  validity_unclear: "its validity is unclear",
  status_unclear: "it is not recorded as signed or accepted",
  identity_unconfirmed: "HR has not confirmed that it belongs to this employee",
  relationship_unclear: "its relationship to the other documents is unclear",
  lines_ambiguous: "it states two different amounts for the same month",
  issue_date_tie: "two documents with different amounts share the latest issue date",
});

const summaryOf = (document, statement) => ({
  documentId: document.id, type: document.type, description: document.description || "", reference: document.reference || "", version: document.version ?? null,
  issueDate: document.issueDate || "", effectiveDate: document.effectiveDate || "", signedStatus: document.signedStatus || "", signedOn: document.signedOn || "", validity: document.validity || "",
  amount: statement?.amount ?? null, currency: statement?.currency ?? null, allInclusive: statement?.allInclusive ?? "unknown",
});

/**
 * The applicable document for a month. Returns { outcome: none | same_amount | latest | review, month, candidates, ... }.
 * `document` is set for same_amount (a representative, for display only) and latest; `reasons` for review.
 */
export const applicableDocument = (documents, month) => {
  const candidates = (Array.isArray(documents) ? documents : [])
    .filter((document) => document && document.validity !== "superseded" && document.validity !== "withdrawn")
    .map((document) => ({ document, statement: statementFor(document, month) }))
    .filter((entry) => entry.statement);
  const summaries = candidates.map(({ document, statement }) => summaryOf(document, statement.ambiguous ? null : statement));
  if (!candidates.length) return { outcome: "none", month, candidates: [], reasons: [] };

  const ambiguous = candidates.filter((entry) => entry.statement.ambiguous);
  if (ambiguous.length) {
    return { outcome: "review", month, candidates: summaries, reasons: ambiguous.map(({ document }) => ({ code: "lines_ambiguous", documentId: document.id })) };
  }
  const byIssue = (a, b) => String(b.document.issueDate || "").localeCompare(String(a.document.issueDate || "")) || String(a.document.id).localeCompare(String(b.document.id));
  const groups = new Set(candidates.map((entry) => keyOf(entry.statement)));
  if (groups.size === 1) {
    const [representative] = [...candidates].sort(byIssue);
    const { statement, document } = representative;
    return { outcome: "same_amount", method: "sameAmount", month, amount: statement.amount, currency: statement.currency, allInclusive: statement.allInclusive, document: summaryOf(document, statement), candidates: summaries, reasons: [] };
  }
  const reasons = candidates.flatMap(({ document }) => problemsOf(document).map((code) => ({ code, documentId: document.id })));
  if (reasons.length) return { outcome: "review", month, candidates: summaries, reasons };
  const latestIssue = candidates.map((entry) => entry.document.issueDate).sort().at(-1);
  const top = candidates.filter((entry) => entry.document.issueDate === latestIssue);
  if (new Set(top.map((entry) => keyOf(entry.statement))).size > 1) {
    return { outcome: "review", month, candidates: summaries, reasons: top.map(({ document }) => ({ code: "issue_date_tie", documentId: document.id })) };
  }
  const [winner] = [...top].sort(byIssue);
  return { outcome: "latest", method: "latestIssued", month, amount: winner.statement.amount, currency: winner.statement.currency, allInclusive: winner.statement.allInclusive, document: summaryOf(winner.document, winner.statement), candidates: summaries, reasons: [] };
};

/**
 * The state a resolution is tied to for one month: every candidate document with the fields that matter. A change to any
 * of them (version, amount, dates, validity, status, identity, relationship) or a candidate added or removed changes the key.
 */
export const registerStateKey = (documents, month) => JSON.stringify(
  (Array.isArray(documents) ? documents : [])
    .filter((document) => document && document.validity !== "superseded" && document.validity !== "withdrawn")
    .map((document) => ({ document, statement: statementFor(document, month) }))
    .filter((entry) => entry.statement)
    .map(({ document, statement }) => [
      document.id, document.version ?? null, statement.ambiguous ? "ambiguous" : keyOf(statement), document.issueDate || "", document.effectiveDate || "",
      document.validity || "", document.signedStatus || "", document.identityConfirmed?.by ? "confirmed" : "", document.relationship?.kind || "", document.relationship?.documentId || "",
    ])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
);
