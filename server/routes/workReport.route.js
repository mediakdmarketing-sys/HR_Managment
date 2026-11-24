/**
 * Work Reports Route — /api/work-reports (HR and management)
 * Any active HR may read; changing or reviewing needs the "reports" permission
 * (utils/permissions.js: accounts without a permission list keep full access).
 * Employees send theirs through a private upload link instead (routes/reportUpload.route.js).
 */
import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import authorize from "../middleware/roleMiddleware.js";
import requirePermission from "../middleware/permissionMiddleware.js";
import { firestore } from "../config/firebase.js";
import { sendReportFile, workReportFailure } from "../controllers/workReport.controller.js";
import {
  listForManagement,
  getWorkReportService,
  createWorkReportService,
  updateWorkReportService,
  submitWorkReportService,
  reviewWorkReportService,
  deleteWorkReportService,
  readWorkReportFile,
  publicReport,
} from "../services/workReportService.js";
import { createUploadLink, listUploadLinks, revokeUploadLink } from "../services/reportUploadLinkService.js";

const router = express.Router();
router.use(authMiddleware, authorize("HR"));
const managesReports = requirePermission("reports");
const nameOf = (req) => req.user.name || req.user.email;

const visible = async (id) => {
  const report = await getWorkReportService(id);
  return report && !(report.source === "employee" && report.status === "Draft") ? report : null;
};
const missing = (res) => res.status(404).json({ success: false, message: "Not found" });

// GET /api/work-reports?employeeId=X&month=Y&year=Z&status=pending
router.get("/", async (req, res) => {
  try {
    const { employeeId, month, year, status } = req.query;
    const reports = await listForManagement({ employeeId, month, year, status: status ? String(status) : undefined });
    res.json({ success: true, data: reports.map(publicReport) });
  } catch (err) {
    workReportFailure(res, err, "The reports could not be loaded.");
  }
});

// Private upload links, one for each employee and month (before "/:id" so it is not read as one).
router.get("/upload-links", managesReports, async (req, res) => {
  try {
    res.json({ success: true, data: await listUploadLinks({ employeeId: String(req.query.employeeId || "") }) });
  } catch (err) {
    workReportFailure(res, err, "The upload links could not be loaded.");
  }
});

router.post("/upload-links", managesReports, async (req, res) => {
  try {
    const { employeeId, month, year, days, sendEmail } = req.body || {};
    const data = await createUploadLink({ employeeId: String(employeeId || ""), month, year, days, sendEmail: sendEmail === true, createdBy: nameOf(req), origin: req.get("origin") });
    res.status(201).json({ success: true, data });
  } catch (err) {
    workReportFailure(res, err, "The upload link could not be made.");
  }
});

router.delete("/upload-links/:linkId", managesReports, async (req, res) => {
  try {
    res.json({ success: true, data: await revokeUploadLink(req.params.linkId, nameOf(req)) });
  } catch (err) {
    workReportFailure(res, err, "The upload link could not be turned off.");
  }
});

// GET /api/work-reports/:id
router.get("/:id", async (req, res) => {
  try {
    const report = await visible(req.params.id);
    if (!report) return missing(res);
    res.json({ success: true, data: publicReport(report) });
  } catch (err) {
    workReportFailure(res, err);
  }
});

router.get("/:id/file", async (req, res) => {
  try {
    const report = await visible(req.params.id);
    const { version } = req.query;
    if (version !== undefined && !/^\d{1,3}$/.test(String(version))) return missing(res);
    const file = report && await readWorkReportFile(report, nameOf(req), { version });
    if (!file) return missing(res);
    sendReportFile(res, file);
  } catch (err) {
    workReportFailure(res, err, "The file could not be opened.");
  }
});

// POST /api/work-reports — management adds a report to an employee's profile.
router.post("/", managesReports, async (req, res) => {
  try {
    const employeeId = String(req.body?.employeeId || "");
    const employee = /^[A-Za-z0-9_-]{1,64}$/.test(employeeId) ? await firestore.collection("employees").doc(employeeId).get() : null;
    if (!employee?.exists) return res.status(404).json({ success: false, message: "Employee not found" });
    const report = await createWorkReportService({
      ...req.body,
      employeeId,
      employeeName: employee.data().name || "",
      // A report is handed in only through PATCH /:id/submit, which checks it has content (QA W-2).
      submitted: false,
      source: "hr",
      createdBy: nameOf(req),
    });
    res.status(201).json({ success: true, data: publicReport(report) });
  } catch (err) {
    workReportFailure(res, err, "The report could not be saved.");
  }
});

// PATCH /api/work-reports/:id
router.patch("/:id", managesReports, async (req, res) => {
  try {
    const report = await updateWorkReportService(req.params.id, req.body || {}, nameOf(req));
    res.json({ success: true, data: publicReport(report) });
  } catch (err) {
    workReportFailure(res, err, "The report could not be saved.");
  }
});

// PATCH /api/work-reports/:id/submit
router.patch("/:id/submit", managesReports, async (req, res) => {
  try {
    const report = await submitWorkReportService(req.params.id, nameOf(req));
    res.json({ success: true, data: publicReport(report) });
  } catch (err) {
    workReportFailure(res, err);
  }
});

// PATCH /api/work-reports/:id/review
router.patch("/:id/review", managesReports, async (req, res) => {
  try {
    const { status, reviewComments } = req.body || {};
    const report = await reviewWorkReportService(req.params.id, { status, reviewComments }, nameOf(req), { reviewerEmployeeId: req.user.id });
    res.json({ success: true, data: publicReport(report) });
  } catch (err) {
    workReportFailure(res, err);
  }
});

// DELETE /api/work-reports/:id
router.delete("/:id", managesReports, async (req, res) => {
  try {
    await deleteWorkReportService(req.params.id, nameOf(req));
    res.json({ success: true, message: "Work report deleted" });
  } catch (err) {
    workReportFailure(res, err);
  }
});

export default router;
