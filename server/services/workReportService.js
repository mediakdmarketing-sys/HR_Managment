/**
 * Work Reports Service
 * One report per employee per month, with the status workflow:
 *   Draft → Submitted → Under Review → Approved | Needs Revision | Rejected
 *
 * A report is sent in by the employee through a private upload link (source "employee", see
 * reportUploadLinkService.js) or added by HR on the employee's profile (source "hr"). Records saved
 * before `source` existed count as HR records. A PDF may be attached; it is stored privately and
 * only ever streamed through the API. Once a report has been handed in, a replaced PDF is kept in
 * `previousFiles`.
 *
 * Collection: workReports
 */
import { randomBytes } from "node:crypto";
import { firestore } from "../config/firebase.js";
import { logAudit } from "./auditService.js";
import { UPLOAD_RULES, validateUpload } from "../utils/fileValidation.js";
import { screenPdfUpload } from "../utils/uploadScreening.js";
import { deleteFromStorage, downloadFromStorage, uploadToStorage } from "../utils/storageUtils.js";

const workReportCollection = firestore.collection("workReports");

export const WORK_REPORT_STATUSES = [
  "Draft",
  "Submitted",
  "Under Review",
  "Approved",
  "Needs Revision",
  "Rejected",
];

const EDITABLE = ["Draft", "Needs Revision"];
const TEXT_FIELDS = ["summary", "tasksCompleted", "projectsWorkedOn", "challengesFaced", "goalsNextMonth"];
const MAX_TEXT = 5000;
const MAX_COMMENT = 2000;
const MAX_HOURS = 744; // the hours in a 31-day month

const httpError = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const invalid = (message) => httpError(400, message);
const notFound = () => httpError(404, "Work report not found.");
const byEmployee = (report) => report.source === "employee";

// Checks only the report fields that were sent.
const checkContent = (data) => {
  for (const field of TEXT_FIELDS) {
    const value = data[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string") throw invalid(`${field} must be text.`);
    if (value.length > MAX_TEXT) throw invalid(`${field} must be ${MAX_TEXT} characters or fewer.`);
  }
  const hours = data.hoursWorked;
  if (hours !== undefined && hours !== null && hours !== "" && !(Number.isFinite(Number(hours)) && Number(hours) >= 0 && Number(hours) <= MAX_HOURS)) {
    throw invalid(`Hours worked must be a number from 0 to ${MAX_HOURS}.`);
  }
};

/** What a browser may see: everything except where the files are stored. */
export const publicReport = ({ storagePath, previousFiles = [], ...report }) => ({
  ...report,
  hasFile: Boolean(storagePath),
  previousVersions: previousFiles.map(({ fileName, fileUploadedAt, replacedAt }) => ({ fileName, fileUploadedAt, replacedAt })),
});

const checkFile = (file) => validateUpload(
  { fileName: file?.fileName, contentType: file?.fileType, base64: file?.fileBase64 },
  UPLOAD_RULES.workReport,
);

// There is no database fallback: if Storage is unavailable nothing is saved and the user is told.
const storeFile = async (employeeId, reportId, checked) => {
  await screenPdfUpload(checked.bytes);
  // The random part keeps two uploads at the same moment from sharing (and removing) one file.
  const storagePath = `employees/${employeeId}/documents/work-reports/${reportId}-${Date.now()}-${randomBytes(4).toString("hex")}.pdf`;
  try {
    await uploadToStorage(checked.bytes, storagePath, checked.contentType);
  } catch (error) {
    console.error("Work report file could not be stored:", error.code || "error");
    throw httpError(503, "The file could not be stored. Nothing was saved; please try again.", "STORAGE_FAILED");
  }
  return { storagePath, fileName: checked.safeName, fileSize: checked.bytes.length, fileUploadedAt: new Date().toISOString() };
};

const discardFile = async (storagePath) => {
  if (!storagePath) return;
  try {
    await deleteFromStorage(storagePath);
  } catch (error) {
    console.error("An unused work report file could not be removed:", error.code || "error");
  }
};

// Report ids are made of letters, digits, "_" and "-". Anything else (a "/" or "..", say) cannot be a
// report and must not reach the database, which would answer with an error (QA W-4).
const REPORT_ID = /^[A-Za-z0-9_-]{1,200}$/;
const validId = (id) => REPORT_ID.test(String(id ?? ""));

const load = async (id) => {
  if (!validId(id)) throw notFound();
  const ref = workReportCollection.doc(String(id));
  const snapshot = await ref.get();
  if (!snapshot.exists) throw notFound();
  return { ref, current: { id: snapshot.id, ...snapshot.data() } };
};

const newestFirst = (a, b) => (b.year - a.year) || (b.month - a.month);

// "pending": everything waiting for a reviewer, across all employees.
const PENDING_REVIEW = ["Submitted", "Under Review"];

export const listWorkReportsService = async ({ employeeId, month, year, status } = {}) => {
  let query = workReportCollection;
  if (employeeId) query = query.where("employeeId", "==", employeeId);
  if (month) query = query.where("month", "==", Number(month));
  if (year) query = query.where("year", "==", Number(year));
  const wanted = status === "pending" ? PENDING_REVIEW : status ? [status] : [null];
  if (status && !wanted.every((item) => WORK_REPORT_STATUSES.includes(item))) throw invalid("Choose a valid report status.");
  const snapshots = await Promise.all(wanted.map((item) => (item ? query.where("status", "==", item) : query).get()));
  return snapshots.flatMap((snapshot) => snapshot.docs.map((d) => ({ id: d.id, ...d.data() }))).sort(newestFirst);
};

/** What HR and management see: only what has been handed in, plus HR's own drafts. */
export const listForManagement = async (filters) => (await listWorkReportsService(filters))
  .filter((report) => !(byEmployee(report) && report.status === "Draft"));

export const getWorkReportService = async (id) => {
  if (!validId(id)) return null;
  const snap = await workReportCollection.doc(id).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
};

const FUTURE_TOLERANCE_MS = 14 * 3600 * 1000; // the furthest time zone ahead of UTC

export const checkPeriod = (month, year, now = new Date()) => {
  if (!Number.isInteger(Number(month)) || month < 1 || month > 12 || !Number.isInteger(Number(year)) || year < 2000 || year > 2100) {
    throw invalid("Choose a valid month and year.");
  }
  // A report describes work that has been done: a month that has not started anywhere yet is refused (QA W-2).
  const today = new Date(now.getTime() + FUTURE_TOLERANCE_MS);
  if (Number(year) * 12 + Number(month) > today.getUTCFullYear() * 12 + today.getUTCMonth() + 1) {
    throw invalid("A work report cannot be made for a month that has not started yet.");
  }
};

/** The one report an employee has for a month, or null. Older records have ids of their own. */
export const findForPeriod = async (employeeId, month, year) => {
  const snapshot = await workReportCollection
    .where("employeeId", "==", employeeId)
    .where("month", "==", Number(month))
    .where("year", "==", Number(year))
    .get();
  return snapshot.empty ? null : { id: snapshot.docs[0].id, ...snapshot.docs[0].data() };
};

export const createWorkReportService = async ({
  employeeId,
  employeeName,
  month,
  year,
  summary,
  tasksCompleted,
  projectsWorkedOn,
  challengesFaced,
  goalsNextMonth,
  hoursWorked,
  createdBy,
  source = "hr",
  file,
  submitted = false,
}) => {
  if (!employeeId || !month || !year) {
    throw invalid("employeeId, month, and year are required.");
  }
  checkPeriod(month, year);
  checkContent({ summary, tasksCompleted, projectsWorkedOn, challengesFaced, goalsNextMonth, hoursWorked });
  const checked = file ? checkFile(file) : null;
  // A report cannot be handed in empty (QA W-2). An empty draft may be saved, but submitting it is refused.
  const hasContent = [summary, tasksCompleted, projectsWorkedOn, challengesFaced, goalsNextMonth].some((text) => String(text || "").trim())
    || (hoursWorked !== undefined && hoursWorked !== null && hoursWorked !== "");
  if (submitted && !hasContent && !checked) throw invalid("Add a summary or other details, or attach a PDF, before submitting this report.");

  const duplicate = () => httpError(409, `A work report for ${month}/${year} already exists for this employee.`);
  if (await findForPeriod(employeeId, month, year)) throw duplicate();

  // The id is fixed by employee and month, so two saves at the same moment cannot both succeed.
  const id = `${employeeId}_${Number(year)}-${String(Number(month)).padStart(2, "0")}`;
  const stored = checked ? await storeFile(employeeId, id, checked) : {};
  const timestamp = new Date().toISOString();
  const data = {
    employeeId,
    employeeName: employeeName || "",
    month: Number(month),
    year: Number(year),
    summary: summary || "",
    tasksCompleted: tasksCompleted || "",
    projectsWorkedOn: projectsWorkedOn || "",
    challengesFaced: challengesFaced || "",
    goalsNextMonth: goalsNextMonth || "",
    hoursWorked: hoursWorked ? Number(hoursWorked) : null,
    source,
    status: submitted ? "Submitted" : "Draft",
    createdBy: createdBy || "HR Administrator",
    createdAt: timestamp,
    updatedAt: timestamp,
    submittedAt: submitted ? timestamp : null,
    reviewedBy: null,
    reviewedAt: null,
    reviewComments: null,
    ...stored,
  };

  try {
    await workReportCollection.doc(id).create(data);
  } catch (error) {
    await discardFile(stored.storagePath);
    if (error.code === 6 || error.code === "already-exists") throw duplicate();
    throw error;
  }
  return { id, ...data };
};

// A file that was part of a handed-in report is kept when another one takes its place.
const keptFiles = (report) => (report.submittedAt && report.storagePath
  ? [...(report.previousFiles || []), {
    storagePath: report.storagePath,
    fileName: report.fileName || null,
    fileUploadedAt: report.fileUploadedAt || null,
    replacedAt: new Date().toISOString(),
  }]
  : null);

// An employee's own words are never rewritten by HR. After corrections were requested, HR may put
// the corrected PDF on file for them (the earlier one is kept).
const assertHrMayChange = (report) => {
  if (byEmployee(report) && report.status !== "Needs Revision") {
    throw httpError(403, "This report was submitted by the employee. Request corrections before replacing its file.");
  }
};

export const updateWorkReportService = async (id, updates, performedBy) => {
  const { ref, current } = await load(id);
  assertHrMayChange(current);
  if (!EDITABLE.includes(current.status)) {
    throw invalid("Only Draft reports, or reports sent back for correction, can be edited.");
  }
  const allowed = byEmployee(current) ? [] : [...TEXT_FIELDS, "hoursWorked"];
  const patch = {};
  for (const key of allowed) {
    if (key in updates) patch[key] = updates[key];
  }
  checkContent(patch);
  const file = updates.file ? checkFile(updates.file) : null;
  if (byEmployee(current) && !file) throw invalid("Choose the corrected PDF. The employee's own text is not changed.");
  const hasFile = Boolean(file || current.storagePath);
  if ("summary" in patch && !String(patch.summary || "").trim() && !hasFile) throw invalid("Add a summary or attach a PDF.");
  const kept = file ? keptFiles(current) : null;
  if (file) Object.assign(patch, await storeFile(current.employeeId, current.id, file), kept ? { previousFiles: kept } : {});
  if (file && byEmployee(current)) patch.fileAddedBy = performedBy;
  patch.updatedAt = new Date().toISOString();
  try {
    await ref.update(patch);
  } catch (error) {
    if (file) await discardFile(patch.storagePath);
    throw error;
  }
  if (file && !kept) await discardFile(current.storagePath);
  if (file && current.submittedAt) {
    await logAudit({ action: "WORK_REPORT_FILE_REPLACED", employeeId: current.employeeId, performedBy, details: { reportId: id } });
  }
  return { ...current, ...patch };
};

/** The employee's corrected (or first) file for a record that is waiting for one. */
export const resubmitByEmployee = async (id, { note, file }) => {
  const checked = checkFile(file);
  checkContent({ summary: note });
  const { ref, current } = await load(id);
  const stored = await storeFile(current.employeeId, current.id, checked);
  try {
    return await firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const latest = snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null;
      if (!latest || !byEmployee(latest) || !EDITABLE.includes(latest.status)) {
        throw httpError(409, "A report for this month has already been submitted.");
      }
      const timestamp = new Date().toISOString();
      const kept = keptFiles(latest);
      const patch = {
        ...stored,
        ...(kept ? { previousFiles: kept } : {}),
        ...(String(note || "").trim() ? { summary: note } : {}),
        fileAddedBy: null,
        status: "Submitted",
        submittedAt: timestamp,
        updatedAt: timestamp,
      };
      transaction.update(ref, patch);
      return { ...latest, ...patch };
    });
  } catch (error) {
    await discardFile(stored.storagePath);
    throw error;
  }
};

export const submitWorkReportService = async (id, performedBy) => {
  const { ref, current } = await load(id);
  assertHrMayChange(current);
  if (!EDITABLE.includes(current.status)) {
    throw invalid("Only Draft reports, or reports sent back for correction, can be submitted.");
  }
  if (!String(current.summary || "").trim() && !current.storagePath) throw invalid("Add a summary or attach a PDF before submitting this report.");
  const timestamp = new Date().toISOString();
  await ref.update({ status: "Submitted", submittedAt: timestamp, updatedAt: timestamp });
  await logAudit({ action: "WORK_REPORT_SUBMITTED", employeeId: current.employeeId, performedBy, details: { reportId: id } });
  return { ...current, status: "Submitted", submittedAt: timestamp };
};

export const reviewWorkReportService = async (id, { status, reviewComments }, reviewedBy, { reviewerEmployeeId = null } = {}) => {
  if (!["Approved", "Needs Revision", "Under Review", "Rejected"].includes(status)) {
    throw invalid("Invalid review status.");
  }
  const { ref, current } = await load(id);
  // Only a report that has been handed in can be reviewed; a rejected one can only be reopened.
  // Approval is final.
  const reopening = current.status === "Rejected" && status === "Needs Revision";
  if (!reopening && !["Submitted", "Under Review"].includes(current.status)) {
    throw invalid("Only a submitted report can be reviewed.");
  }
  if (reviewerEmployeeId && reviewerEmployeeId === current.employeeId) {
    throw httpError(403, "You cannot review your own report.");
  }
  // The employee must be told why a report is rejected or what to correct (QA W-3). Reopening a
  // rejected report needs no new reason: the earlier one is on file.
  const needsReason = ["Rejected", "Needs Revision"].includes(status) && !reopening;
  if (needsReason && !(typeof reviewComments === "string" && reviewComments.trim())) {
    throw invalid(status === "Rejected" ? "Give a reason for rejecting this report." : "Say what needs to be corrected.");
  }
  if (reviewComments !== undefined && reviewComments !== null && (typeof reviewComments !== "string" || reviewComments.length > MAX_COMMENT)) {
    throw invalid(`Review comments must be text of ${MAX_COMMENT} characters or fewer.`);
  }
  const patch = {
    status,
    reviewComments: (typeof reviewComments === "string" && reviewComments.trim()) || (reopening ? current.reviewComments : null) || null,
    reviewedBy,
    reviewedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await ref.update(patch);
  await logAudit({ action: `WORK_REPORT_${status.toUpperCase().replace(" ", "_")}`, employeeId: current.employeeId, performedBy: reviewedBy, details: { reportId: id, previousStatus: current.status, status, reviewComments: reviewComments || null } });
  return { ...current, ...patch };
};

/** The attached PDF (or an earlier version of it) of a report the caller may see. */
export const readWorkReportFile = async (report, requestedBy, { version } = {}) => {
  const earlier = version === undefined ? null : report?.previousFiles?.[Number(version)];
  const source = version === undefined ? report : earlier;
  if (!source?.storagePath) return null;
  let bytes;
  try {
    bytes = await downloadFromStorage(source.storagePath);
  } catch (error) {
    console.error("Work report file could not be read:", error.code || "error");
    if (error.code === 404) throw httpError(404, "The file for this report is missing.");
    throw httpError(503, "The file could not be read. Please try again.", "STORAGE_FAILED");
  }
  await logAudit({ action: "WORK_REPORT_DOWNLOADED", employeeId: report.employeeId, performedBy: requestedBy, details: { reportId: report.id, ...(earlier ? { version: Number(version) } : {}) } });
  return { bytes, fileName: source.fileName };
};

export const deleteWorkReportService = async (id, performedBy) => {
  const { ref, current } = await load(id);
  // Anything that was ever handed in stays on file.
  if (current.status !== "Draft" || current.submittedAt || byEmployee(current)) {
    throw invalid("Only Draft reports can be deleted.");
  }
  await ref.delete();
  await discardFile(current.storagePath);
  await logAudit({ action: "WORK_REPORT_DELETED", employeeId: current.employeeId, performedBy, details: { reportId: id } });
  return true;
};
