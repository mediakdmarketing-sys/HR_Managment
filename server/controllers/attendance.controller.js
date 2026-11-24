import * as attendanceService from "../services/attendanceService.js";
import * as records from "../services/attendanceRecordService.js";

export const listAttendance = async (req, res) => {
  try {
    const records = await attendanceService.getAttendanceRecords();
    return res.json({ success: true, data: records });
  } catch (error) {
    console.error("Could not load attendance records.", error);
    return res.status(500).json({
      success: false,
      message: "Could not load attendance records.",
    });
  }
};

export const listMonthlyAttendanceSummaries = async (req, res) => {
  try {
    const records = await attendanceService.getMonthlyAttendanceSummaries();
    return res.json({ success: true, data: records });
  } catch (error) {
    console.error("Could not load monthly attendance summaries.", error);
    return res.status(500).json({
      success: false,
      message: "Could not load monthly attendance summaries.",
    });
  }
};

export const importAttendance = async (req, res) => {
  try {
    const result = await attendanceService.importAttendanceRecords(
      req.body?.records,
      req.user.id,
      {
        dryRun: req.body?.dryRun === true,
        actorName: req.user.name,
        source: req.body?.source === "manual" ? "manual" : "import",
        // The time zone the sheet was exported in; missing or "unknown" flags the rows for HR review.
        sourceTimeZone: req.body?.sourceTimeZone,
      },
    );
    return res.json({ success: true, data: result });
  } catch (error) {
    const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    if (statusCode === 500) console.error("Could not import attendance records.", error);
    return res.status(statusCode).json({
      success: false,
      message:
        statusCode === 500 ? "Could not import attendance records." : error.message,
    });
  }
};

const actorOf = (user) => ({ id: user.id, name: user.name || user.email || "" });
// One record. Our own messages go back to HR; anything unexpected is logged, not shown.
const one = (action, failure) => async (req, res) => {
  try {
    return res.json({ success: true, data: await action(req) });
  } catch (error) {
    const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    if (statusCode === 500) console.error(failure, error);
    return res.status(statusCode).json({ success: false, message: statusCode === 500 ? failure : error.message });
  }
};

export const getAttendanceRecord = one((req) => records.getRecord(req.params.id), "Could not load the attendance record.");
export const getAttendanceHistory = one((req) => records.getHistory(req.query), "Could not load the change history.");
export const updateAttendanceRecord = one((req) => records.updateRecord(req.params.id, req.body, actorOf(req.user)), "Could not save the changes. The record is unchanged.");
export const resolveAttendanceConflict = one((req) => records.resolveConflict(req.params.id, req.body, actorOf(req.user)), "Could not record the decision. The record is unchanged.");
export const confirmAttendanceDate = one((req) => records.confirmDate(req.params.id, req.body, actorOf(req.user)), "Could not confirm the date. The record is unchanged.");
export const previewAttendanceDelete = one((req) => records.previewDelete(req.body), "Could not check what would be deleted.");
export const deleteAttendanceRecords = one((req) => records.deleteRecords(req.body, actorOf(req.user)), "Could not delete the records. None were deleted.");
export const previewAttendanceApply = one((req) => records.previewApply(req.params.id, req.body, actorOf(req.user)), "Could not check the chosen dates.");
export const applyAttendanceToDates = one((req) => records.applyToDates(req.params.id, req.body, actorOf(req.user)), "Could not apply the changes. No record was changed.");
export const deleteAttendanceRecord = one((req) => records.deleteRecord(req.params.id, req.body, actorOf(req.user)), "Could not delete the record. It is unchanged.");
