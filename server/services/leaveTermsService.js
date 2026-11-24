// Leave terms: what an employee's signed Offer Letter or contract grants as PAID leave, entered and confirmed
// by HR. A record is never edited: a wrong one is withdrawn with a reason and a new one entered, so the
// history stays. Only references to the document are stored, never a file. HR only (enforced by the route).
import { DOCUMENT_TYPES } from "../utils/salaryDocumentPriority.js";
import { datesBetween } from "../utils/leaveDays.js";
import { requireEvidenceDocument } from "../utils/evidenceDocument.js";

export const LEAVE_TERMS_COLLECTION = "leaveTerms";
const AUDIT_COLLECTION = "leaveTermsAuditLog";
const MIN_REASON_LENGTH = 10;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const failure = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const realDate = (value) => datesBetween(value, value).length === 1;
const text = (value, max, label, { required = false } = {}) => {
  const clean = String(value ?? "").trim();
  if (required && !clean) throw failure(400, `${label} is required`);
  if (clean.length > max) throw failure(400, `${label} must be ${max} characters or fewer`);
  return clean;
};

export const cleanLeaveTerms = (input) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw failure(400, "Leave terms are required");
  if (!realDate(input.effectiveFrom)) throw failure(400, "Choose the date the terms start");
  const document = input.document || {};
  if (!DOCUMENT_TYPES.includes(document.type)) throw failure(400, "Choose the signed document these terms come from");
  if (document.issueDate && !realDate(document.issueDate)) throw failure(400, "The document date is not a valid date");
  const months = Number(input.eligibleAfterMonths ?? 0);
  if (!Number.isInteger(months) || months < 0 || months > 24) throw failure(400, "Eligibility must be 0 to 24 completed months");

  const holidays = Array.isArray(input.fixedHolidays) ? input.fixedHolidays : [];
  if (holidays.length > 31) throw failure(400, "Too many holidays");
  const fixedHolidays = holidays.map((item) => {
    const monthDay = String(item?.monthDay ?? "").trim();
    if (!realDate(`2028-${monthDay}`)) throw failure(400, "Each holiday needs a month and day");
    return { name: text(item.name, 80, "Holiday name", { required: true }), monthDay };
  });
  if (new Set(fixedHolidays.map((item) => item.monthDay)).size !== fixedHolidays.length) throw failure(400, "A holiday date is listed twice");

  const leave = Array.isArray(input.paidLeave) ? input.paidLeave : [];
  if (leave.length > 10) throw failure(400, "Too many paid leave types");
  const paidLeave = leave.map((item) => {
    const daysPerYear = Number(item?.daysPerYear);
    if (!Number.isInteger(daysPerYear) || daysPerYear < 1 || daysPerYear > 366) throw failure(400, "Paid days a year must be a whole number from 1 to 366");
    return { leaveType: text(item.leaveType, 80, "Leave type", { required: true }), daysPerYear };
  });
  if (new Set(paidLeave.map((item) => item.leaveType.toLowerCase())).size !== paidLeave.length) throw failure(400, "A leave type is listed twice");

  return {
    effectiveFrom: input.effectiveFrom,
    document: { type: document.type, reference: text(document.reference, 120, "Document reference", { required: true }), issueDate: document.issueDate || "",
      // The uploaded file these were filled from, when HR used one.
      ...(document.personnelDocumentId ? { personnelDocumentId: text(document.personnelDocumentId, 128, "Source document") } : {}) },
    eligibleAfterMonths: months,
    fixedHolidays,
    paidLeave,
    note: text(input.note, 500, "Note"),
  };
};

export const createLeaveTermsService = ({ database, now = () => new Date().toISOString() }) => {
  const collection = () => database.collection(LEAVE_TERMS_COLLECTION);
  const actor = (user) => user?.name || user?.email || "HR";

  const requireEmployee = async (employeeId) => {
    if (!ID.test(String(employeeId || ""))) throw failure(404, "The employee was not found");
    const snapshot = await database.collection("employees").doc(employeeId).get();
    if (!snapshot.exists) throw failure(404, "The employee was not found");
  };

  const list = async (employeeId) => {
    await requireEmployee(employeeId);
    const snapshot = await collection().where("employeeId", "==", employeeId).get();
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || String(b.createdAt).localeCompare(String(a.createdAt)));
  };

  const create = async (employeeId, input, user) => {
    await requireEmployee(employeeId);
    if (input?.confirmed !== true) throw failure(400, "Confirm that you checked these terms against the signed document");
    const details = cleanLeaveTerms(input);
    await requireEvidenceDocument(database, employeeId, details.document.personnelDocumentId);
    const timestamp = now();
    const record = { employeeId, ...details, status: "active", createdAt: timestamp, createdBy: actor(user), version: 1 };
    const ref = collection().doc();
    await database.runTransaction(async (transaction) => {
      transaction.set(ref, record);
      transaction.set(database.collection(AUDIT_COLLECTION).doc(), { action: "leaveTerms.recorded", employeeId, termsId: ref.id, after: details, by: actor(user), at: timestamp });
    });
    return { id: ref.id, ...record };
  };

  const withdraw = async (id, { version, reason } = {}, user) => {
    if (!ID.test(String(id || ""))) throw failure(404, "The leave terms were not found");
    const why = text(reason, 500, "Reason");
    if (why.length < MIN_REASON_LENGTH) throw failure(400, "Give a reason of at least 10 characters");
    const ref = collection().doc(id);
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw failure(404, "The leave terms were not found");
      const current = snapshot.data();
      if (current.status === "withdrawn") throw failure(409, "These terms are already withdrawn.");
      if (version !== current.version) throw failure(409, "These terms were changed by someone else. Reopen them and try again.");
      const timestamp = now();
      const record = { ...current, status: "withdrawn", withdrawnAt: timestamp, withdrawnBy: actor(user), withdrawalReason: why, version: current.version + 1 };
      transaction.set(ref, record);
      transaction.set(database.collection(AUDIT_COLLECTION).doc(), { action: "leaveTerms.withdrawn", employeeId: current.employeeId, termsId: id, reason: why, by: actor(user), at: timestamp });
      return { id, ...record };
    });
  };

  return { list, create, withdraw };
};
