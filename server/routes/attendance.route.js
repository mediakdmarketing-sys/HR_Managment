import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import authorize from "../middleware/roleMiddleware.js";
import {
  deleteAttendanceRecord,
  getAttendanceHistory,
  getAttendanceRecord,
  importAttendance,
  listAttendance,
  updateAttendanceRecord,
  listMonthlyAttendanceSummaries,
  resolveAttendanceConflict,
  previewAttendanceDelete,
  deleteAttendanceRecords,
  previewAttendanceApply,
  applyAttendanceToDates,
  confirmAttendanceDate,
} from "../controllers/attendance.controller.js";

const router = express.Router();
router.use(authMiddleware, authorize("HR"));
router.get("/", listAttendance);
router.get("/monthly", listMonthlyAttendanceSummaries);
router.post("/import", importAttendance);
router.post("/delete-preview", previewAttendanceDelete);
router.post("/delete", deleteAttendanceRecords);
// Fixed paths above must stay before "/:id".
router.get("/history", getAttendanceHistory);
router.get("/:id", getAttendanceRecord);
router.put("/:id", updateAttendanceRecord);
router.post("/:id/resolve-conflict", resolveAttendanceConflict);
router.post("/:id/confirm-date", confirmAttendanceDate);
router.post("/:id/apply-preview", previewAttendanceApply);
router.post("/:id/apply", applyAttendanceToDates);
router.delete("/:id", deleteAttendanceRecord);

export default router;
