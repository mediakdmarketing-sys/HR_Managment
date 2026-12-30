// Reading and correcting an archived employee's employment end date (utils/employmentEnd.js).
import { firestore } from "../config/firebase.js";
import { officialToday, officialDateOf } from "../utils/officialTime.js";
import { endDateAtArchive, endDateOf, endDateProblem, latestWorkedDate } from "../utils/employmentEnd.js";

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const employees = () => firestore.collection("employees");
const attendanceOf = (employeeId) => firestore.collection("attendanceRecords").where("employeeId", "==", employeeId);
const archivedDay = (employee) => (Date.parse(employee.archivedAt || "") ? officialDateOf(Date.parse(employee.archivedAt)) : "");

/** What HR sees on an archived employee. Saves nothing: an employee archived before this rule existed gets a suggestion only. */
export const getEmploymentEnd = async (employeeId) => {
  const snapshot = await employees().doc(employeeId).get();
  if (!snapshot.exists) throw fail(404, "Employee not found");
  const employee = snapshot.data();
  if (employee.status !== "Archived") return { archived: false, date: endDateOf(employee) };
  const records = (await attendanceOf(employeeId).get()).docs.map((doc) => doc.data());
  const date = endDateOf(employee);
  const archivedOn = archivedDay(employee);
  return {
    archived: true,
    date,
    source: date ? employee.lastWorkingDateSource || "manual" : "",
    archivedOn,
    latestAttendanceDate: latestWorkedDate(records, officialToday()),
    suggestion: date ? null : endDateAtArchive({ employee, records, today: archivedOn || officialToday() }),
  };
};

/** HR's own choice of date. Attendance and payroll records are not touched; the change is audited. */
export const setEmploymentEnd = async (employeeId, { date, reason } = {}, actor = {}) => {
  const next = String(date || "").trim();
  const why = String(reason || "").trim().slice(0, 500);
  if (why.length < 5) throw fail(400, "Give a short reason for the change (at least 5 characters).");
  const reference = employees().doc(employeeId);
  await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) throw fail(404, "Employee not found");
    const employee = snapshot.data();
    if (employee.status !== "Archived") throw fail(400, "Only an archived employee's employment end date is set here.");
    const records = (await transaction.get(attendanceOf(employeeId))).docs.map((doc) => doc.data());
    const problem = endDateProblem({ employee, date: next, records, today: officialToday() });
    if (problem) throw fail(400, problem);
    const previous = endDateOf(employee);
    if (previous === next) return;
    transaction.update(reference, {
      lastWorkingDate: next,
      lastWorkingDateSource: "manual",
      // Kept once, so restoring the employee puts back what was there before the archive.
      lastWorkingDateBeforeArchive: employee.lastWorkingDateBeforeArchive ?? previous,
    });
    transaction.create(firestore.collection("employeeAuditLog").doc(), {
      action: "EMPLOYMENT_END_DATE_CHANGED", employeeId, performedBy: actor.name || "HR Administrator",
      details: { previousDate: previous, newDate: next, reason: why, adminId: actor.id || "" },
      timestamp: new Date().toISOString(),
    });
  });
  return getEmploymentEnd(employeeId);
};
