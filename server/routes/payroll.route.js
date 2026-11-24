import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import authorize from "../middleware/roleMiddleware.js";
import {
  confirmPayment,
  decideLeaveConflict,
  getCalculation,
  getHistory,
  requireRecentPassword,
  getInternalBankExport,
  saveCalculation,
  listPayroll,
  saveRecord,
  sharePayslip,
  revokePayslipShare,
} from "../controllers/payroll.controller.js";
import { confirmationAct, confirmationGenerate, confirmationSend, confirmationView } from "../controllers/salaryConfirmation.controller.js";
import requirePermission from "../middleware/permissionMiddleware.js";
import { createReadinessHandler } from "../controllers/payrollReadiness.controller.js";
import { createPayrollReadinessService } from "../services/payrollReadinessService.js";
import { createSalaryTermService } from "../services/salaryTermService.js";
import { firestore } from "../config/firebase.js";

const router = express.Router();
router.use(authMiddleware, authorize("HR", "Finance"), requirePermission("payroll"));
router.get("/", listPayroll);
// Read-only readiness for a month (3A.4). It shows salaries, so it is HR only (Finance access is not agreed).
const database = { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) };
router.get("/readiness", authorize("HR"), createReadinessHandler(createPayrollReadinessService({ database, terms: createSalaryTermService({ database }) })));
// Automatic calculation shows salaries, so it is HR only.
router.get("/:employeeId/:period/calculation", authorize("HR"), getCalculation);
router.post("/:employeeId/:period/calculation", authorize("HR"), requireRecentPassword, saveCalculation);
router.post("/:employeeId/leave-conflicts/:date", authorize("HR"), decideLeaveConflict);
// Salary confirmation before payment (HR only: the statement shows salary).
router.get("/:employeeId/:period/confirmation", authorize("HR"), confirmationView);
router.post("/:employeeId/:period/confirmation", authorize("HR"), confirmationGenerate);
router.post("/:employeeId/:period/confirmation/send", authorize("HR"), confirmationSend);
router.post("/:employeeId/:period/confirmation/:action", authorize("HR"), confirmationAct);
// Changing payroll figures: the password must have been entered again within the last five minutes.
router.put("/:employeeId/:period", requireRecentPassword, saveRecord);
router.get("/:employeeId/:period/history", getHistory);
router.post("/:employeeId/:period/share", sharePayslip);
router.delete("/:employeeId/:period/share", revokePayslipShare);
router.post("/:employeeId/:period/payment", confirmPayment);
router.get("/bank-export", getInternalBankExport);
export default router;
