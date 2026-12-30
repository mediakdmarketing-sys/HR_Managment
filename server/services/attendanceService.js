import { firestore } from "../config/firebase.js";
import { randomUUID } from "node:crypto";
import { calculateAttendance } from "../utils/attendanceCalculation.js";
import { flagPayrollReview } from "./payrollReviewFlags.js";
import { addAudit, valuesOf, withCalculation } from "./attendanceRecordService.js";
import { validateAttendanceRecord } from "../utils/attendanceValidation.js";
import { describePlacement, normalizeAttendanceTimes, resolveSourceTimeZone } from "../utils/attendanceTime.js";
import { OFFICIAL_TIME_ZONE } from "../utils/officialTime.js";

const employees = firestore.collection("employees");
const attendanceRecords = firestore.collection("attendanceRecords");
const attendanceMonthlySummaries = firestore.collection("attendanceMonthlySummaries");
const payrollRecords = firestore.collection("payrollRecords");
const MAX_IMPORT_SIZE = 500;
const IMPORT_CONCURRENCY = 25;

const toAttendanceRecord = (snapshot) => ({
  id: snapshot.id,
  ...snapshot.data(),
});

const isAlreadyExistsError = (error) =>
  error.code === 6 || error.code === "6" || error.code === "already-exists";

export const getAttendanceRecords = async () => {
  const snapshot = await attendanceRecords.get();
  // Records without a calculation from the current rule get one here.
  return snapshot.docs
    .map(toAttendanceRecord)
    .map(withCalculation)
    .sort(
      (left, right) =>
        String(right.date).localeCompare(String(left.date)) ||
        String(left.employeeName).localeCompare(String(right.employeeName)),
    );
};

export const getMonthlyAttendanceSummaries = async () => {
  const snapshot = await attendanceMonthlySummaries.get();
  return snapshot.docs
    .map(toAttendanceRecord)
    .sort(
      (left, right) =>
        String(right.month).localeCompare(String(left.month)) ||
        String(left.employeeName).localeCompare(String(right.employeeName)),
    );
};

const isSunday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
// What HR sees before importing: the file's own date and times beside the New York ones.
const placementOf = (written, placed, zone) => {
  const converted = placed.timeZoneStatus === "official";
  return {
    zone: zone || null,
    written: { date: written.date, clockIn: written.clockIn || "", clockOut: written.clockOut || "" },
    official: converted ? { date: placed.date, clockIn: placed.clockIn || "", clockOut: placed.clockOut || "" } : null,
    moved: converted && placed.date !== written.date,
    monthChanged: converted && placed.date.slice(0, 7) !== written.date.slice(0, 7),
    sundayChanged: converted && isSunday(placed.date) !== isSunday(written.date),
    sunday: isSunday(converted ? placed.date : written.date),
  };
};
// Saved payroll of the months that ready rows would add to. Reported, never written.
const payrollTouched = async (results) => {
  const months = new Map(results.filter((row) => row.status === "ready" && row.date).map((row) => [`${row.employeeId}_${row.date.slice(0, 7)}`, { employeeId: row.employeeId, month: row.date.slice(0, 7) }]));
  const found = await Promise.all([...months].map(async ([id, item]) => {
    const snapshot = await payrollRecords.doc(id).get();
    return snapshot.exists ? { ...item, status: snapshot.data().paymentStatus === "Paid" ? "paid" : "prepared" } : null;
  }));
  return found.filter(Boolean);
};

const dayResult = ({ result, actualHours, shortfallHours, note, review }) => {
  const outcome = result === "full_day" ? `Full Day (${actualHours} h)` : result === "short" ? `Short: ${actualHours} h productive, ${shortfallHours} h short` : `not calculated (${note})`;
  return review.length ? `${outcome}. Needs HR review: ${review.join("; ")}` : outcome;
};
const describeExisting = (record) =>
  [record.attendanceStatus, record.clockIn || record.clockOut ? `${record.clockIn || "?"} to ${record.clockOut || "?"}` : ""].filter(Boolean).join(", ");

// `dryRun` checks everything (validation, employee match, duplicates) and saves nothing.
// `source`: "manual" for values HR typed, which are held to the stricter clock rule and are always
// New York time. `sourceTimeZone`: the zone a file was exported in ("America/New_York" or
// "Asia/Colombo"). When it is missing or "unknown" the rows are saved as written, flagged for HR
// review and not calculated: a time zone is never guessed.
export const importAttendanceRecords = async (records, importedBy, { dryRun = false, actorName = "", source = "import", sourceTimeZone } = {}) => {
  if (!Array.isArray(records) || records.length === 0) {
    const error = new Error("Provide at least one attendance record.");
    error.statusCode = 400;
    throw error;
  }
  if (records.length > MAX_IMPORT_SIZE) {
    const error = new Error(`Import no more than ${MAX_IMPORT_SIZE} records at a time.`);
    error.statusCode = 400;
    throw error;
  }
  const sheetZone = resolveSourceTimeZone(sourceTimeZone);
  if (sheetZone.error) {
    const error = new Error(sheetZone.error);
    error.statusCode = 400;
    throw error;
  }
  const zone = source === "manual" ? OFFICIAL_TIME_ZONE : sheetZone.zone;

  const employeeSnapshot = await employees.get();
  const employeeById = new Map(
    employeeSnapshot.docs.map((document) => [
      document.id,
      { id: document.id, ...document.data() },
    ]),
  );
  const employeesByEmail = new Map();
  for (const employee of employeeById.values()) {
    const email = String(employee.email || "").trim().toLowerCase();
    if (!email) continue;
    if (employeesByEmail.has(email)) {
      employeesByEmail.set(email, null);
    } else {
      employeesByEmail.set(email, employee);
    }
  }

  const added = new Map(); // employee -> months that got a new record
  const results = new Array(records.length);
  const claimed = new Map(); // document key -> first row that uses it
  const saveRecord = async (record, index) => {
    const rowNumber = Number.isSafeInteger(record?.rowNumber)
      ? record.rowNumber
      : index + 1;
    const validated = validateAttendanceRecord(record, { requireClocks: source === "manual" });
    if (validated.error) {
      results[index] = {
        rowNumber,
        status: "skipped",
        reason: validated.error,
      };
      return;
    }

    // Daily rows are placed in New York time: the working date, and the moments Clock In and
    // Clock Out. The file's own text is kept alongside (see attendanceTime.js).
    const asWritten = validated.value;
    const validatedRecord = asWritten.recordType === "dailyDetailed" ? normalizeAttendanceTimes(asWritten, zone) : asWritten;
    const { employeeId, email } = validatedRecord;
    const employeeByProvidedId = employeeId ? employeeById.get(employeeId) : null;
    const employeeByProvidedEmail = email ? employeesByEmail.get(email) : null;
    if (employeeId && !employeeByProvidedId) {
      results[index] = { rowNumber, status: "skipped", reason: "Employee ID was not found." };
      return;
    }
    if (email && !employeeByProvidedEmail) {
      const emailExists = employeesByEmail.has(email);
      results[index] = {
        rowNumber,
        status: "skipped",
        reason: emailExists
          ? "Employee email matches more than one employee."
          : "Employee email was not found.",
      };
      return;
    }
    if (
      employeeByProvidedId &&
      employeeByProvidedEmail &&
      employeeByProvidedId.id !== employeeByProvidedEmail.id
    ) {
      results[index] = {
        rowNumber,
        status: "skipped",
        reason: "Employee ID and email refer to different employees.",
      };
      return;
    }

    const employee = employeeByProvidedId || employeeByProvidedEmail;
    if (!employee) {
      results[index] = { rowNumber, status: "skipped", reason: "Employee could not be resolved." };
      return;
    }

    const isMonthly = validatedRecord.recordType === "monthlySummary";
    const documentId = `${employee.id}_${isMonthly ? validatedRecord.month : validatedRecord.date}`;
    const reference = (isMonthly ? attendanceMonthlySummaries : attendanceRecords).doc(documentId);
    const detailed = validatedRecord.recordType === "dailyDetailed";
    const calculation = detailed ? calculateAttendance(validatedRecord) : null;
    const key = `${isMonthly ? "month" : "day"}:${documentId}`;
    const firstRow = claimed.get(key);
    const who = `${String(employee.name || "").trim()} (${employee.id}), ${validatedRecord.date || validatedRecord.month}`;
    // An archived employee's days are still accepted up to their last working date, so the final
    // days can be added after archiving. With no date recorded the row is saved with a warning.
    const archived = employee.status === "Archived";
    const lastDay = archived ? String(employee.lastWorkingDate || "") : "";
    if (lastDay && (isMonthly ? validatedRecord.month > lastDay.slice(0, 7) : validatedRecord.date > lastDay)) {
      results[index] = { rowNumber, status: "skipped", reason: `${who}: this employee is archived and their last working date is ${lastDay}.` };
      return;
    }
    const warning = archived && !lastDay ? "This employee is archived and has no last working date, so check the date is right." : "";
    if (firstRow !== undefined) {
      results[index] = { rowNumber, status: "duplicate", reason: `${who} is already in row ${firstRow} of this file.` };
      return;
    }
    claimed.set(key, rowNumber);
    const duplicate = (existing) => ({
      rowNumber,
      status: "duplicate",
      reason: `${who} already has a record (${describeExisting(existing)}). It is kept and not overwritten.`,
    });
    if (dryRun) {
      const existing = await reference.get();
      // `key` lets a sheet sent in several parts be checked for the same day appearing twice.
      results[index] = existing.exists
        ? { ...duplicate(existing.data()), key }
        : {
          rowNumber, status: "ready", key, employeeId: employee.id, ...(detailed ? { date: validatedRecord.date, placement: placementOf(asWritten, validatedRecord, zone) } : {}),
          message: [`${who}: ${validatedRecord.attendanceStatus}${calculation ? `, ${dayResult(calculation)}` : ""}`, describePlacement(asWritten, validatedRecord), warning].filter(Boolean).join(" "),
          ...(warning ? { warning } : {}),
        };
      return;
    }
    const historyId = randomUUID();
    const data = {
      ...validatedRecord,
      ...(calculation ? { calculation } : {}),
      // Every daily record can be edited and has a history; monthly totals are not daily records.
      ...(isMonthly ? {} : { historyId, version: 0 }),
      employeeId: employee.id,
      employeeName: String(employee.name || "").trim(),
      employeeEmail: String(employee.email || "").trim().toLowerCase(),
      department: validatedRecord.department || String(employee.department || "").trim() || "Unassigned",
      importedAt: new Date().toISOString(),
      importedBy,
    };
    if (!validatedRecord.recordType) {
      data.workingHours = validatedRecord.workingHours;
      data.totalBreakTime = validatedRecord.totalBreakTime;
    }

    try {
      const existing = await firestore.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (snapshot.exists) return snapshot.data();
        transaction.create(reference, data);
        if (!isMonthly) {
          addAudit(transaction, {
            action: "created", recordId: documentId, historyId, record: data, source,
            actor: { id: importedBy, name: actorName }, at: data.importedAt, after: valuesOf(data),
          });
        }
        return null;
      });
      if (!existing && !isMonthly) added.set(employee.id, new Set([...(added.get(employee.id) || []), validatedRecord.date.slice(0, 7)]));
      results[index] = existing ? duplicate(existing) : { rowNumber, status: "imported", ...(warning ? { warning } : {}) };
    } catch (error) {
      if (isAlreadyExistsError(error)) {
        results[index] = { rowNumber, status: "duplicate" };
        return;
      }
      console.error("Attendance record could not be saved.", {
        employeeId: employee.id,
        recordDate: validatedRecord.date || validatedRecord.month,
        error,
      });
      results[index] = {
        rowNumber,
        status: "failed",
        reason: "The record could not be saved to Firestore.",
      };
    }
  };

  for (let start = 0; start < records.length; start += IMPORT_CONCURRENCY) {
    const group = records.slice(start, start + IMPORT_CONCURRENCY);
    await Promise.all(group.map((record, offset) => saveRecord(record, start + offset)));
  }

  // Payroll already saved for those months has to be reviewed again.
  for (const [employeeId, months] of added) {
    await flagPayrollReview({ collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) }, { employeeId, months: [...months], kind: "attendance", by: actorName || importedBy });
  }

  const counts = results.reduce(
    (total, result) => {
      total[result.status] += 1;
      return total;
    },
    { imported: 0, duplicate: 0, skipped: 0, failed: 0, ready: 0 },
  );
  if (dryRun) {
    // The preview calls rows that cannot be saved "failed" (invalid).
    const rows = results.map((row) => (row.status === "skipped" ? { ...row, status: "failed" } : row)).map((row) => ({ ...row, message: row.message || row.reason }));
    return { ready: counts.ready, duplicates: counts.duplicate, failed: counts.skipped + counts.failed, skipped: 0, rows, payroll: await payrollTouched(results) };
  }
  return {
    imported: counts.imported,
    duplicates: counts.duplicate,
    skipped: counts.skipped,
    failed: counts.failed,
    results,
  };
};
