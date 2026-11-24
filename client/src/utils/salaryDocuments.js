// Presentation helpers for the salary document register and the discrepancy resolution (3A.3.2). The rules live on the
// server; these only label things and mirror the required fields so HR sees why a button is disabled.
export const DOCUMENT_TYPES = [
  ["offerLetter", "Offer Letter"],
  ["employeeAgreement", "Employee Agreement"],
  ["employmentAgreement", "Employment Agreement"],
  ["employmentContract", "Employment Contract"],
  ["laterAmendment", "Later signed amendment"],
  ["other", "Other document"],
];
export const documentTypeLabel = (type) => DOCUMENT_TYPES.find(([value]) => value === type)?.[1] || "Document";
export const RELATIONSHIPS = [["standalone", "Stands alone"], ["supersedes", "Supersedes another document"], ["amends", "Amends another document"], ["unclear", "Unclear"]];
export const VALIDITY_LABELS = { valid: "Valid", unclear: "Validity unclear", superseded: "Superseded", withdrawn: "Withdrawn" };
export const ALL_INCLUSIVE_LABELS = { yes: "Includes all allowances", no: "Allowances separate", unknown: "Not stated" };
export const SIGNED_LABELS = { signed: "Signed", accepted: "Accepted", unsigned: "Unsigned", unclear: "Unclear" };

export const PROBLEM_LABELS = {
  issue_date_unclear: "its issue date is missing or unclear",
  effective_date_unclear: "its effective date is missing or unclear",
  validity_unclear: "its validity is unclear",
  status_unclear: "it is not recorded as signed or accepted",
  identity_unconfirmed: "HR has not confirmed that it belongs to this employee",
  relationship_unclear: "its relationship to the other documents is unclear",
  lines_ambiguous: "it states two different amounts for the same month",
  issue_date_tie: "two documents with different amounts share the latest issue date",
};
export const CONFLICT_LABELS = {
  contract_discrepancy: "A saved employment contract states a different salary.",
  contract_unreadable: "A saved employment contract's salary cannot be read as an amount.",
  register_review: "The salary documents cannot be put in order by their dates.",
};
export const RESOLUTION_STATE_LABELS = { none: "Not resolved", stale: "Resolved earlier, but the documents changed since", current: "Resolved by HR", not_needed: "No discrepancy" };

export const EMPTY_LINE = { fromMonth: "", toMonth: "", amount: "", currency: "LKR", allInclusive: "unknown" };
export const EMPTY_DOCUMENT_FORM = {
  type: "offerLetter", description: "", reference: "", issueDate: "", effectiveDate: "", endDate: "", signedStatus: "signed", signedOn: "", validity: "valid",
  identityConfirmed: false, relationshipKind: "standalone", relationshipDocumentId: "", contractId: "", lines: [{ ...EMPTY_LINE }],
};
export const documentToForm = (document) => ({
  type: document.type, description: document.description || "", reference: document.reference || "", issueDate: document.issueDate || "", effectiveDate: document.effectiveDate || "",
  endDate: document.endDate || "", signedStatus: document.signedStatus || "", signedOn: document.signedOn || "", validity: document.validity === "unclear" ? "unclear" : "valid",
  identityConfirmed: Boolean(document.identityConfirmed?.by), relationshipKind: document.relationship?.kind || "standalone", relationshipDocumentId: document.relationship?.documentId || "",
  contractId: document.contractId || "", personnelDocumentId: document.personnelDocumentId || "", lines: (document.salaryLines || []).map((line) => ({ fromMonth: line.fromMonth, toMonth: line.toMonth || "", amount: String(line.amount), currency: line.currency, allInclusive: line.allInclusive || "unknown" })),
});
export const toDocumentInput = (form) => ({
  type: form.type, description: form.description, reference: form.reference, issueDate: form.issueDate, effectiveDate: form.effectiveDate, endDate: form.endDate,
  signedStatus: form.signedStatus, signedOn: form.signedOn, validity: form.validity, identityConfirmed: form.identityConfirmed, contractId: form.contractId,
  relationship: { kind: form.relationshipKind, ...(form.relationshipDocumentId ? { documentId: form.relationshipDocumentId } : {}) },
  ...(form.personnelDocumentId ? { personnelDocumentId: form.personnelDocumentId } : {}),
  salaryLines: form.lines.map((line) => ({ fromMonth: line.fromMonth, ...(line.toMonth ? { toMonth: line.toMonth } : {}), amount: line.amount, currency: line.currency, allInclusive: line.allInclusive })),
});

export const MIN_REASON_LENGTH = 10;
/** What the resolution form still lacks, or "". Nothing is pre-selected: HR must choose the authoritative document. */
export const resolutionProblem = (form) => {
  if (!form.type) return "Select which signed document is authoritative.";
  if (form.type === "other" && !form.description.trim()) return "Describe the document you selected.";
  if (!form.reference.trim()) return "Enter the reference of the selected document.";
  if (!form.documentDate) return "Enter the date of the selected document.";
  if (!form.contractId && !form.documentId) {
    if (!String(form.amount).trim()) return "Enter the monthly amount the selected document states.";
    if (!/^[A-Za-z]{3}$/.test(form.currency.trim())) return "Enter the currency as a 3-letter code.";
  }
  if (form.reason.trim().length < MIN_REASON_LENGTH) return `Write a reason of at least ${MIN_REASON_LENGTH} characters.`;
  return "";
};
/** The body sent to the server: a saved contract or register document supplies its own amount, which is never typed. */
export const toResolutionInput = (form, version, month) => ({
  version, month,
  determiningDocument: {
    type: form.type, description: form.description, reference: form.reference, documentDate: form.documentDate, signedOn: form.signedOn,
    ...(form.contractId ? { contractId: form.contractId } : {}), ...(form.documentId ? { documentId: form.documentId } : {}),
  },
  ...(form.contractId || form.documentId ? {} : { authoritativeAmount: form.amount, authoritativeCurrency: form.currency }),
  reason: form.reason,
});
