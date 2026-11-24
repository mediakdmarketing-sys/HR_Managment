// The salary document register (3A.3.2, D26). One entry per salary document and employee, as HR describes it:
// type, reference, issue and effective dates, signed status (with the signing date apart), validity, whether
// HR confirmed it belongs to this employee, its relationship to other documents, and its salary lines.
// Only REFERENCES are stored, never files. Saved employment contracts are never edited: an entry may point
// at one (`contractId`) and the contract's own record is only read.
//
// Every change (create, edit, supersede, withdraw) is written to `salaryAuditLog` in the same transaction with the
// applicable document and amount before and after, the dates, HR identity, time and the reason. The register never
// changes a Salary Term, a payroll record or a contract: a newer document leads to a CANDIDATE term that HR confirms.
import { isValidMonth } from "../utils/payrollPeriod.js";
import { officialToday } from "../utils/officialTime.js";
import { requireEvidenceDocument } from "../utils/evidenceDocument.js";
import {
  ALL_INCLUSIVE_VALUES, DOCUMENTS_COLLECTION, DOCUMENT_TYPES, RELATIONSHIPS, SIGNED_STATUSES, applicableDocument, toCents,
} from "../utils/salaryDocumentPriority.js";
import { AUDIT_COLLECTION, MIN_NOTE_LENGTH, parseMoney } from "./salaryTermService.js";

const EMPLOYEES = "employees";
const CONTRACT_COLLECTIONS = ["employmentContracts", "contractRenewals"];
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_LINES = 20;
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

const FIELDS = ["type", "description", "reference", "issueDate", "effectiveDate", "endDate", "signedStatus", "signedOn", "validity", "identityConfirmed", "contractId", "relationship", "salaryLines", "personnelDocumentId"];

/** Validates one register entry as HR typed it. Nothing is guessed: an unknown issue date stays empty and goes to HR review. */
export const cleanDocumentInput = (input, { today = officialToday() } = {}) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw failure(400, "Document details are required");
  const unknown = Object.keys(input).filter((key) => !FIELDS.includes(key) && key !== "version");
  if (unknown.length) throw failure(400, `Unknown document field: ${unknown[0]}`);
  if (!DOCUMENT_TYPES.includes(input.type)) throw failure(400, "Choose the type of document: Offer Letter, Employee Agreement, Employment Agreement, Employment Contract, later signed amendment or other");
  const description = text(input.description, 500, "Description");
  if (input.type === "other" && !description) throw failure(400, "Describe what this document is");
  const reference = text(input.reference, 200, "Reference");
  if (!reference) throw failure(400, "Enter the reference of the document (its number or title) so it can be found again");
  const dates = {};
  for (const [field, label] of [["issueDate", "Issue date"], ["effectiveDate", "Effective date"], ["endDate", "End date"], ["signedOn", "Signed date"]]) {
    dates[field] = text(input[field], 10, label);
    if (dates[field] && !validDate(dates[field])) throw failure(400, `${label} must be a valid date`);
  }
  if (dates.issueDate > today && dates.issueDate) throw failure(400, "The issue date cannot be in the future");
  if (dates.signedOn > today) throw failure(400, "The signed date cannot be in the future");
  if (!SIGNED_STATUSES.includes(input.signedStatus)) throw failure(400, "Say whether the document is signed, accepted, unsigned or unclear");
  if (dates.signedOn && ["unsigned", "unclear"].includes(input.signedStatus)) throw failure(400, "A document marked unsigned or unclear cannot have a signed date");
  if (dates.effectiveDate && dates.endDate && dates.endDate < dates.effectiveDate) throw failure(400, "The end date cannot be before the effective date");
  const validity = input.validity ?? "valid";
  if (!["valid", "unclear"].includes(validity)) throw failure(400, "Validity is valid or unclear here; use Supersede or Withdraw to retire a document");
  if (typeof (input.identityConfirmed ?? false) !== "boolean") throw failure(400, "State whether HR confirmed this document belongs to the employee");
  const contractId = input.contractId == null || input.contractId === "" ? "" : String(input.contractId);
  if (contractId && !ID.test(contractId)) throw failure(400, "The linked contract is not valid");

  const relationship = input.relationship ?? { kind: "standalone" };
  if (typeof relationship !== "object" || Array.isArray(relationship) || !RELATIONSHIPS.includes(relationship.kind)) throw failure(400, "Say how this document relates to others: supersedes, amends, stands alone or unclear");
  const relatedId = relationship.documentId ? String(relationship.documentId) : "";
  if (["supersedes", "amends"].includes(relationship.kind) && !ID.test(relatedId)) throw failure(400, "Choose the document this one supersedes or amends");
  if (!["supersedes", "amends"].includes(relationship.kind) && relatedId) throw failure(400, "Only a document that supersedes or amends another names it");

  if (!Array.isArray(input.salaryLines) || !input.salaryLines.length) throw failure(400, "Add at least one salary line (the first month and the amount)");
  if (input.salaryLines.length > MAX_LINES) throw failure(400, `A document can have at most ${MAX_LINES} salary lines`);
  const salaryLines = input.salaryLines.map((line, index) => {
    const position = `Salary line ${index + 1}`;
    if (!line || typeof line !== "object" || Array.isArray(line)) throw failure(400, `${position} is not valid`);
    const unknownLineField = Object.keys(line).find((key) => !["fromMonth", "toMonth", "amount", "currency", "allInclusive"].includes(key));
    if (unknownLineField) throw failure(400, `${position}: unknown field ${unknownLineField}`);
    if (!isValidMonth(line.fromMonth)) throw failure(400, `${position}: choose the first month as YYYY-MM`);
    const toMonth = line.toMonth ? String(line.toMonth) : "";
    if (toMonth && (!isValidMonth(toMonth) || toMonth < line.fromMonth)) throw failure(400, `${position}: the last month must be a month on or after the first month`);
    const amount = parseMoney(line.amount);
    if (amount === null || amount <= 0 || amount > 100_000_000) throw failure(400, `${position}: the salary must be a positive amount with at most two decimals`);
    const currency = String(line.currency ?? "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw failure(400, `${position}: the currency must be a 3-letter code such as LKR`);
    const allInclusive = line.allInclusive ?? "unknown";
    if (!ALL_INCLUSIVE_VALUES.includes(allInclusive)) throw failure(400, `${position}: say whether the amount includes all allowances (yes, no or unknown)`);
    return { fromMonth: line.fromMonth, ...(toMonth ? { toMonth } : {}), amount, currency, allInclusive };
  });
  // Two lines of one document may not state different amounts for the same month.
  for (const [i, a] of salaryLines.entries()) {
    for (const b of salaryLines.slice(i + 1)) {
      const overlap = a.fromMonth <= (b.toMonth || "9999-12") && b.fromMonth <= (a.toMonth || "9999-12");
      if (overlap && (toCents(a.amount) !== toCents(b.amount) || a.currency !== b.currency)) throw failure(400, "Two salary lines of one document state different amounts for the same month");
    }
  }
  const personnelDocumentId = text(input.personnelDocumentId, 128, "Source document");
  return {
    ...(personnelDocumentId ? { personnelDocumentId } : {}),
    type: input.type, description, reference, ...dates, signedStatus: input.signedStatus, validity,
    identityConfirmed: input.identityConfirmed === true, contractId,
    relationship: { kind: relationship.kind, ...(relatedId ? { documentId: relatedId } : {}) }, salaryLines,
  };
};

export const createSalaryDocumentService = ({ database, now = () => new Date().toISOString() }) => {
  const documents = () => database.collection(DOCUMENTS_COLLECTION);
  const actor = (user) => user?.name || user?.email || "HR";
  const shape = (doc) => ({ id: doc.id, ...doc.data() });
  const clean = (value) => JSON.parse(JSON.stringify(value));

  const requireEmployee = async (employeeId) => {
    if (typeof employeeId !== "string" || !ID.test(employeeId)) throw failure(400, "Choose an employee");
    const employee = await database.collection(EMPLOYEES).doc(employeeId).get();
    if (!employee.exists) throw failure(404, "The employee was not found");
  };
  const documentsOf = async (employeeId) => {
    const snapshot = await documents().where("employeeId", "==", employeeId).get();
    return snapshot.docs.map(shape).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id));
  };
  const requireId = (id) => { if (typeof id !== "string" || !ID.test(id)) throw failure(404, "The salary document was not found"); };

  // The first month any line starts: the month whose applicable document is reported in the audit entry.
  const monthOf = (document) => document.salaryLines.map((line) => line.fromMonth).sort()[0];
  const applicableSummary = (list, month) => {
    const result = applicableDocument(list, month);
    return { month, outcome: result.outcome, documentId: result.document?.documentId ?? null, reference: result.document?.reference ?? null, amount: result.amount ?? null, currency: result.currency ?? null };
  };
  // Previous and new applicable document and amount for the months the changed document covers.
  const impact = (before, after, changedId, months) => {
    const withChange = (list, replacement) => (replacement ? [...list.filter((item) => item.id !== changedId), replacement] : list.filter((item) => item.id !== changedId));
    return [...new Set(months)].sort().map((month) => ({ previous: applicableSummary(before, month), current: applicableSummary(withChange(before, after), month) }));
  };
  const audit = (transaction, entry) => {
    transaction.set(database.collection(AUDIT_COLLECTION).doc(), clean({ ...entry, at: now() }));
  };
  const auditBase = (action, document, extra, user) => ({
    action, employeeId: document.employeeId, documentId: document.id, documentType: document.type, reference: document.reference, issueDate: document.issueDate || null, effectiveDate: document.effectiveDate || null,
    version: document.version, ...extra, by: actor(user),
  });

  const requireRelated = async (employeeId, relationship, selfId) => {
    if (!relationship.documentId) return;
    if (relationship.documentId === selfId) throw failure(400, "A document cannot supersede or amend itself");
    const other = await documents().doc(relationship.documentId).get();
    if (!other.exists || other.data().employeeId !== employeeId) throw failure(400, "The related document was not found for this employee");
  };
  const requireContract = async (employeeId, contractId) => {
    if (!contractId) return;
    const found = await Promise.all(CONTRACT_COLLECTIONS.map((name) => database.collection(name).doc(contractId).get()));
    const data = found.find((snapshot) => snapshot.exists)?.data() || null;
    if (!data || data.partyType !== "employee" || data.partyId !== employeeId) throw failure(400, "The linked contract was not found for this employee");
  };

  const list = async (employeeId, month) => {
    await requireEmployee(employeeId);
    const entries = await documentsOf(employeeId);
    if (month !== undefined && !isValidMonth(month)) throw failure(400, "Choose the month as YYYY-MM");
    return { employeeId, documents: entries, ...(month ? { applicable: applicableDocument(entries, month) } : {}) };
  };

  // Read-only: the applicable document for a month with the reasoning (never reads upload dates, file names or createdAt).
  const applicable = async (employeeId, month) => {
    await requireEmployee(employeeId);
    if (!isValidMonth(month)) throw failure(400, "Choose the month as YYYY-MM");
    return { employeeId, ...applicableDocument(await documentsOf(employeeId), month) };
  };

  const create = async (employeeId, input, user) => {
    await requireEmployee(employeeId);
    const details = cleanDocumentInput(input);
    await requireRelated(employeeId, details.relationship, "");
    await requireContract(employeeId, details.contractId);
    await requireEvidenceDocument(database, employeeId, details.personnelDocumentId);
    const before = await documentsOf(employeeId);
    const ref = documents().doc();
    const timestamp = now();
    const record = {
      employeeId, ...details,
      identityConfirmed: details.identityConfirmed ? { by: actor(user), at: timestamp } : null,
      version: 1, history: [], createdAt: timestamp, createdBy: actor(user), updatedAt: timestamp, updatedBy: actor(user),
    };
    return database.runTransaction(async (transaction) => {
      transaction.set(ref, clean(record));
      audit(transaction, auditBase("salaryDocument.created", { ...record, id: ref.id }, { amounts: record.salaryLines.map((line) => ({ fromMonth: line.fromMonth, amount: line.amount, currency: line.currency })), impact: impact(before, { ...record, id: ref.id }, ref.id, record.salaryLines.map((line) => line.fromMonth)) }, user));
      return { id: ref.id, ...clean(record) };
    });
  };

  const update = async (id, input, user) => {
    requireId(id);
    const details = cleanDocumentInput(input);
    const ref = documents().doc(id);
    const first = await ref.get();
    if (!first.exists) throw failure(404, "The salary document was not found");
    const employeeId = first.data().employeeId;
    await requireRelated(employeeId, details.relationship, id);
    await requireContract(employeeId, details.contractId);
    await requireEvidenceDocument(database, employeeId, details.personnelDocumentId);
    const before = await documentsOf(employeeId);
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw failure(404, "The salary document was not found");
      const current = snapshot.data();
      if (["superseded", "withdrawn"].includes(current.validity)) throw failure(409, `A ${current.validity} document cannot be edited.`);
      if (input.version !== current.version) throw failure(409, "This document was changed by someone else. Close it, reopen it and make your change again.");
      const timestamp = now();
      const { history, ...previous } = current;
      const record = {
        ...current, ...details,
        // HR's identity confirmation is kept while it stays confirmed; withdrawing it clears who and when.
        identityConfirmed: details.identityConfirmed ? (current.identityConfirmed || { by: actor(user), at: timestamp }) : null,
        version: current.version + 1, updatedAt: timestamp, updatedBy: actor(user),
        history: [...(history || []), { version: current.version, action: "edited", at: timestamp, by: actor(user), previous }],
      };
      transaction.set(ref, clean(record));
      const months = [...current.salaryLines, ...record.salaryLines].map((line) => line.fromMonth);
      audit(transaction, auditBase("salaryDocument.edited", { ...record, id }, { previousVersion: current.version, previousAmounts: current.salaryLines.map((line) => ({ fromMonth: line.fromMonth, amount: line.amount, currency: line.currency })), amounts: record.salaryLines.map((line) => ({ fromMonth: line.fromMonth, amount: line.amount, currency: line.currency })), impact: impact(before, { ...record, id }, id, months) }, user));
      return { id, ...clean(record) };
    });
  };

  const retire = (validity, action) => async (id, { version, reason, supersededBy } = {}, user) => {
    requireId(id);
    const why = text(reason, 500, "Reason");
    if (why.length < MIN_NOTE_LENGTH) throw failure(400, "Give a reason of at least 10 characters");
    const ref = documents().doc(id);
    const first = await ref.get();
    if (!first.exists) throw failure(404, "The salary document was not found");
    const employeeId = first.data().employeeId;
    let newer = "";
    if (validity === "superseded") {
      if (typeof supersededBy !== "string" || !ID.test(supersededBy)) throw failure(400, "Choose the newer document that supersedes this one");
      if (supersededBy === id) throw failure(400, "A document cannot supersede itself");
      const other = await documents().doc(supersededBy).get();
      if (!other.exists || other.data().employeeId !== employeeId) throw failure(400, "The newer document was not found for this employee");
      if (["superseded", "withdrawn"].includes(other.data().validity)) throw failure(400, "The newer document is itself superseded or withdrawn");
      newer = supersededBy;
    }
    const before = await documentsOf(employeeId);
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw failure(404, "The salary document was not found");
      const current = snapshot.data();
      if (["superseded", "withdrawn"].includes(current.validity)) throw failure(409, `This document is already ${current.validity}.`);
      if (version !== current.version) throw failure(409, "This document was changed by someone else. Close it, reopen it and try again.");
      const timestamp = now();
      const { history, ...previous } = current;
      const record = {
        ...current, validity, ...(newer ? { supersededBy: newer } : {}), retiredAt: timestamp, retiredBy: actor(user), retirementReason: why,
        version: current.version + 1, updatedAt: timestamp, updatedBy: actor(user),
        history: [...(history || []), { version: current.version, action: validity, at: timestamp, by: actor(user), reason: why, previous }],
      };
      transaction.set(ref, clean(record));
      audit(transaction, auditBase(action, { ...record, id }, { previousValidity: current.validity, newValidity: validity, supersededBy: newer || null, reason: why, impact: impact(before, { ...record, id }, id, current.salaryLines.map((line) => line.fromMonth)) }, user));
      return { id, ...clean(record) };
    });
  };

  return { list, applicable, create, update, supersede: retire("superseded", "salaryDocument.superseded"), withdraw: retire("withdrawn", "salaryDocument.withdrawn"), documentsOf };
};
