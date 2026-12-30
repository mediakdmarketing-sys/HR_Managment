import { CUTOVER_MONTH } from "../utils/payrollPeriod.js";
import { flagPayrollReview } from "./payrollReviewFlags.js";
// Effective-dated monthly salary terms (Phase 2).
//
// One record says: "from <month> the employee's monthly salary is <amount> <currency>", with the
// document it came from. Rules:
//   - A term starts as a CANDIDATE (figures read from a signed letter, not yet approved by HR).
//     Nothing uses a candidate as the employee's salary.
//   - HR CONFIRMS a term once the figure is final. A confirmed term can no longer be edited; a
//     correction is a withdrawal (with a reason) plus a new term.
//   - A term takes effect from the FIRST DAY of its month. Part-month pay (for example a joiner or
//     a mid-month raise) is an open HR decision and is deliberately not calculated here.
//   - The employment contract is compared with the term. If they disagree (or the contract's
//     figure cannot be read) HR must see the difference and confirm with a written note; the
//     system never picks one of the two figures itself.
//   - Every change is also written to `salaryAuditLog` inside the same transaction.
// Existing contracts, payroll records and paid records are only ever READ here, never changed.
//
// Phase 3A.3.1 adds, without changing any answer of `resolve`:
//   - the document a term comes from is described more fully (reference, issue date, effective date,
//     signed status) and the list of document types is the one in the plan (D23b, D26b);
//   - every change writes its audit entry with the previous and new status, the version, the source
//     type and reference and the reason where one is required;
//   - `payrollEligibility`: a read-only, payroll-strict check that calls `resolve` unchanged and then
//     applies the withdrawn-term guard (Reading 1), the currency check, the all-inclusive check and the
//     mid-month check. Only a confirmed, undisputed, all-inclusive, resolved term passes. It writes nothing.
import { isValidMonth, datesInMonth } from "../utils/payrollPeriod.js";
import { officialToday } from "../utils/officialTime.js";
import { requireEvidenceDocument } from "../utils/evidenceDocument.js";
import { DOCUMENTS_COLLECTION, DOCUMENT_TYPES, PROBLEM_LABELS, applicableDocument, problemsOf, registerStateKey, statementFor, toCents } from "../utils/salaryDocumentPriority.js";

export const TERMS_COLLECTION = "salaryTerms";
export const AUDIT_COLLECTION = "salaryAuditLog";
// Original contracts and, stored apart from them, contract renewals: both state a salary.
const CONTRACT_COLLECTIONS = ["employmentContracts", "contractRenewals"];
const EMPLOYEES = "employees";
const PAYROLL = "payrollRecords";
// (The system calculates pay from salary terms from this month.)

// "hrDecision" is the Phase 2 value; it stays valid so existing terms are never invalidated.
export const SOURCE_TYPES = ["offerLetter", "employeeAgreement", "employmentAgreement", "employmentContract", "laterAmendment", "other", "hrDecision"];
export const SIGNED_STATUSES = ["signed", "accepted", "unsigned", "unclear"];
export const STATUSES = ["candidate", "confirmed", "withdrawn"];
export const MIN_NOTE_LENGTH = 10;
const MAX_AMOUNT = 100_000_000;
const ID = /^[A-Za-z0-9_-]{1,128}$/;

const failure = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });
const validDate = (value) => {
  const time = Date.parse(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};
const text = (value, max, label) => {
  const clean = String(value ?? "").replace(/\r\n/g, "\n").trim();
  if (clean.length > max) throw failure(400, `${label} must be ${max} characters or fewer`);
  return clean;
};

/** "40,000.00" -> 40000; anything that is not a plain money amount -> null. */
export const parseMoney = (value) => {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : null;
  const clean = String(value ?? "").trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Number(clean);
};

export const cleanTermInput = (input, { today = officialToday() } = {}) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw failure(400, "Salary details are required");
  const allowed = ["effectiveFromMonth", "amount", "currency", "inclusiveOfAllowances", "source"];
  const unknown = Object.keys(input).filter((key) => !allowed.includes(key) && key !== "version");
  if (unknown.length) throw failure(400, `Unknown salary field: ${unknown[0]}`);

  if (!isValidMonth(input.effectiveFromMonth)) throw failure(400, "Choose the month the salary starts, as YYYY-MM");
  const amount = parseMoney(input.amount);
  if (amount === null || amount <= 0 || amount > MAX_AMOUNT) throw failure(400, "The salary must be a positive amount with at most two decimals");
  const currency = String(input.currency ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw failure(400, "The currency must be a 3-letter code such as LKR");
  const inclusive = input.inclusiveOfAllowances ?? null;
  if (inclusive !== null && typeof inclusive !== "boolean") throw failure(400, "State whether the salary includes allowances, or leave it unstated");

  const source = input.source;
  if (!source || typeof source !== "object" || Array.isArray(source)) throw failure(400, "Say which document this salary comes from");
  if (!SOURCE_TYPES.includes(source.type)) throw failure(400, "Choose the type of document this salary comes from");
  const cleanSource = {
    type: source.type,
    documentName: text(source.documentName, 150, "Document name"),
    reference: text(source.reference, 200, "Reference"),
    issueDate: text(source.issueDate, 10, "Issue date"),
    documentDate: text(source.documentDate, 10, "Document date"),
    effectiveDate: text(source.effectiveDate, 10, "Effective date"),
    signedStatus: String(source.signedStatus ?? "").trim(),
    signedOn: text(source.signedOn, 10, "Signed date"),
    note: text(source.note, 500, "Source note"),
    // The uploaded file this was filled from, when HR used one.
    ...(source.personnelDocumentId ? { personnelDocumentId: text(source.personnelDocumentId, 128, "Source document") } : {}),
  };
  if (!cleanSource.documentName) throw failure(400, "Enter the name of the document this salary comes from");
  if (!cleanSource.reference) throw failure(400, "Enter the reference of the document (its number or title) so it can be found again");
  if (!cleanSource.issueDate) throw failure(400, "Enter the date the document was issued");
  if (!SIGNED_STATUSES.includes(cleanSource.signedStatus)) throw failure(400, "Say whether the document is signed, accepted, unsigned or unclear");
  for (const [field, label] of [["issueDate", "Issue date"], ["documentDate", "Document date"], ["effectiveDate", "Effective date"], ["signedOn", "Signed date"]]) {
    if (cleanSource[field] && !validDate(cleanSource[field])) throw failure(400, `${label} must be a valid date`);
  }
  if (cleanSource.issueDate > today) throw failure(400, "The issue date cannot be in the future");
  if (cleanSource.signedOn && cleanSource.signedOn > today) throw failure(400, "The signed date cannot be in the future");
  // The signing date is kept apart from the issue date: a letter issued earlier may be signed later.
  if (cleanSource.signedOn && ["unsigned", "unclear"].includes(cleanSource.signedStatus)) throw failure(400, "A document marked unsigned or unclear cannot have a signed date");
  // A document that states only a month starts on the 1st (A23). A stated date must fall in the start month.
  if (!cleanSource.effectiveDate) cleanSource.effectiveDate = `${input.effectiveFromMonth}-01`;
  else if (cleanSource.effectiveDate.slice(0, 7) !== input.effectiveFromMonth) throw failure(400, "The effective date must fall in the month the salary starts");
  if (!cleanSource.documentDate) cleanSource.documentDate = cleanSource.issueDate;
  return { effectiveFromMonth: input.effectiveFromMonth, amount, currency, inclusiveOfAllowances: inclusive, source: cleanSource };
};

const idOf = (employeeId, month) => `${employeeId}_${month}`;
const monthBounds = (month) => { const days = datesInMonth(month); return { first: days[0], last: days[days.length - 1] }; };

/** The facts of one contract that matter for comparison. */
const contractFacts = (doc) => {
  const data = doc.data();
  const contract = data.contract || {};
  return {
    contractId: doc.id,
    contractVersion: data.version ?? null,
    startDate: contract.startDate || "",
    endDate: contract.endDate || "",
    amountText: String(contract.salaryAmount ?? ""),
    amount: parseMoney(contract.salaryAmount),
    currency: String(contract.currency || "").toUpperCase(),
    updatedAt: data.updatedAt || "",
  };
};

/**
 * Compare a term with the employment contract(s) in force in its first month.
 *   no_contract  - HR has saved no contract covering that month (not a discrepancy)
 *   match        - every contract in force states the same amount and currency
 *   discrepancy  - a contract states a different amount or currency
 *   unreadable   - a contract's salary is empty or not a plain number
 */
export const compareWithContracts = (term, contracts) => {
  const { first, last } = monthBounds(term.effectiveFromMonth);
  const inForce = contracts
    .filter((contract) => (!contract.startDate || contract.startDate <= last) && (!contract.endDate || contract.endDate >= first))
    .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)) || String(a.updatedAt).localeCompare(String(b.updatedAt)));
  const rows = inForce.map((contract) => {
    let result = "match";
    if (contract.amount === null) result = "unreadable";
    else if (contract.amount !== term.amount || (contract.currency && contract.currency !== term.currency) || !contract.currency) result = "discrepancy";
    return { ...contract, result };
  });
  let outcome = "no_contract";
  if (rows.some((row) => row.result === "discrepancy")) outcome = "discrepancy";
  else if (rows.some((row) => row.result === "unreadable")) outcome = "unreadable";
  else if (rows.length) outcome = "match";
  return {
    outcome,
    termAmount: term.amount,
    termCurrency: term.currency,
    contracts: rows.map(({ updatedAt, ...row }) => row),
  };
};

// Identifies the saved contracts (id, version, written salary, currency) so a change is noticed.
const contractKey = (list) => JSON.stringify((list || []).map((c) => [c.contractId, c.contractVersion, c.amountText, c.currency]).sort());

/** What changed between the contracts HR confirmed against and the contracts saved now. */
const describeChanges = (before, after) => {
  const was = new Map((before || []).map((c) => [c.contractId, c]));
  const is = new Map((after || []).map((c) => [c.contractId, c]));
  const changes = [];
  for (const [contractId, now] of is) {
    const old = was.get(contractId);
    if (!old) changes.push({ contractId, kind: "added", before: null, after: { amountText: now.amountText, currency: now.currency } });
    else if (old.amountText !== now.amountText || old.currency !== now.currency || old.contractVersion !== now.contractVersion) {
      changes.push({ contractId, kind: "edited", before: { amountText: old.amountText, currency: old.currency }, after: { amountText: now.amountText, currency: now.currency } });
    }
  }
  for (const [contractId, old] of was) {
    if (!is.has(contractId)) changes.push({ contractId, kind: "removed", before: { amountText: old.amountText, currency: old.currency }, after: null });
  }
  return changes;
};

/**
 * Does a CONFIRMED term still stand against the contracts saved now? It is "disputed" when a
 * contract disagrees (or cannot be read) and HR has not acknowledged exactly that contract state:
 * either nobody acknowledged it, or a contract changed after the acknowledgement.
 */
export const standingOf = (term, contracts) => {
  if (term.status !== "confirmed") return null;
  const check = compareWithContracts(term, contracts);
  const seen = term.contractCheckAtConfirmation;
  const changed = contractKey(seen?.contracts) !== contractKey(check.contracts);
  const needs = check.outcome === "discrepancy" || check.outcome === "unreadable";
  const disputed = needs && (!seen?.acknowledged || changed);
  return {
    state: disputed ? "disputed" : "confirmed",
    reason: !disputed ? null : changed ? "contract_changed" : "not_acknowledged",
    changedSinceConfirmation: changed,
    confirmedAgainst: (seen?.contracts || []).map(({ contractId, contractVersion, amountText, currency, result }) => ({ contractId, contractVersion, amountText, currency, result })),
    changes: changed ? describeChanges(seen?.contracts, check.contracts) : [],
    check,
  };
};

/** The visible HR acknowledgement of a contract difference, with its earlier entries. */
export const acknowledgementOf = (term) => {
  if (term.status !== "confirmed") return null;
  const seen = term.contractCheckAtConfirmation || {};
  const acknowledged = Boolean(seen.acknowledged);
  return {
    required: acknowledged,
    acknowledged,
    kind: term.acknowledgementKind || "confirmation",
    by: acknowledged ? term.acknowledgedBy || term.confirmedBy || "" : "",
    at: acknowledged ? term.acknowledgedAt || term.confirmedAt || "" : "",
    note: acknowledged ? term.acknowledgementNote ?? term.confirmationNote ?? "" : "",
    contractOutcome: seen.outcome || "",
    contracts: seen.contracts || [],
    earlier: term.acknowledgementHistory || [],
  };
};

const summary = (term) => term && ({
  id: term.id, employeeId: term.employeeId, effectiveFromMonth: term.effectiveFromMonth, amount: term.amount,
  currency: term.currency, inclusiveOfAllowances: term.inclusiveOfAllowances, status: term.status, source: term.source, version: term.version,
});

// 3A.3.2 adds, again without changing `resolve`:
//   - the salary document register is READ here (written by salaryDocumentService): the applicable document for a month
//     comes from the pure priority rule in utils/salaryDocumentPriority.js;
//   - a saved contract (or register document) that disagrees with the term is a DISCREPANCY that HR settles by the
//     structured resolution `resolveDiscrepancy`: HR selects the authoritative signed document, its reference, date,
//     amount and a reason; the original discrepancy is kept and the resolution is tied to the exact state of the
//     contracts and documents, so any later change makes it stale;
//   - payrollEligibility gains SALARY_DISCREPANCY_UNRESOLVED and SALARY_TERM_AMOUNT_MISMATCH (part 2);
//   - `prepareFromDocument` creates a CANDIDATE term from the applicable document; HR still confirms it.
// The service never edits a confirmed term's amount and never touches a contract or a payroll record.

// The reasons a salary cannot be used for payroll in a month (3A.3.1). The codes are the ones in the plan (3.2);
// the messages are what HR sees, with the place to fix it.
export const PAYROLL_BLOCKERS = Object.freeze({
  SALARY_MISSING: { message: "No salary has been entered for this month.", action: "Enter a salary term for this employee." },
  SALARY_PENDING: { message: "The salary for this month is only a candidate. HR must confirm it before payroll can use it.", action: "Confirm the salary term." },
  SALARY_DISPUTED: { message: "A saved employment contract disagrees with the confirmed salary and HR has not confirmed that difference.", action: "Review the contract difference on the Salary Terms screen." },
  SALARY_WITHDRAWN: { message: "A newer salary term was withdrawn and no salary replaces it, so the older salary is not used.", action: "Confirm a replacement salary term for that month." },
  SALARY_DISCREPANCY_UNRESOLVED: { message: "Salary documents or a saved contract state different amounts and HR has not recorded which signed document is authoritative (or the documents changed after HR decided).", action: "Resolve the discrepancy on the Salary Terms screen." },
  SALARY_TERM_AMOUNT_MISMATCH: { message: "The applicable salary document states a different amount or currency from the confirmed salary term.", action: "Correct the salary term: confirm a candidate prepared from the document, or withdraw and re-enter it if its own amount is wrong." },
  SALARY_CURRENCY_UNUSABLE: { message: "The salary's currency is missing or is not a 3-letter code.", action: "Withdraw this term and enter it again with a valid currency." },
  ALLOWANCES_NOT_ALL_INCLUSIVE: { message: "The salary is stated as not including allowances, so the breakdown is needed.", action: "State the all-inclusive monthly total." },
  SALARY_BREAKDOWN_UNCLEAR: { message: "It is not stated whether the salary includes all allowances.", action: "State whether the salary is an all-inclusive total." },
  SALARY_CHANGE_MID_MONTH: { message: "The salary starts partway through this month. No part-month amount is calculated.", action: "An approved part-month rule is needed before this month can be calculated." },
});
const RESOLVE_BLOCKER = { missing: "SALARY_MISSING", pending_confirmation: "SALARY_PENDING", discrepancy: "SALARY_DISPUTED" };
export const RESOLUTION_TYPES = DOCUMENT_TYPES;

/**
 * Does this term disagree with a saved contract or with the salary document register, and has HR settled it?
 * Pure. `resolution` is "not_needed" (no disagreement), "none", "current" (HR's resolution matches the exact present state of
 * the contracts and documents) or "stale" (something changed since HR decided). `authoritative` is the amount payroll must
 * agree with: HR's resolution when there was a disagreement, otherwise the applicable register document, otherwise null.
 */
export const discrepancyFor = ({ term, contracts, documents, month }) => {
  const contractCheck = compareWithContracts(term, contracts);
  const applicable = applicableDocument(documents, month);
  const reasons = [];
  if (contractCheck.outcome === "discrepancy") reasons.push("contract_discrepancy");
  if (contractCheck.outcome === "unreadable") reasons.push("contract_unreadable");
  if (applicable.outcome === "review") reasons.push("register_review");
  const conflict = reasons.length > 0;
  const stateKey = JSON.stringify([contractKey(contractCheck.contracts), registerStateKey(documents, month)]);
  const resolution = term.discrepancyResolution || null;
  const resolutionState = !conflict ? "not_needed" : !resolution ? "none" : resolution.stateKey === stateKey ? "current" : "stale";
  let authoritative = null;
  if (conflict && resolutionState === "current") authoritative = { amount: resolution.authoritativeAmount, currency: resolution.authoritativeCurrency, method: "hrResolution", document: resolution.determiningDocument };
  else if (!conflict && ["latest", "same_amount"].includes(applicable.outcome)) authoritative = { amount: applicable.amount, currency: applicable.currency, method: applicable.method, document: applicable.document };
  return { month, conflict, reasons, resolution: resolutionState, stateKey, contractCheck, applicable, authoritative };
};
const disagrees = (authoritative, term) => Boolean(authoritative) && (toCents(authoritative.amount) !== toCents(term.amount) || authoritative.currency !== term.currency);

/** The date a term takes effect: the date the document states, or the 1st of its month (a document that states only a month). */
export const effectiveDateOf = (term) => term.source?.effectiveDate || `${term.effectiveFromMonth}-01`;

export const createSalaryTermService = ({ database, now = () => new Date().toISOString() }) => {
  const terms = () => database.collection(TERMS_COLLECTION);
  const actor = (user) => user?.name || user?.email || "HR";
  const shape = (doc) => ({ id: doc.id, ...doc.data() });

  const requireEmployee = async (employeeId) => {
    if (typeof employeeId !== "string" || !ID.test(employeeId)) throw failure(400, "Choose an employee");
    const employee = await database.collection(EMPLOYEES).doc(employeeId).get();
    if (!employee.exists) throw failure(404, "The employee was not found");
    return employee;
  };

  const contractQueries = (employeeId) => CONTRACT_COLLECTIONS.map((name) => database.collection(name).where("partyType", "==", "employee").where("partyId", "==", employeeId));
  const contractsOf = async (employeeId) =>
    (await Promise.all(contractQueries(employeeId).map((query) => query.get()))).flatMap((snapshot) => snapshot.docs.map(contractFacts));

  const documentsOf = async (employeeId) => {
    const snapshot = await database.collection(DOCUMENTS_COLLECTION).where("employeeId", "==", employeeId).get();
    return snapshot.docs.map(shape);
  };

  const termsOf = async (employeeId) => {
    const snapshot = await terms().where("employeeId", "==", employeeId).get();
    return snapshot.docs.map(shape).sort((a, b) => a.effectiveFromMonth.localeCompare(b.effectiveFromMonth));
  };

  const audit = (transaction, entry) => {
    transaction.set(database.collection(AUDIT_COLLECTION).doc(), JSON.parse(JSON.stringify({ ...entry, at: now() })));
  };
  // What every audit entry says about the term itself: status before and after, version, and the source document.
  const trail = (before, after) => ({
    previousStatus: before?.status ?? null, newStatus: after.status, version: after.version, previousVersion: before?.version ?? null,
    sourceType: after.source?.type ?? null, sourceReference: after.source?.reference ?? after.source?.documentName ?? null,
  });

  const loadTerm = async (id) => {
    if (typeof id !== "string" || !ID.test(id)) throw failure(404, "The salary record was not found");
    return id;
  };

  // The salary audit log of one employee, oldest first (an equality filter only, so no index is needed).
  const historyOf = async (employeeId) => {
    const snapshot = await database.collection(AUDIT_COLLECTION).where("employeeId", "==", employeeId).get();
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  };

  /**
   * Everything HR needs to review one employee: all terms, each with its contract comparison, its
   * standing (confirmed or disputed after a contract change), its HR acknowledgement, and the audit history.
   */
  const listForEmployee = async (employeeId) => {
    await requireEmployee(employeeId);
    const [own, contracts, history, documents] = await Promise.all([termsOf(employeeId), contractsOf(employeeId), historyOf(employeeId), documentsOf(employeeId)]);
    return {
      employeeId,
      terms: own.map((term) => {
        const standing = standingOf(term, contracts);
        const standingView = standing && { ...standing };
        if (standingView) delete standingView.check;
        // The disagreement view (3A.3.2): is a saved contract or register document at odds with this term, and has HR settled it?
        let discrepancy = null;
        if (term.status !== "withdrawn") {
          const view = discrepancyFor({ term, contracts, documents, month: term.discrepancyResolution?.month || term.effectiveFromMonth });
          discrepancy = { month: view.month, conflict: view.conflict, reasons: view.reasons, resolution: view.resolution, authoritative: view.authoritative, applicableOutcome: view.applicable.outcome, applicableReasons: view.applicable.reasons, candidates: view.applicable.candidates };
        }
        return {
          ...term,
          contractCheck: term.status === "withdrawn" ? null : compareWithContracts(term, contracts),
          standing: standing ? standingView : null,
          acknowledgement: acknowledgementOf(term),
          discrepancy,
        };
      }),
      documents,
      history,
    };
  };

  // `extra` is for the server's own use (a term prepared from a register document); it never comes from the request body.
  const create = async (employeeId, input, user, extra = {}) => {
    await requireEmployee(employeeId);
    const details = cleanTermInput(input);
    await requireEvidenceDocument(database, employeeId, details.source.personnelDocumentId);
    const ref = terms().doc(idOf(employeeId, details.effectiveFromMonth));
    return database.runTransaction(async (transaction) => {
      const existing = await transaction.get(ref);
      const earlier = existing.exists ? existing.data() : null;
      if (earlier && earlier.status !== "withdrawn") {
        throw failure(409, `A ${earlier.status} salary already starts in ${details.effectiveFromMonth}. Edit it while it is a candidate, or withdraw it first.`);
      }
      const timestamp = now();
      const record = {
        employeeId, ...details, ...extra, status: "candidate", version: (earlier?.version || 0) + 1,
        createdAt: timestamp, createdBy: actor(user), updatedAt: timestamp, updatedBy: actor(user),
        // A withdrawn term for the same month is kept, not overwritten.
        earlierVersions: earlier ? [...(earlier.earlierVersions || []), { ...earlier, earlierVersions: undefined }] : [],
      };
      transaction.set(ref, JSON.parse(JSON.stringify(record)));
      audit(transaction, { action: "salary.candidate.created", employeeId, termId: ref.id, effectiveFromMonth: details.effectiveFromMonth, amount: details.amount, currency: details.currency, source: details.source.type, ...trail(earlier, record), effectiveDate: details.source.effectiveDate, ...(extra.preparedFromDocument ? { preparedFromDocument: true, sourceDocumentId: extra.sourceDocumentId } : {}), by: actor(user) });
      return { id: ref.id, ...JSON.parse(JSON.stringify(record)) };
    });
  };

  // Only a candidate can be edited, and the month cannot move (a different month is a different term).
  const update = async (id, input, user) => {
    await loadTerm(id);
    const details = cleanTermInput(input);
    const ref = terms().doc(id);
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw failure(404, "The salary record was not found");
      const current = snapshot.data();
      if (current.status !== "candidate") throw failure(409, current.status === "confirmed"
        ? "A confirmed salary cannot be edited. Withdraw it with a reason and enter a new one."
        : "A withdrawn salary cannot be edited.");
      if (input.version !== current.version) throw failure(409, "This salary was changed by someone else. Close it, reopen it and make your change again.");
      if (details.effectiveFromMonth !== current.effectiveFromMonth) throw failure(400, "The start month cannot be changed. Withdraw this one and enter a new salary for the other month.");
      await requireEvidenceDocument(database, current.employeeId, details.source.personnelDocumentId);
      const record = { ...current, ...details, updatedAt: now(), updatedBy: actor(user), version: current.version + 1 };
      transaction.set(ref, JSON.parse(JSON.stringify(record)));
      audit(transaction, { action: "salary.candidate.edited", employeeId: current.employeeId, termId: id, effectiveFromMonth: current.effectiveFromMonth, amount: details.amount, currency: details.currency, previousAmount: current.amount, ...trail(current, record), effectiveDate: details.source.effectiveDate, by: actor(user) });
      return { id, ...JSON.parse(JSON.stringify(record)) };
    });
  };

  // HR confirms the figure is final. If the contract disagrees (or cannot be read) the request must
  // acknowledge that, with a written reason; what was shown is stored so a later contract change
  // is noticed.
  const confirm = async (id, { version, finalized, acknowledgeContractDifference, note } = {}, user) => {
    await loadTerm(id);
    if (finalized !== true) throw failure(400, "Confirm that this salary is final before saving it as confirmed");
    const ref = terms().doc(id);
    const first = await ref.get();
    if (!first.exists) throw failure(404, "The salary record was not found");
    const [contracts, documents] = await Promise.all([contractsOf(first.data().employeeId), documentsOf(first.data().employeeId)]);
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw failure(404, "The salary record was not found");
      const current = snapshot.data();
      if (current.status === "confirmed") throw failure(409, "This salary is already confirmed.");
      if (current.status !== "candidate") throw failure(409, "A withdrawn salary cannot be confirmed.");
      if (version !== current.version) throw failure(409, "This salary was changed by someone else. Close it, reopen it and try again.");
      const check = compareWithContracts(current, contracts);
      const contractDisagrees = check.outcome === "discrepancy" || check.outcome === "unreadable";
      // HR's structured resolution, when it still matches the present contracts and documents, stands in for the note (3A.3.2).
      const settled = contractDisagrees ? discrepancyFor({ term: current, contracts, documents, month: current.discrepancyResolution?.month || current.effectiveFromMonth }) : null;
      const byResolution = Boolean(settled) && settled.resolution === "current";
      const needsAcknowledgement = contractDisagrees;
      const reason = byResolution ? text(current.discrepancyResolution.reason, 500, "Reason") : text(note, 500, "Note");
      if (needsAcknowledgement && !byResolution) {
        if (acknowledgeContractDifference !== true || reason.length < MIN_NOTE_LENGTH) {
          throw failure(409, check.outcome === "discrepancy"
            ? "The saved employment contract states a different salary. Review the difference, then confirm it with a note explaining which figure is correct."
            : "The saved employment contract's salary could not be read. Review it, then confirm with a note.", { contractCheck: check, code: "CONTRACT_CONFIRMATION_REQUIRED" });
        }
      }
      const timestamp = now();
      const record = {
        ...current, status: "confirmed", confirmedAt: timestamp, confirmedBy: actor(user), confirmationNote: reason,
        // The visible HR acknowledgement of a contract difference (only when there was one).
        ...(needsAcknowledgement ? (byResolution
          ? { acknowledgementKind: "resolution", acknowledgedAt: current.discrepancyResolution.resolvedAt, acknowledgedBy: current.discrepancyResolution.resolvedBy, acknowledgementNote: reason }
          : { acknowledgementKind: "confirmation", acknowledgedAt: timestamp, acknowledgedBy: actor(user), acknowledgementNote: reason }) : {}),
        // What HR was shown when confirming. A later change to any of these contracts re-opens the question.
        contractCheckAtConfirmation: {
          outcome: check.outcome, acknowledged: needsAcknowledgement,
          contracts: check.contracts.map(({ contractId, contractVersion, amountText, currency, result }) => ({ contractId, contractVersion, amountText, currency, result })),
        },
        updatedAt: timestamp, updatedBy: actor(user), version: current.version + 1,
      };
      transaction.set(ref, JSON.parse(JSON.stringify(record)));
      audit(transaction, { action: "salary.confirmed", employeeId: current.employeeId, termId: id, effectiveFromMonth: current.effectiveFromMonth, amount: current.amount, currency: current.currency, contractOutcome: check.outcome, acknowledged: needsAcknowledgement, ...trail(current, record), note: reason, by: actor(user) });
      return { id, ...JSON.parse(JSON.stringify(record)), contractCheck: check };
    });
  };

  // A confirmed salary whose contract changed afterwards is "disputed". HR can review the new
  // difference and confirm it again, with a note, without withdrawing the salary: the amount,
  // currency, month and original confirmation stay as they are; the new acknowledgement is added
  // and the earlier one is kept in the term's history.
  const reconfirm = async (id, { version, acknowledgeContractDifference, note } = {}, user) => {
    await loadTerm(id);
    const ref = terms().doc(id);
    const first = await ref.get();
    if (!first.exists) throw failure(404, "The salary record was not found");
    const contracts = await contractsOf(first.data().employeeId);
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw failure(404, "The salary record was not found");
      const current = snapshot.data();
      if (current.status !== "confirmed") throw failure(409, "Only a confirmed salary can be confirmed again. Confirm a candidate with the normal Confirm button.");
      if (version !== current.version) throw failure(409, "This salary was changed by someone else. Close it, reopen it and try again.");
      const standing = standingOf(current, contracts);
      if (standing.state !== "disputed") {
        throw failure(409, "The saved contract agrees with what HR already confirmed, so there is nothing to confirm again.", { code: "NOTHING_TO_RECONFIRM" });
      }
      const reason = text(note, 500, "Note");
      if (acknowledgeContractDifference !== true || reason.length < MIN_NOTE_LENGTH) {
        throw failure(409, "Review the changed contract, tick that you have reviewed it, and write a note (at least 10 characters) saying why this salary is still correct.",
          { contractCheck: standing.check, code: "CONTRACT_RECONFIRMATION_REQUIRED" });
      }
      const timestamp = now();
      const earlier = acknowledgementOf(current);
      const record = {
        ...current,
        acknowledgementKind: "reconfirmation", acknowledgedAt: timestamp, acknowledgedBy: actor(user), acknowledgementNote: reason,
        acknowledgementHistory: [
          ...(current.acknowledgementHistory || []),
          ...(earlier.acknowledged ? [{ kind: earlier.kind, at: earlier.at, by: earlier.by, note: earlier.note, contractOutcome: earlier.contractOutcome, contracts: earlier.contracts }] : []),
        ],
        contractCheckAtConfirmation: {
          outcome: standing.check.outcome, acknowledged: true,
          contracts: standing.check.contracts.map(({ contractId, contractVersion, amountText, currency, result }) => ({ contractId, contractVersion, amountText, currency, result })),
        },
        updatedAt: timestamp, updatedBy: actor(user), version: current.version + 1,
      };
      transaction.set(ref, JSON.parse(JSON.stringify(record)));
      audit(transaction, {
        action: "salary.reconfirmed", employeeId: current.employeeId, termId: id, effectiveFromMonth: current.effectiveFromMonth, amount: current.amount, currency: current.currency,
        previousOutcome: current.contractCheckAtConfirmation?.outcome || "", contractOutcome: standing.check.outcome, reason: standing.reason,
        changedContracts: standing.changes.map(({ contractId, kind }) => ({ contractId, kind })), ...trail(current, record), note: reason, by: actor(user),
      });
      return { id, ...JSON.parse(JSON.stringify(record)), contractCheck: standing.check, acknowledgement: acknowledgementOf(record) };
    });
  };

  const withdraw = async (id, { version, reason } = {}, user) => {
    await loadTerm(id);
    const why = text(reason, 500, "Reason");
    if (why.length < MIN_NOTE_LENGTH) throw failure(400, "Give a reason of at least 10 characters");
    const ref = terms().doc(id);
    const first = await ref.get();
    if (!first.exists) throw failure(404, "The salary record was not found");
    const paid = first.data().status === "confirmed"
      ? (await database.collection(PAYROLL).where("employeeId", "==", first.data().employeeId).get()).docs
        .map((doc) => doc.data()).filter((record) => record.paymentStatus === "Paid" && String(record.period) >= first.data().effectiveFromMonth)
      : [];
    if (paid.length) throw failure(409, "Payroll for this employee has already been paid from this month onward, so this salary cannot be withdrawn.");
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw failure(404, "The salary record was not found");
      const current = snapshot.data();
      if (current.status === "withdrawn") throw failure(409, "This salary is already withdrawn.");
      if (version !== current.version) throw failure(409, "This salary was changed by someone else. Close it, reopen it and try again.");
      const timestamp = now();
      const record = { ...current, status: "withdrawn", withdrawnAt: timestamp, withdrawnBy: actor(user), withdrawalReason: why, updatedAt: timestamp, updatedBy: actor(user), version: current.version + 1 };
      transaction.set(ref, JSON.parse(JSON.stringify(record)));
      audit(transaction, { action: "salary.withdrawn", employeeId: current.employeeId, termId: id, effectiveFromMonth: current.effectiveFromMonth, ...trail(current, record), reason: why, by: actor(user) });
      return { id, ...JSON.parse(JSON.stringify(record)) };
    });
  };

  /**
   * Which salary applies to an employee in a month? Never guesses:
   *   confirmed             - the governing term is confirmed and the contract check still stands
   *   pending_confirmation  - the governing term is only a candidate (no salary is selected)
   *   discrepancy           - the contract now differs from what HR confirmed against (or from the term)
   *   missing               - no term starts on or before that month
   * The governing term is the latest non-withdrawn one starting on or before the month; if that one
   * is not confirmed the answer is NOT an older confirmed term.
   */
  const resolve = async (employeeId, month) => {
    await requireEmployee(employeeId);
    if (!isValidMonth(month)) throw failure(400, "Choose the month as YYYY-MM");
    const [own, contracts] = await Promise.all([termsOf(employeeId), contractsOf(employeeId)]);
    const governing = own.filter((term) => term.status !== "withdrawn" && term.effectiveFromMonth <= month).at(-1);
    if (!governing) return { employeeId, month, status: "missing", amount: null, currency: null, term: null, message: "No salary has been entered for this month." };
    if (governing.status === "candidate") {
      return { employeeId, month, status: "pending_confirmation", amount: null, currency: null, term: summary(governing), message: "The salary for this month is only a candidate. HR must confirm it before it is used." };
    }
    const standing = standingOf(governing, contracts);
    const check = standing.check;
    if (standing.state === "disputed") {
      const changedAfter = standing.reason === "contract_changed";
      return { employeeId, month, status: "discrepancy", amount: null, currency: null, term: summary(governing), contractCheck: check, disputeReason: standing.reason, contractChanges: standing.changes,
        message: changedAfter ? "A saved employment contract changed after HR confirmed this salary and now disagrees with it. HR must review the change and confirm again." : "The saved employment contract disagrees with this salary and HR has not confirmed that difference. Review and confirm it again." };
    }
    return { employeeId, month, status: "confirmed", amount: governing.amount, currency: governing.currency, term: summary(governing), contractCheck: check, message: "" };
  };

  /**
   * HR's structured resolution of a salary discrepancy (D8d, D23). HR must explicitly select the authoritative signed document;
   * nothing is pre-selected and the system never chooses. Recorded with the document's reference and date, the separate signing
   * date, the amount and currency it states, HR's reason (10+ characters), HR identity and time.
   *   - a saved contract: the amount is READ from its record and cannot be typed;
   *   - a register document: the amount is read from its salary line for the month;
   *   - any other signed document (Offer Letter, Employee/Employment Agreement, amendment, other): HR types the amount.
   * The original discrepancy is kept; a later resolution is appended to the history, never overwriting an earlier one. The
   * resolution is tied to the exact state of the contracts and register documents: any change makes it stale. A resolution whose
   * amount differs from the term is still recorded; payroll then stops with SALARY_TERM_AMOUNT_MISMATCH until the term is corrected.
   */
  const resolveDiscrepancy = async (id, body = {}, user) => {
    await loadTerm(id);
    const input = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    const picked = input.determiningDocument;
    if (!picked || typeof picked !== "object" || Array.isArray(picked) || !RESOLUTION_TYPES.includes(picked.type)) {
      throw failure(400, "Select which signed document is authoritative: Offer Letter, a saved Employment Contract, Employee Agreement, Employment Agreement, a later signed amendment or other");
    }
    const description = text(picked.description, 500, "Description");
    if (picked.type === "other" && !description) throw failure(400, "Describe the document you selected");
    const contractId = picked.contractId ? String(picked.contractId) : "";
    const documentId = picked.documentId ? String(picked.documentId) : "";
    if (contractId && documentId) throw failure(400, "Select either a saved contract or a register document, not both");
    if (contractId && picked.type !== "employmentContract") throw failure(400, "A saved contract can only be selected as an Employment Contract");
    if ((contractId && !ID.test(contractId)) || (documentId && !ID.test(documentId))) throw failure(400, "The selected document is not valid");
    const today = officialToday();
    const documentDate = text(picked.documentDate, 10, "Document date");
    const signedOn = text(picked.signedOn, 10, "Signed date");
    for (const [value, label] of [[documentDate, "Document date"], [signedOn, "Signed date"]]) if (value && !validDate(value)) throw failure(400, `${label} must be a valid date`);
    if (documentDate > today || signedOn > today) throw failure(400, "A document or signing date cannot be in the future");
    const typedAmount = input.authoritativeAmount === undefined || input.authoritativeAmount === "" ? null : parseMoney(input.authoritativeAmount);
    if (input.authoritativeAmount !== undefined && input.authoritativeAmount !== "" && (typedAmount === null || typedAmount <= 0 || typedAmount > MAX_AMOUNT)) throw failure(400, "The amount the document states must be a positive amount with at most two decimals");
    const typedCurrency = String(input.authoritativeCurrency ?? "").trim().toUpperCase();
    const why = text(input.reason, 500, "Reason");
    if (why.length < MIN_NOTE_LENGTH) throw failure(400, "Give a reason of at least 10 characters saying why this document is authoritative");

    const ref = terms().doc(id);
    const first = await ref.get();
    if (!first.exists) throw failure(404, "The salary record was not found");
    const month = input.month === undefined ? first.data().effectiveFromMonth : input.month;
    if (!isValidMonth(month) || month < first.data().effectiveFromMonth) throw failure(400, "Choose the month the discrepancy affects, as YYYY-MM, not before the salary starts");
    const employeeId = first.data().employeeId;
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw failure(404, "The salary record was not found");
      const current = snapshot.data();
      if (current.status === "withdrawn") throw failure(409, "A withdrawn salary has nothing to resolve.");
      if (input.version !== current.version) throw failure(409, "This salary was changed by someone else. Close it, reopen it and try again.");
      // Read the contracts and documents inside the transaction, so the resolution describes the state it is saved against.
      const [documentSnapshot, ...contractSnapshots] = await Promise.all([
        transaction.get(database.collection(DOCUMENTS_COLLECTION).where("employeeId", "==", employeeId)),
        ...contractQueries(employeeId).map((query) => transaction.get(query)),
      ]);
      const contracts = contractSnapshots.flatMap((snapshot) => snapshot.docs.map(contractFacts));
      const documents = documentSnapshot.docs.map(shape);
      const found = discrepancyFor({ term: current, contracts, documents, month });
      if (!found.conflict) throw failure(409, "No saved contract or salary document disagrees with this salary, so there is nothing to resolve.", { code: "NO_DISCREPANCY" });

      let amount = typedAmount;
      let currency = typedCurrency;
      let { reference, type } = { reference: text(picked.reference, 200, "Reference"), type: picked.type };
      let date = documentDate;
      if (contractId) {
        const contract = contracts.find((item) => item.contractId === contractId);
        if (!contract) throw failure(400, "The selected contract was not found for this employee");
        if (typedAmount !== null || typedCurrency) throw failure(400, "The amount is read from the saved contract and cannot be typed");
        if (contract.amount === null) throw failure(400, "The selected contract's salary cannot be read as an amount. Correct the contract or select another document.");
        if (!/^[A-Z]{3}$/.test(contract.currency)) throw failure(400, "The selected contract states no currency. Correct the contract or select another document.");
        amount = contract.amount;
        currency = contract.currency;
      } else if (documentId) {
        const entry = documents.find((item) => item.id === documentId);
        const statement = entry && statementFor(entry, month);
        if (!entry || !statement || statement.ambiguous) throw failure(400, "The selected register document does not state one salary for that month");
        if (typedAmount !== null || typedCurrency) throw failure(400, "The amount is read from the register document and cannot be typed");
        amount = statement.amount;
        currency = statement.currency;
        type = entry.type;
        reference = reference || entry.reference;
        date = date || entry.issueDate || "";
      } else {
        if (typedAmount === null) throw failure(400, "Enter the monthly amount the selected document states");
        if (!/^[A-Z]{3}$/.test(typedCurrency)) throw failure(400, "Enter the currency the selected document states, as a 3-letter code");
      }
      if (!reference) throw failure(400, "Enter the reference of the selected document");
      if (!date) throw failure(400, "Enter the date of the selected document");

      const timestamp = now();
      const resolution = {
        determiningDocument: { type, description, reference, documentDate: date, signedOn, contractId, documentId },
        authoritativeAmount: amount, authoritativeCurrency: currency, method: "hrResolution", reason: why,
        resolvedBy: actor(user), resolvedAt: timestamp, month, stateKey: found.stateKey,
        consistent: toCents(amount) === toCents(current.amount) && currency === current.currency,
        // The discrepancy as it stood when HR decided, kept with the decision.
        original: {
          reasons: found.reasons, term: { id, version: current.version, amount: current.amount, currency: current.currency, source: { type: current.source?.type, reference: current.source?.reference || current.source?.documentName } },
          contracts: found.contractCheck.contracts.map(({ contractId: contract, contractVersion, amountText, currency: contractCurrency, startDate, endDate, result }) => ({ contractId: contract, contractVersion, amountText, currency: contractCurrency, startDate, endDate, result })),
          documents: found.applicable.candidates, applicableOutcome: found.applicable.outcome, applicableReasons: found.applicable.reasons,
        },
      };
      // A confirmed salary whose contract changed is "disputed"; the resolution answers that too, as a re-confirmation would.
      const standing = current.status === "confirmed" ? standingOf(current, contracts) : null;
      const refreshAcknowledgement = Boolean(standing) && standing.state === "disputed";
      const earlier = acknowledgementOf(current);
      const record = {
        ...current, discrepancyResolution: resolution,
        discrepancyResolutionHistory: [...(current.discrepancyResolutionHistory || []), ...(current.discrepancyResolution ? [current.discrepancyResolution] : [])],
        ...(refreshAcknowledgement ? {
          acknowledgementKind: "resolution", acknowledgedAt: timestamp, acknowledgedBy: actor(user), acknowledgementNote: why,
          acknowledgementHistory: [...(current.acknowledgementHistory || []), ...(earlier?.acknowledged ? [{ kind: earlier.kind, at: earlier.at, by: earlier.by, note: earlier.note, contractOutcome: earlier.contractOutcome, contracts: earlier.contracts }] : [])],
          contractCheckAtConfirmation: {
            outcome: standing.check.outcome, acknowledged: true,
            contracts: standing.check.contracts.map(({ contractId: contract, contractVersion, amountText, currency: contractCurrency, result }) => ({ contractId: contract, contractVersion, amountText, currency: contractCurrency, result })),
          },
        } : {}),
        updatedAt: timestamp, updatedBy: actor(user), version: current.version + 1,
      };
      transaction.set(ref, JSON.parse(JSON.stringify(record)));
      audit(transaction, {
        action: "salary.discrepancy.resolved", employeeId, termId: id, effectiveFromMonth: current.effectiveFromMonth, month, ...trail(current, record),
        determiningDocument: { type, reference, documentDate: date, signedOn, contractId, documentId }, authoritativeAmount: amount, authoritativeCurrency: currency,
        termAmount: current.amount, termCurrency: current.currency, consistent: resolution.consistent, reasons: found.reasons,
        previousResolution: current.discrepancyResolution ? { authoritativeAmount: current.discrepancyResolution.authoritativeAmount, resolvedBy: current.discrepancyResolution.resolvedBy, resolvedAt: current.discrepancyResolution.resolvedAt } : null,
        reason: why, by: actor(user),
      });
      return { id, ...JSON.parse(JSON.stringify(record)) };
    });
  };

  // A CANDIDATE term from the applicable register document (D26b). HR still reviews and confirms it with the normal action;
  // payroll never uses an unconfirmed candidate, and the previous term and its audit history are left untouched.
  const prepareFromDocument = async ({ employeeId, month } = {}, user) => {
    await requireEmployee(employeeId);
    if (!isValidMonth(month)) throw failure(400, "Choose the month as YYYY-MM");
    const [documents, own] = await Promise.all([documentsOf(employeeId), termsOf(employeeId)]);
    const found = applicableDocument(documents, month);
    if (found.outcome === "none") throw failure(409, "No salary document in the register covers this month.", { code: "NO_APPLICABLE_DOCUMENT" });
    if (found.outcome === "review") throw failure(409, "The register cannot establish which document is the latest valid one for this month. Resolve the discrepancy first; no candidate is prepared until HR has decided.", { code: "DOCUMENT_REVIEW_REQUIRED" });
    // The candidate comes from a document whose metadata is established (3.4, D26b step 7). Several documents can state
    // the same amount, so an unclear one never stands in for a clear one. A month-only document has no effective date (A23).
    const problems = (item) => problemsOf(item).filter((code) => code !== "effective_date_unclear");
    const stating = found.candidates.map((candidate) => documents.find((item) => item.id === candidate.documentId))
      .sort((a, b) => String(b.issueDate || "").localeCompare(String(a.issueDate || "")));
    const representative = stating.find((item) => item.id === found.document.documentId);
    const entry = [representative, ...stating].find((item) => problems(item).length === 0) || representative;
    const statement = statementFor(entry, month);
    const governing = own.filter((term) => term.status !== "withdrawn" && term.effectiveFromMonth <= month).at(-1);
    if (governing && toCents(governing.amount) === toCents(statement.amount) && governing.currency === statement.currency && governing.effectiveFromMonth <= statement.fromMonth) {
      throw failure(409, "The salary term already states this amount, so no candidate is needed.", { code: "TERM_ALREADY_MATCHES" });
    }
    const unmet = problems(entry);
    if (unmet.length) {
      throw failure(409, `No candidate is prepared from this document yet: ${unmet.map((code) => PROBLEM_LABELS[code]).join("; ")}. Correct the register entry first.`, { code: "DOCUMENT_INCOMPLETE", reasons: unmet });
    }
    const sameMonth = entry.effectiveDate && entry.effectiveDate.slice(0, 7) === statement.fromMonth;
    const input = {
      effectiveFromMonth: statement.fromMonth, amount: statement.amount, currency: statement.currency,
      inclusiveOfAllowances: statement.allInclusive === "yes" ? true : statement.allInclusive === "no" ? false : null,
      source: {
        type: entry.type, documentName: entry.description || entry.reference, reference: entry.reference, issueDate: entry.issueDate, documentDate: entry.issueDate,
        effectiveDate: sameMonth ? entry.effectiveDate : "", signedStatus: entry.signedStatus, signedOn: entry.signedOn || "", note: "Prepared from the salary document register. HR must confirm it.",
        ...(entry.personnelDocumentId ? { personnelDocumentId: entry.personnelDocumentId } : {}),
      },
    };
    return create(employeeId, input, user, { preparedFromDocument: true, sourceDocumentId: entry.id });
  };

  /**
   * Can payroll use this employee's salary in this month? Read-only: it calls `resolve` unchanged and
   * then applies, in order, the withdrawn-term guard (Reading 1), the currency check, the all-inclusive
   * check (D8c) and the mid-month check. It never picks a salary: a candidate, a missing, disputed or
   * withdrawn salary gives blockers and no amount. Every blocker found is returned, in order.
   * The payroll mapping is basicSalary = the amount, allowance = 0, incentive = 0, so an allowance is never counted twice.
   */
  const payrollEligibility = async (employeeId, month) => {
    const resolved = await resolve(employeeId, month);
    const own = await termsOf(employeeId);
    const blockers = [];
    const block = (code, extra = {}) => blockers.push({ code, ...PAYROLL_BLOCKERS[code], ...extra });
    if (RESOLVE_BLOCKER[resolved.status]) block(RESOLVE_BLOCKER[resolved.status]);

    // Reading 1: a withdrawn CONFIRMED term NEWER than the governing term (or with no governing term) that no salary
    // replaces blocks payroll from its month; a withdrawn term older than the governing term never does. A candidate
    // that HR withdrew before confirming it was never a salary, so it has no effect on payroll at all.
    const governing = own.filter((term) => term.status !== "withdrawn" && term.effectiveFromMonth <= month).at(-1);
    const orphaned = own.filter((term) => term.status === "withdrawn" && term.confirmedAt && term.effectiveFromMonth <= month && (!governing || term.effectiveFromMonth > governing.effectiveFromMonth));
    if (orphaned.length) block("SALARY_WITHDRAWN", { months: orphaned.map((term) => term.effectiveFromMonth) });

    // Part 2 (3A.3.2): documents and contracts against the term, and the term against the authoritative amount.
    let basis = null;
    let midMonth = null;
    if (resolved.term && ["confirmed", "discrepancy"].includes(resolved.status)) {
      const governingTerm = own.find((item) => item.id === resolved.term.id);
      const [contracts, documents] = await Promise.all([contractsOf(employeeId), documentsOf(employeeId)]);
      const found = discrepancyFor({ term: governingTerm, contracts, documents, month });
      if (found.conflict && found.resolution !== "current") {
        block("SALARY_DISCREPANCY_UNRESOLVED", { reasons: found.reasons, resolution: found.resolution, documentReasons: found.applicable.reasons, documents: found.applicable.candidates });
      } else if (found.authoritative && disagrees(found.authoritative, governingTerm)) {
        block("SALARY_TERM_AMOUNT_MISMATCH", { authoritativeAmount: found.authoritative.amount, authoritativeCurrency: found.authoritative.currency, termAmount: governingTerm.amount, termCurrency: governingTerm.currency, method: found.authoritative.method });
      }
      basis = found.authoritative ? { method: found.authoritative.method, amount: found.authoritative.amount, currency: found.authoritative.currency, document: found.authoritative.document } : { method: "salaryTerm", amount: governingTerm.amount, currency: governingTerm.currency, document: { type: governingTerm.source?.type, reference: governingTerm.source?.reference || governingTerm.source?.documentName } };
      // An applicable document (by the rule, or the register document HR selected) that takes effect partway through
      // this month is a part-month salary: not calculated.
      const selectedId = found.conflict && found.resolution === "current" ? found.authoritative.document?.documentId : "";
      const documentDate = (found.conflict ? documents.find((item) => item.id === selectedId) : found.applicable.document)?.effectiveDate || "";
      if (documentDate && documentDate.slice(0, 7) === month && documentDate !== `${month}-01`) midMonth = documentDate;
    }

    if (resolved.status === "confirmed") {
      const term = own.find((item) => item.id === resolved.term.id);
      if (!/^[A-Z]{3}$/.test(String(term.currency || ""))) block("SALARY_CURRENCY_UNUSABLE");
      if (term.inclusiveOfAllowances === false) block("ALLOWANCES_NOT_ALL_INCLUSIVE");
      else if (term.inclusiveOfAllowances !== true) block("SALARY_BREAKDOWN_UNCLEAR");
      const effectiveDate = effectiveDateOf(term);
      if (term.effectiveFromMonth === month && effectiveDate !== `${month}-01`) block("SALARY_CHANGE_MID_MONTH", { effectiveDate });
      else if (midMonth) block("SALARY_CHANGE_MID_MONTH", { effectiveDate: midMonth, document: true });
    }
    const usable = blockers.length === 0 && resolved.status === "confirmed";
    // For the payslip's information only: the last confirmed salary, before the one in use, with another amount.
    const previous = usable ? own.filter((term) => term.status === "confirmed" && term.effectiveFromMonth < resolved.term.effectiveFromMonth
      && term.currency === resolved.currency && Number(term.amount) !== Number(resolved.amount)).at(-1) : null;
    return {
      employeeId, month, ok: usable, status: usable ? "eligible" : "blocked", resolveStatus: resolved.status, blockers,
      salary: usable ? { termId: resolved.term.id, termVersion: resolved.term.version, effectiveFromMonth: resolved.term.effectiveFromMonth, amount: resolved.amount, currency: resolved.currency,
        basicSalary: resolved.amount, allowance: 0, incentive: 0, documentBasis: basis, ...(previous ? { previousAmount: previous.amount } : {}) } : null,
    };
  };

  // A change to which salary applies marks the saved, unpaid system months from then on for review.
  const thenReviewPayroll = (change) => async (...args) => {
    const result = await change(...args);
    if (result?.employeeId && result.effectiveFromMonth) {
      const from = result.effectiveFromMonth > CUTOVER_MONTH ? result.effectiveFromMonth : CUTOVER_MONTH;
      await flagPayrollReview(database, { employeeId: result.employeeId, from, kind: "salary", by: actor(args.at(-1)) });
    }
    return result;
  };

  return {
    listForEmployee, create, update, resolve, prepareFromDocument, payrollEligibility,
    confirm: thenReviewPayroll(confirm), reconfirm: thenReviewPayroll(reconfirm), withdraw: thenReviewPayroll(withdraw), resolveDiscrepancy: thenReviewPayroll(resolveDiscrepancy),
  };
};
