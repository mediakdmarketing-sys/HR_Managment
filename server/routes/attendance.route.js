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
import { addCompanyHoliday, listCompanyHolidays, removeCompanyHoliday } from "../services/companyHolidayService.js";

const router = express.Router();
router.use(authMiddleware, authorize("HR"));
router.get("/", listAttendance);
router.get("/monthly", listMonthlyAttendanceSummaries);
router.post("/import", importAttendance);
router.post("/delete-preview", previewAttendanceDelete);
router.post("/delete", deleteAttendanceRecords);
const holiday = (action, failure) => async (req, res) => {
  try {
    return res.json({ success: true, data: await action(req) });
  } catch (error) {
    const status = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    if (status === 500) console.error(failure, error);
    return res.status(status).json({ success: false, message: status === 500 ? failure : error.message });
  }
};
const actorOf = (user) => ({ id: user.id, name: user.name || user.email || "" });
router.get("/holidays", holiday(() => listCompanyHolidays(), "Could not load the holidays."));
router.post("/holidays", holiday((req) => addCompanyHoliday(req.body, actorOf(req.user)), "Could not add the holiday."));
router.delete("/holidays/:date", holiday((req) => removeCompanyHoliday(req.params.date, actorOf(req.user)), "Could not remove the holiday."));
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
