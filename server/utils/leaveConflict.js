// Approved leave against recorded work (D4). PURE. A full day of approved leave on a date with a clock time or a
// Present status is a conflict: payroll cannot be saved or paid for that employee and month until HR completes
// BOTH stages: (1) verify the attendance evidence, (2) confirm what the day finally was. A decision is tied to
// the evidence it was made on; any change to the attendance or the request re-opens it. Nothing is rewritten:
// the leave request and the attendance record stay as they are.
import { absentConflictOf, canonicalStatus } from "./attendanceCalculation.js";

export const FINDINGS = ["attendance_genuine", "attendance_wrong"];
export const OUTCOMES = ["worked", "leave"];

const workedRecord = (record) => canonicalStatus(record.attendanceStatus) === "Present"
  || String(record.clockIn || "").trim() !== "" || String(record.clockOut || "").trim() !== "";

export const evidenceKeyOf = (records, leaveRow) => JSON.stringify([
  leaveRow.requestId,
  records.map((record) => [record.id || "", record.attendanceStatus || "", record.clockIn || "", record.clockOut || "", record.updatedAt || ""])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
]);

/** The month's approved-leave/work conflicts with each one's current stage: "open", "verified" or "resolved". */
export const leaveConflictsOf = ({ month, leaveRows = [], records = [], decisions = [] }) => leaveRows
  .filter((row) => row.date.startsWith(month) && row.fraction === 1)
  .flatMap((row) => {
    const own = records.filter((record) => record.date === row.date);
    // An "Absent" day with clock times is the other kind of conflict and is decided in Attendance first.
    if (own.some((record) => absentConflictOf(record)?.state === "unresolved") || !own.some(workedRecord)) return [];
    const evidenceKey = evidenceKeyOf(own, row);
    const decision = decisions.find((item) => item.date === row.date && item.evidenceKey === evidenceKey);
    return [{
      date: row.date, requestId: row.requestId, leaveType: row.type, paidLeave: row.paid, evidenceKey,
      attendance: own.map((record) => ({ status: record.attendanceStatus || "", clockIn: record.clockIn || "", clockOut: record.clockOut || "" })),
      stage1: decision?.stage1 || null, stage2: decision?.stage2 || null,
      state: decision?.stage2 ? "resolved" : decision?.stage1 ? "verified" : "open",
    }];
  });
