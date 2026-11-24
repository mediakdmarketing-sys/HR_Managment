/**
 * Monthly report upload links — /api/report-upload
 * No sign-in: the private token in the request body is the only thing that grants access, and it
 * reaches one employee's one month (services/reportUploadLinkService.js). Requests are limited
 * before anything large is read.
 */
import express from "express";
import { createRateLimit } from "../middleware/rateLimitMiddleware.js";
import { workReportFailure } from "../controllers/workReport.controller.js";
import { checkUploadLink, submitThroughLink } from "../services/reportUploadLinkService.js";

const router = express.Router();
const limit = createRateLimit(60, "Too many attempts. Please wait a minute and try again.");

// Cloud Functions reads the body before Express does, so express.json's own limit does not apply
// there. The size actually received is checked too.
const atMost = (bytes) => (req, res, next) => {
  const size = Math.max(Number(req.headers["content-length"]) || 0, req.rawBody?.length || 0);
  if (size > bytes) return res.status(413).json({ success: false, message: "The file is larger than 5 MB." });
  return next();
};

router.post("/check", limit, atMost(4 * 1024), express.json({ limit: "4kb" }), async (req, res) => {
  try {
    res.json({ success: true, data: await checkUploadLink(req.body?.token) });
  } catch (err) {
    workReportFailure(res, err, "The link could not be checked. Please try again.");
  }
});

// A 5 MB PDF is about 6.7 MB once encoded.
router.post("/", limit, atMost(8 * 1024 * 1024), express.json({ limit: "8mb" }), async (req, res) => {
  try {
    const { token, fileName, fileType, fileBase64, note } = req.body || {};
    res.status(201).json({ success: true, data: await submitThroughLink(token, { fileName, fileType, fileBase64, note }) });
  } catch (err) {
    workReportFailure(res, err, "Your report could not be saved. Please try again.");
  }
});

export default router;
