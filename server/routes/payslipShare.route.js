import express from "express";
import { downloadSharedPayslip } from "../controllers/payroll.controller.js";
import { createRateLimit } from "../middleware/rateLimitMiddleware.js";

// Public payslip links sent to employees on WhatsApp.
const router = express.Router();
router.get("/:token", createRateLimit(30, "Too many requests. Please wait a minute and try again."), downloadSharedPayslip);
export default router;
