/**
 * Private upload links for monthly work reports. HR makes a link for one employee and one month;
 * the employee opens it and uploads a PDF without any HRMS account.
 *
 * - The token is 32 random bytes. Only its SHA-256 hash is stored, so a link cannot be read back
 *   from the database and is shown to HR just once.
 * - There is one link record per employee and month: making a new link turns the old one off.
 * - A link expires, can be turned off, works only while the employee is Active, and shows nothing
 *   but the name, the month and whether a report is still wanted.
 *
 * Collection: reportUploadLinks
 */
import { createHash, randomBytes } from "node:crypto";
import { firestore } from "../config/firebase.js";
import { appLinkBase } from "../config/origins.js";
import { logAudit } from "./auditService.js";
import { isMailConfigured, sendReportLinkMail } from "./mailService.js";
import { notifyReviewers } from "./workReportNotices.js";
import { checkPeriod, createWorkReportService, findForPeriod, resubmitByEmployee } from "./workReportService.js";

const linkCollection = firestore.collection("reportUploadLinks");
const employeeCollection = firestore.collection("employees");

export const DEFAULT_LINK_DAYS = 14;
export const MAX_LINK_DAYS = 60;
// A link whose uploads keep being refused stops working; HR makes a new one.
export const MAX_REFUSED_UPLOADS = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const EMPLOYEE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WAITING = ["Draft", "Needs Revision"];

const httpError = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
// One answer for every reason a link does not work, so it says nothing about why.
const deadLink = () => httpError(404, "This upload link is not valid or has expired. Please ask HR for a new one.", "LINK_INVALID");
const alreadySubmitted = () => httpError(409, "A report for this month has already been submitted.");

const hashOf = (token) => createHash("sha256").update(token).digest("hex");
const periodText = (month, year) => `${MONTHS[month - 1]} ${year}`;
const stateOf = (link, now) => {
  if (link.revokedAt) return "revoked";
  if ((link.refusedUploads || 0) >= MAX_REFUSED_UPLOADS) return "blocked";
  return Date.parse(link.expiresAt) > now ? "active" : "expired";
};
const publicLink = ({ tokenHash: _hidden, ...link }, now = Date.now()) => ({ ...link, state: stateOf(link, now) });

/** What an upload link is still good for, given the month's report. */
const wantedState = (report) => {
  if (!report) return "open";
  if (report.source !== "employee") return "on_file";
  if (!WAITING.includes(report.status)) return "submitted";
  return report.status === "Needs Revision" ? "correction" : "open";
};

const activeEmployee = async (employeeId) => {
  if (!EMPLOYEE_ID.test(employeeId)) return null;
  const snapshot = await employeeCollection.doc(employeeId).get();
  return snapshot.exists && snapshot.data().status === "Active" ? { ...snapshot.data(), id: employeeId } : null;
};

export const createUploadLink = async ({ employeeId, month, year, days = DEFAULT_LINK_DAYS, sendEmail = false, createdBy, origin, now = Date.now() }) => {
  checkPeriod(month, year);
  const lifetime = Number(days);
  if (!Number.isInteger(lifetime) || lifetime < 1 || lifetime > MAX_LINK_DAYS) {
    throw httpError(400, `A link can last from 1 to ${MAX_LINK_DAYS} days.`);
  }
  const employee = await activeEmployee(employeeId);
  if (!employee) throw httpError(404, "Only an active employee can be sent an upload link.");
  const report = await findForPeriod(employeeId, month, year);
  if (!["open", "correction"].includes(wantedState(report))) {
    throw httpError(409, "A report for this month is already on file. Request corrections on it first if a new one is needed.");
  }
  const base = appLinkBase(origin);
  if (!base) throw httpError(409, "The app's web address (APP_URL) is not configured on the server, so a link cannot be made.");

  const token = randomBytes(32).toString("base64url");
  const id = `${employeeId}_${Number(year)}-${String(Number(month)).padStart(2, "0")}`;
  const record = {
    employeeId,
    month: Number(month),
    year: Number(year),
    tokenHash: hashOf(token),
    createdBy: createdBy || "HR",
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + lifetime * DAY_MS).toISOString(),
    revokedAt: null,
    submittedAt: null,
  };
  await linkCollection.doc(id).set(record);
  await logAudit({ action: "WORK_REPORT_LINK_CREATED", employeeId, performedBy: createdBy, details: { month: record.month, year: record.year, expiresAt: record.expiresAt } });

  // In the fragment, so the token is never sent to a web server or written to its logs.
  const link = `${base}/report-upload#t=${token}`;
  let emailed = false;
  let message = "Copy the link and send it to the employee. It is shown only now.";
  if (sendEmail) {
    if (!employee.email) message = "This employee has no email address. Copy the link and send it yourself; it is shown only now.";
    else if (!(await isMailConfigured())) message = "Email is not configured on the server. Copy the link and send it yourself; it is shown only now.";
    else {
      try {
        await sendReportLinkMail({ to: employee.email, name: employee.name, link, period: periodText(record.month, record.year), expires: record.expiresAt.slice(0, 10) });
        emailed = true;
        message = `The link was emailed to ${employee.email}.`;
      } catch (error) {
        console.error("Work report link email failed:", error.code || "error");
        message = "The email could not be sent. Copy the link and send it yourself; it is shown only now.";
      }
    }
  }
  return { ...publicLink({ id, ...record }, now), link, emailed, message };
};

export const listUploadLinks = async ({ employeeId, now = Date.now() }) => {
  if (!EMPLOYEE_ID.test(employeeId)) throw httpError(400, "Choose an employee.");
  const snapshot = await linkCollection.where("employeeId", "==", employeeId).get();
  return snapshot.docs
    .map((doc) => publicLink({ id: doc.id, ...doc.data() }, now))
    .sort((a, b) => (b.year - a.year) || (b.month - a.month));
};

export const revokeUploadLink = async (id, performedBy) => {
  const ref = linkCollection.doc(String(id));
  const snapshot = await ref.get();
  if (!snapshot.exists) throw httpError(404, "Upload link not found.");
  const revokedAt = snapshot.data().revokedAt || new Date().toISOString();
  await ref.update({ revokedAt });
  await logAudit({ action: "WORK_REPORT_LINK_REVOKED", employeeId: snapshot.data().employeeId, performedBy, details: { month: snapshot.data().month, year: snapshot.data().year } });
  return publicLink({ id: snapshot.id, ...snapshot.data(), revokedAt });
};

const resolveToken = async (token, now) => {
  if (typeof token !== "string" || !TOKEN.test(token)) throw deadLink();
  const snapshot = await linkCollection.where("tokenHash", "==", hashOf(token)).limit(1).get();
  if (snapshot.empty) throw deadLink();
  const link = { id: snapshot.docs[0].id, ...snapshot.docs[0].data() };
  if (stateOf(link, now) !== "active") throw deadLink();
  const employee = await activeEmployee(link.employeeId);
  if (!employee) throw deadLink();
  return { link, employee };
};

/** What the upload page shows for a link. */
export const checkUploadLink = async (token, { now = Date.now() } = {}) => {
  const { link, employee } = await resolveToken(token, now);
  const report = await findForPeriod(link.employeeId, link.month, link.year);
  const state = wantedState(report);
  return {
    employeeName: employee.name || "",
    month: link.month,
    year: link.year,
    expiresAt: link.expiresAt,
    state,
    // Only what the employee needs to correct their own report.
    ...(state === "correction" ? { reviewComments: report.reviewComments || "" } : {}),
    ...(state === "submitted" ? { submittedAt: report.submittedAt || null } : {}),
  };
};

export const submitThroughLink = async (token, { fileName, fileType, fileBase64, note } = {}, { now = Date.now() } = {}) => {
  const { link, employee } = await resolveToken(token, now);
  const file = { fileName, fileType, fileBase64 };
  if (!fileName || !fileBase64) throw httpError(400, "Choose your report as a PDF file.");
  const existing = await findForPeriod(link.employeeId, link.month, link.year);
  if (!["open", "correction"].includes(wantedState(existing))) throw alreadySubmitted();

  let report;
  try {
    report = existing
      ? await resubmitByEmployee(existing.id, { note, file })
      : await createWorkReportService({
        employeeId: link.employeeId,
        employeeName: employee.name || "",
        month: link.month,
        year: link.year,
        summary: note,
        source: "employee",
        createdBy: employee.name || "Employee",
        submitted: true,
        file,
      });
  } catch (error) {
    if (!existing && error.statusCode === 409) throw alreadySubmitted();
    // A refused file or text counts against the link, so it cannot be used to try file after file.
    if ([400, 413, 415].includes(error.statusCode)) await linkCollection.doc(link.id).update({ refusedUploads: (link.refusedUploads || 0) + 1 });
    throw error;
  }

  await linkCollection.doc(link.id).update({ submittedAt: report.submittedAt });
  await logAudit({ action: "WORK_REPORT_SUBMITTED", employeeId: link.employeeId, performedBy: "Employee upload link", details: { reportId: report.id } });
  await notifyReviewers(report);
  return { employeeName: employee.name || "", month: link.month, year: link.year, fileName: report.fileName, submittedAt: report.submittedAt };
};
