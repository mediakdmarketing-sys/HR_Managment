import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import authorize from "../middleware/roleMiddleware.js";
import requirePermission from "../middleware/permissionMiddleware.js";
import { createSalaryController } from "../controllers/salary.controller.js";
import { createSalaryTermService } from "../services/salaryTermService.js";
import { createSalaryDocumentService } from "../services/salaryDocumentService.js";
import { createLeaveTermsService } from "../services/leaveTermsService.js";
import { createOfferLetterService } from "../services/offerLetterService.js";
import { createPayRateService } from "../services/payRateService.js";
import { requireRecentPassword } from "../controllers/payroll.controller.js";
import { logAudit } from "../services/auditService.js";
import { downloadFromStorage } from "../utils/storageUtils.js";
import { firestore } from "../config/firebase.js";

// Salary terms are HR-only (payroll permission). Finance gets no access until a read-only view is
// agreed for a later phase.
const router = express.Router();
// Resolved on first use, so the server can start before Firebase is configured.
const database = { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) };
const salary = createSalaryController(createSalaryTermService({ database }), createSalaryDocumentService({ database }));
router.use(authMiddleware, authorize("HR"), requirePermission("payroll"));
router.get("/employees/:employeeId", salary.listForEmployee);
router.get("/employees/:employeeId/resolve", salary.resolve);
router.get("/employees/:employeeId/payroll-eligibility", salary.payrollEligibility);
router.get("/employees/:employeeId/documents", salary.listDocuments);
router.get("/employees/:employeeId/applicable", salary.applicable);
// Every change to a salary figure needs the password again (within the last five minutes).
router.post("/employees/:employeeId/documents", requireRecentPassword, salary.createDocument);
router.put("/documents/:id", requireRecentPassword, salary.updateDocument);
router.post("/documents/:id/supersede", requireRecentPassword, salary.supersedeDocument);
router.post("/documents/:id/withdraw", requireRecentPassword, salary.withdrawDocument);
const leaveTerms = createLeaveTermsService({ database });
const answer = (work, status = 200) => async (req, res) => {
  try {
    return res.status(status).json({ success: true, data: await work(req) });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    console.error(`[Leave terms] Request failed: ${error.code || error.name || "error"}`);
    return res.status(500).json({ success: false, message: "The leave terms could not be processed." });
  }
};
// Auto-fill from the uploaded Offer Letter: read-only, HR with the payroll permission like the rest of this router.
const offerLetters = createOfferLetterService({ database, download: downloadFromStorage, audit: logAudit });
const readAnswer = (work) => async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, data: await work(req) });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    console.error(`[Offer letter] Request failed: ${error.code || error.name || "error"}`);
    return res.status(500).json({ success: false, message: "The uploaded document could not be read." });
  }
};
router.get("/employees/:employeeId/offer-letters", readAnswer((req) => offerLetters.list(req.params.employeeId)));
router.get("/employees/:employeeId/offer-letters/:documentId/pages", readAnswer((req) => offerLetters.readPages(req.params.employeeId, req.params.documentId, req.query.from, req.user)));
router.post("/employees/:employeeId/offer-letters/parse", readAnswer((req) => offerLetters.parse(req.params.employeeId, req.body)));
router.get("/employees/:employeeId/leave-terms",answer((req) => leaveTerms.list(req.params.employeeId)));
router.post("/employees/:employeeId/leave-terms", answer(() => {
  // Company policy: the same leave for everyone. Records kept from before can still be read and withdrawn.
  throw Object.assign(new Error("No individual paid leave can be recorded. The company leave policy applies to every employee."), { statusCode: 409 });
}));
router.post("/leave-terms/:id/withdraw", answer((req) => leaveTerms.withdraw(req.params.id, req.body, req.user)));
const payRates = createPayRateService({ database });
router.get("/employees/:employeeId/pay-rates", readAnswer((req) => payRates.list(req.params.employeeId)));
router.post("/employees/:employeeId/pay-rates", requireRecentPassword, answer((req) => payRates.save(req.params.employeeId, req.body, req.user), 201));
router.post("/employees/:employeeId", requireRecentPassword, salary.create);
router.put("/terms/:id", requireRecentPassword, salary.update);
router.post("/terms/prepare-from-document", requireRecentPassword, salary.prepareFromDocument);
router.post("/terms/:id/confirm", requireRecentPassword, salary.confirm);
router.post("/terms/:id/resolve-discrepancy", requireRecentPassword, salary.resolveDiscrepancy);
router.post("/terms/:id/reconfirm", requireRecentPassword, salary.reconfirm);
router.post("/terms/:id/withdraw", requireRecentPassword, salary.withdraw);
export default router;
