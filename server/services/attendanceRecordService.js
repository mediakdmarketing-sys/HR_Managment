// Saved attendance records: view, edit (one day, or the same change on days HR picks), delete (one,
// several, a date or a month) and history. Every change and the audit entry that records it are written
// in the same transaction, so neither happens without the other. Payroll records are only read here.
import { randomUUID } from "node:crypto";
import { afterEmploymentProblem } from "../utils/employmentEnd.js";
import { firestore } from "../config/firebase.js";
import { absentConflictOf, calculateAttendance, exactTimeOf, ruleVersionOf } from "../utils/attendanceCalculation.js";
import { flagPayrollReview } from "./payrollReviewFlags.js";
import { dateQuestionOf, writtenDateOf } from "../utils/attendanceDateQuestion.js";
import { isValidAttendanceDate, validateAttendanceRecord } from "../utils/attendanceValidation.js";
import { normalizeAttendanceTimes, resolveSourceTimeZone, TIME_ZONE_FIELDS } from "../utils/attendanceTime.js";
import { addDays, officialToday, OFFICIAL_TIME_ZONE, shortWeekday, TIME_ZONE_LABELS } from "../utils/officialTime.js";

const attendanceRecords = firestore.collection("attendanceRecords");
const attendanceAudit = firestore.collection("attendanceAuditLog");
const payrollRecords = firestore.collection("payrollRecords");
const employees = firestore.collection("employees");

// The values HR sees and edits, as stored.
const FIELDS = ["date", "day", "clockIn", "clockOut", "attendanceStatus", "leave", "hoursSource", "breakSource", "productiveSource"];
const RECORD_ID = /^[A-Za-z0-9_-]{1,80}$/;

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });

// A record is held to the calculation for its own kind: a record saved before time zones existed
// keeps its original rule and version, and is never recalculated under another one.
// A stored calculation from before whole seconds existed gets them added when it is read (read-only:
// the saved record is not rewritten, and none of its other values change).
export const withCalculation = (record) => {
  // A conflicting day is described from its current values, so records saved before conflicts were
  // detected show it too. Nothing stored is rewritten.
  const conflict = absentConflictOf(record);
  if (conflict) return { ...record, conflict, calculation: calculateAttendance(record) };
  if (record.calculation?.ruleVersion !== ruleVersionOf(record)) return { ...record, calculation: calculateAttendance(record) };
  if (record.calculation.productiveSeconds !== undefined) return record;
  return { ...record, calculation: { ...record.calculation, ...exactTimeOf(record) } };
};

/** What the audit trail says about a record's time zone: its state, in words. */
export const timeZoneState = (record) => {
  if (record.timeZoneStatus === "official") {
    const sheet = record.sourceTimeZone && record.sourceTimeZone !== OFFICIAL_TIME_ZONE ? ` (sheet in ${TIME_ZONE_LABELS[record.sourceTimeZone] || record.sourceTimeZone})` : "";
    return `${TIME_ZONE_LABELS[OFFICIAL_TIME_ZONE]}${sheet}`;
  }
  return record.timeZoneStatus === "unconfirmed" ? "not confirmed" : "not recorded";
};

export const valuesOf = (record) => {
  // Records from the earlier monthly CSV keep hours and break under other names.
  const legacy = record.recordType !== "dailyDetailed";
  const hours = (value) => (value === undefined || value === null ? "" : String(value));
  const values = Object.fromEntries(FIELDS.map((field) => [field, record[field] ?? ""]));
  const shown = legacy ? { ...values, hoursSource: hours(record.workingHours), breakSource: hours(record.totalBreakTime) } : values;
  return record.recordType === "dailyDetailed" ? { ...shown, timeZone: timeZoneState(record) } : shown;
};

/** Writes one audit entry as part of `transaction`. */
export const addAudit = (transaction, { action, recordId, historyId, previousRecordId, record, actor, at, source, before = null, after = null, reason = "", batch = null }) => {
  transaction.create(attendanceAudit.doc(), {
    action,
    recordId,
    historyId,
    ...(previousRecordId ? { previousRecordId } : {}),
    employeeId: record.employeeId,
    employeeName: record.employeeName || "",
    date: record.date,
    at,
    by: { id: actor.id, name: actor.name || "" },
    source,
    before,
    after,
    ...(reason ? { reason } : {}),
    // Set when one HR action changed several records, or was a reviewed delete.
    ...(batch ? { batch } : {}),
  });
};

const checkId = (id) => {
  if (!RECORD_ID.test(String(id || ""))) throw fail(404, "That attendance record was not found.");
  return String(id);
};
// Two HR users editing the same day: the second one is told, not silently overwritten.
const checkVersion = (stored, version) => {
  if (Number(version ?? 0) !== Number(stored.version ?? 0)) {
    throw fail(409, "This record was changed by someone else. Close it, check the latest values and try again.");
  }
};

const sorted = (docs) => docs.map((doc) => ({ id: doc.id, ...doc.data() })).sort((a, b) => String(a.at).localeCompare(String(b.at)));

export const getRecord = async (id) => {
  const snapshot = await attendanceRecords.doc(checkId(id)).get();
  if (!snapshot.exists) throw fail(404, "That attendance record was not found.");
  const record = { id: snapshot.id, ...snapshot.data() };
  const history = await attendanceAudit.where("historyId", "==", record.historyId || record.id).get();
  return { record: withCalculation(record), history: sorted(history.docs), dateQuestion: dateQuestionOf(record) };
};

/** Changes (including deletions) for one employee's month. */
export const getHistory = async ({ employeeId, month }) => {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(employeeId || ""))) throw fail(400, "Choose an employee.");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ""))) throw fail(400, "Month must use YYYY-MM format.");
  const snapshot = await attendanceAudit.where("employeeId", "==", String(employeeId)).get();
  // A record moved to another month stays in the history of the month it left.
  const left = new RegExp(`_${month}-\\d{2}$`);
  return sorted(snapshot.docs).filter((entry) => String(entry.date).startsWith(`${month}-`) || left.test(String(entry.previousRecordId || ""))).reverse();
};

// HR's values checked and placed in their time zone, and the record they would produce.
const revise = (stored, values, recordId, actor) => {
  const before = valuesOf(stored);
  // The nine values as stored, without the audit-only time zone line.
  const beforeValues = Object.fromEntries(Object.entries(before).filter(([field]) => field !== "timeZone"));
  const input = Object.fromEntries(FIELDS.map((field) => [field, String(values[field] ?? beforeValues[field] ?? "")]));
  // Whose record it is never changes here; only the nine values do.
  const checked = validateAttendanceRecord(
    // The sheet's own date text stays: only HR's confirmation answers an open date question.
    { ...input, recordType: "dailyDetailed", employeeId: stored.employeeId, dateSource: stored.dateSource },
    { requireClocks: true },
  );
  if (checked.error) throw fail(400, checked.error);

  // Time zone. A record already placed in New York time is edited in New York time. For a record
  // with no confirmed zone, HR may say which zone its times are in (`confirmTimeZone`); that is
  // the only way a time zone is ever assigned after the fact, and it is audited like any edit.
  const confirmed = resolveSourceTimeZone(values.confirmTimeZone);
  if (confirmed.error) throw fail(400, confirmed.error);
  const official = stored.timeZoneStatus === "official";
  const untouched = official
    && checked.value.date === stored.date && checked.value.clockIn === stored.clockIn && checked.value.clockOut === stored.clockOut;
  let value = checked.value;
  let zoneFields = null; // null: keep the stored time zone fields as they are
  if (!untouched) {
    if (official) value = normalizeAttendanceTimes(checked.value, OFFICIAL_TIME_ZONE);
    else if (confirmed.zone) value = normalizeAttendanceTimes(checked.value, confirmed.zone);
    else if (stored.timeZoneStatus === "unconfirmed") value = normalizeAttendanceTimes(checked.value, null);
    if (value !== checked.value) zoneFields = value;
  }

  const at = new Date().toISOString();
  const historyId = stored.historyId || recordId;
  const kept = { ...stored };
  for (const field of ["workingHours", "totalBreakTime", "dateSource", "calculation"]) delete kept[field];
  if (zoneFields) for (const field of TIME_ZONE_FIELDS) delete kept[field];
  // The sheet's own date, times and zone are the record of the import: set once, never rewritten
  // by an edit, so they stay available however often the values are corrected.
  const importSource = zoneFields?.source && !(official && stored.source) ? { source: zoneFields.source } : {};
  const next = {
    ...kept,
    ...Object.fromEntries(FIELDS.map((field) => [field, value[field] ?? ""])),
    ...(value.dateSource ? { dateSource: value.dateSource } : {}),
    ...(zoneFields ? Object.fromEntries([...TIME_ZONE_FIELDS, "sourceTimeZone"].filter((field) => zoneFields[field] !== undefined && !(official && field === "sourceTimeZone")).map((field) => [field, zoneFields[field]])) : {}),
    ...importSource,
    recordType: "dailyDetailed",
    historyId,
    version: Number(stored.version ?? 0) + 1,
    // The values as they were first saved, kept from the first edit onwards.
    original: stored.original || beforeValues,
    updatedAt: at,
    updatedBy: { id: actor.id, name: actor.name || "" },
  };
  // A decision about a conflict belongs to the values it was made on.
  if (["date", "attendanceStatus", "clockIn", "clockOut"].some((field) => String(next[field] || "") !== String(stored[field] || ""))) delete next.conflictReview;
  next.calculation = calculateAttendance(next);
  return { before, next, at, historyId };
};

const OPEN_CONFLICT = "This day has an unresolved attendance conflict. Use Confirm Absent or Confirm Worked first.";

const updateRecordOnly = async (id, { values = {}, version } = {}, actor) => {
  const recordId = checkId(id);
  const reference = attendanceRecords.doc(recordId);
  return firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) throw fail(404, "That attendance record was not found.");
    const stored = snapshot.data();
    checkVersion(stored, version);
    const { before, next, at, historyId } = revise(stored, values, recordId, actor);
    // An ordinary edit cannot make an open conflict disappear: that needs a decision and a reason.
    if (absentConflictOf(stored)?.state === "unresolved" && !absentConflictOf(next)) throw fail(409, OPEN_CONFLICT);

    const nextId = `${stored.employeeId}_${next.date}`;
    const moved = next.date !== stored.date;
    const target = moved ? attendanceRecords.doc(nextId) : reference;
    if (moved && (await transaction.get(target)).exists) {
      throw fail(409, `This employee already has a record for ${next.date}. It was not changed.`);
    }
    if (moved) {
      const ended = afterEmploymentProblem((await transaction.get(employees.doc(String(stored.employeeId)))).data(), next.date);
      if (ended) throw fail(400, `${ended} Nothing was changed.`);
    }

    // Read before writing, as a transaction requires. Payroll is reported to HR, never written here.
    const payroll = await payrollOf([stored, next], (item) => transaction.get(item));
    if (moved) {
      transaction.create(target, next);
      transaction.delete(reference);
    } else {
      transaction.set(reference, next);
    }
    addAudit(transaction, {
      action: "updated", recordId: moved ? nextId : recordId, previousRecordId: moved ? recordId : null,
      historyId, record: next, actor, at, source: "edit", before, after: valuesOf(next),
    });
    return { id: moved ? nextId : recordId, ...next, payroll };
  });
};

/**
 * HR's decision on a day recorded as Absent that has clock times: "absent" keeps the status (the
 * full-day deduction then applies), "worked" corrects it to the verified hours. A reason is required,
 * the decision is audited with the values before and after, and an unpaid payroll record of that
 * month is marked for recalculation. A Paid record is never touched.
 */
export const resolveConflict = async (id, { decision, reason, values = {}, version } = {}, actor) => {
  const recordId = checkId(id);
  if (!["absent", "worked"].includes(decision)) throw fail(400, "Choose Confirm Absent or Confirm Worked.");
  const why = String(reason || "").trim();
  if (why.length < 10 || why.length > 500) throw fail(400, "A reason of 10 to 500 characters is required.");
  const reference = attendanceRecords.doc(recordId);
  return firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) throw fail(404, "That attendance record was not found.");
    const stored = snapshot.data();
    checkVersion(stored, version);
    const conflict = absentConflictOf(stored);
    if (!conflict) throw fail(409, "This record has no attendance conflict to resolve.");
    if (conflict.state !== "unresolved") throw fail(409, "HR has already confirmed this day.");

    const month = String(stored.date).slice(0, 7);
    const payroll = payrollRecords.doc(`${stored.employeeId}_${month}`);
    const paid = await transaction.get(payroll);

    let revised;
    if (decision === "absent") {
      const before = valuesOf(stored);
      const at = new Date().toISOString();
      const historyId = stored.historyId || recordId;
      const next = {
        ...stored,
        historyId,
        version: Number(stored.version ?? 0) + 1,
        original: stored.original || Object.fromEntries(Object.entries(before).filter(([field]) => field !== "timeZone")),
        updatedAt: at,
        updatedBy: { id: actor.id, name: actor.name || "" },
      };
      revised = { before, next, at, historyId };
    } else {
      const status = String(values.attendanceStatus || "Present");
      if (!["Present", "Half day"].includes(status)) throw fail(400, "A worked day is recorded as Present or Half day.");
      // Only what HR verified: clock times and break (Hours optionally). The record's date is kept.
      revised = revise(stored, {
        attendanceStatus: status,
        clockIn: values.clockIn ?? stored.clockIn,
        clockOut: values.clockOut ?? stored.clockOut,
        breakSource: values.breakSource ?? stored.breakSource,
        hoursSource: values.hoursSource ?? "",
        productiveSource: "",
        confirmTimeZone: values.confirmTimeZone,
      }, recordId, actor);
      const next = revised.next;
      // HR has now verified this very date, with a reason, so the day/month question is answered.
      if (writtenDateOf(next)) next.dateConfirmation = { written: writtenDateOf(next), date: next.date, previousDate: next.date, at: revised.at, by: { id: actor.id, name: actor.name || "" }, reason: why };
      next.calculation = calculateAttendance(next);
      const sunday = new Date(`${next.date}T00:00:00Z`).getUTCDay() === 0;
      const { result, review, note } = next.calculation;
      if (!sunday && (!["full_day", "short"].includes(result) || review.length)) {
        throw fail(400, `The verified working hours cannot be calculated: ${review.join("; ") || note}.`);
      }
    }

    const { before, next, at, historyId } = revised;
    next.conflictReview = {
      decision, reason: why, at, by: { id: actor.id, name: actor.name || "" },
      date: next.date, clockIn: next.clockIn || "", clockOut: next.clockOut || "",
    };
    next.calculation = calculateAttendance(next);

    transaction.set(reference, next);
    addAudit(transaction, {
      action: decision === "absent" ? "confirmed_absent" : "confirmed_worked",
      recordId, historyId, record: next, actor, at, source: "conflict_review", before, after: valuesOf(next), reason: why,
    });
    let payrollEffect = "none";
    if (paid.exists && paid.data().paymentStatus === "Paid") payrollEffect = "paid_unchanged";
    else if (paid.exists) {
      payrollEffect = "recalculation_required";
      transaction.set(payroll, {
        ...paid.data(),
        recalculationRequired: { at, by: actor.name || actor.id, reason: `Attendance conflict resolved for ${next.date}` },
      });
    }
    return { ...withCalculation({ id: recordId, ...next }), payrollEffect };
  });
};

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

// The record as it would be on the sheet date HR confirmed. An unedited converted row is converted
// again from the sheet's own values; anything HR has since edited moves by the same number of days.
const onSheetDate = (stored, question, sheetDate) => {
  if (sheetDate === question.readAs) return { ...stored };
  const values = Object.fromEntries(FIELDS.map((field) => [field, stored[field] ?? ""]));
  const source = stored.source;
  const unedited = stored.timeZoneStatus === "official" && source && !stored.original;
  if (unedited) {
    const again = normalizeAttendanceTimes({ ...values, date: sheetDate, day: shortWeekday(sheetDate), clockIn: source.clockIn, clockOut: source.clockOut }, source.timeZone);
    const kept = { ...stored };
    for (const field of TIME_ZONE_FIELDS) delete kept[field];
    return { ...kept, ...again };
  }
  const date = addDays(stored.date, daysBetween(question.readAs, sheetDate));
  const moved = { ...stored, date, day: shortWeekday(date), ...(source ? { source: { ...source, date: sheetDate } } : {}) };
  if (stored.timeZoneStatus !== "official" || !stored.clockInAt) return moved;
  const again = normalizeAttendanceTimes({ ...values, date, day: shortWeekday(date) }, OFFICIAL_TIME_ZONE);
  return { ...moved, clockInAt: again.clockInAt, clockOutAt: again.clockOutAt, clockOutDate: again.clockOutDate, timeZoneStatus: again.timeZoneStatus, timeZoneReview: again.timeZoneReview };
};

/**
 * HR says which date a short date such as 03-12-26 meant. `sheetDate` is one of the two readings. A reason
 * is required; the choice, both dates, who and when are kept, and the record moves if its date changes.
 */
const confirmDateOnly = async (id, { sheetDate, reason, version } = {}, actor) => {
  const recordId = checkId(id);
  const why = reasonOf(reason);
  const reference = attendanceRecords.doc(recordId);
  return firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) throw fail(404, "That attendance record was not found.");
    const stored = snapshot.data();
    checkVersion(stored, version);
    const question = dateQuestionOf(stored);
    if (!question) throw fail(409, "This record has no date to confirm.");
    if (![question.readAs, question.other].includes(sheetDate)) throw fail(400, "Choose one of the two dates shown.");

    const at = new Date().toISOString();
    const historyId = stored.historyId || recordId;
    const before = valuesOf(stored);
    const next = onSheetDate(stored, question, sheetDate);
    if (next.date > officialToday()) throw fail(400, `${next.date} is in the future. Nothing was changed.`);
    Object.assign(next, {
      historyId,
      version: Number(stored.version ?? 0) + 1,
      original: stored.original || Object.fromEntries(Object.entries(before).filter(([field]) => field !== "timeZone")),
      updatedAt: at,
      updatedBy: { id: actor.id, name: actor.name || "" },
      dateConfirmation: { written: question.written, date: next.date, previousDate: stored.date, at, by: { id: actor.id, name: actor.name || "" }, reason: why },
    });
    const moved = next.date !== stored.date;
    if (moved) delete next.conflictReview;
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
    next.calculation = calculateAttendance(next);
    const nextId = `${stored.employeeId}_${next.date}`;
    const target = moved ? attendanceRecords.doc(nextId) : reference;
    if (moved && (await transaction.get(target)).exists) {
      throw fail(409, `This employee already has a record for ${next.date}. Check the two records first. Nothing was changed.`);
    }
    if (moved) {
      const ended = afterEmploymentProblem((await transaction.get(employees.doc(String(stored.employeeId)))).data(), next.date);
      if (ended) throw fail(400, `${ended} Nothing was changed.`);
    }
    const payroll = await payrollOf([stored, next], (item) => transaction.get(item));
    if (moved) {
      transaction.create(target, next);
      transaction.delete(reference);
    } else {
      transaction.set(reference, next);
    }
    addAudit(transaction, {
      action: "confirmed_date", recordId: moved ? nextId : recordId, previousRecordId: moved ? recordId : null,
      historyId, record: next, actor, at, source: "date_review", before, after: valuesOf(next), reason: why,
    });
    return { id: moved ? nextId : recordId, ...next, payroll };
  });
};

const EMPLOYEE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
// Each record is two writes (the delete and its audit entry), and one transaction takes 500.
export const MAX_DELETE = 200;
export const MAX_TARGET_DATES = 31;
const CHANGED = "The attendance records changed after you reviewed them. Nothing was changed. Review them again.";

const reasonOf = (reason) => {
  const why = String(reason || "").trim();
  if (why.length < 10 || why.length > 500) throw fail(400, "A reason of 10 to 500 characters is required.");
  return why;
};

// Saved payroll of the months touched. It is reported to HR and never written: a payroll saved from
// attendance is held by the payroll screen until HR reviews it, and a Paid one stays as it is.
const payrollOf = async (days, read) => {
  const months = new Map(days.map(({ employeeId, date }) => [`${employeeId}_${date.slice(0, 7)}`, { employeeId, month: date.slice(0, 7) }]));
  const found = await Promise.all([...months].map(async ([id, item]) => {
    const snapshot = await read(payrollRecords.doc(id));
    return snapshot.exists ? { ...item, status: snapshot.data().paymentStatus === "Paid" ? "paid" : "prepared" } : null;
  }));
  return found.filter(Boolean);
};

// The scope of a delete, checked: chosen records, or everything one employee has on a date or in a month.
const scopeOf = (scope, ids) => {
  const type = scope?.type;
  if (type === "records") {
    if (!ids.length) throw fail(400, "Choose at least one attendance record.");
    return { type, ids: [...new Set(ids.map(checkId))] };
  }
  if (!["date", "month"].includes(type)) throw fail(400, "Choose what to delete: selected records, a date or a month.");
  const employeeId = String(scope.employeeId || "");
  if (!EMPLOYEE_ID.test(employeeId)) throw fail(400, "Choose an employee.");
  if (type === "date") {
    if (!isValidAttendanceDate(scope.date)) throw fail(400, "Choose a valid date.");
    return { type, employeeId, date: scope.date };
  }
  if (!MONTH.test(String(scope.month || ""))) throw fail(400, "Choose a month and year.");
  return { type, employeeId, month: scope.month };
};

// What is saved now inside that scope, read from the database (never from the browser's copy).
const recordsIn = async (scope, read) => {
  if (scope.type === "records") {
    const snapshots = await Promise.all(scope.ids.map((id) => read(attendanceRecords.doc(id))));
    return snapshots.map((snapshot, index) => (snapshot.exists ? { id: scope.ids[index], data: snapshot.data() } : null)).filter(Boolean);
  }
  const snapshot = await read(attendanceRecords.where("employeeId", "==", scope.employeeId));
  const inScope = (date) => (scope.type === "date" ? date === scope.date : String(date).startsWith(`${scope.month}-`));
  return snapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() })).filter(({ data }) => inScope(data.date));
};

const summaryOf = ({ id, data }) => ({
  id, employeeId: data.employeeId, employeeName: data.employeeName || "", date: data.date,
  attendanceStatus: data.attendanceStatus || "", clockIn: data.clockIn || "", clockOut: data.clockOut || "",
  version: Number(data.version ?? 0), conflict: absentConflictOf(data)?.state === "unresolved",
});
const byPersonAndDate = (a, b) => a.employeeName.localeCompare(b.employeeName) || a.date.localeCompare(b.date);
const tooMany = (count) => {
  if (count > MAX_DELETE) throw fail(400, `Delete no more than ${MAX_DELETE} records at a time.`);
};
const directRead = (reference) => reference.get();

/** Exactly what a delete would remove. Saves nothing. */
export const previewDelete = async ({ scope, ids } = {}) => {
  const checked = scopeOf(scope, Array.isArray(ids) ? ids : []);
  if (checked.ids) tooMany(checked.ids.length);
  const records = (await recordsIn(checked, directRead)).map(summaryOf).sort(byPersonAndDate);
  return { count: records.length, records, payroll: await payrollOf(records, directRead) };
};

/**
 * Deletes exactly the records HR reviewed (`records`: [{ id, version }]), all of them or none. If the
 * scope now holds anything else, or a record was edited since, nothing is deleted.
 */
const deleteRecordsOnly = async ({ scope, records, reason } = {}, actor) => {
  if (!Array.isArray(records) || !records.length) throw fail(400, "There are no records to delete.");
  tooMany(records.length);
  const reviewed = new Map(records.map((item) => [checkId(item?.id), Number(item?.version ?? 0)]));
  const checked = scopeOf(scope, [...reviewed.keys()]);
  const why = reasonOf(reason);
  return firestore.runTransaction(async (transaction) => {
    const read = (reference) => transaction.get(reference);
    const found = await recordsIn(checked, read);
    if (checked.type === "records" && !found.length) throw fail(404, "That attendance record was not found.");
    if (found.length !== reviewed.size || found.some(({ id, data }) => reviewed.get(id) !== Number(data.version ?? 0))) {
      throw fail(409, CHANGED);
    }
    const payroll = await payrollOf(found.map(({ data }) => data), read);
    const at = new Date().toISOString();
    const batch = { id: randomUUID(), operation: `delete_${checked.type}`, recordsAffected: found.length, ...(checked.month ? { month: checked.month } : {}) };
    for (const { id, data } of found) {
      addAudit(transaction, {
        action: "deleted", recordId: id, historyId: data.historyId || id, record: data, actor, at,
        source: "delete", before: valuesOf(data), reason: why, batch,
      });
      transaction.delete(attendanceRecords.doc(id));
    }
    return { deleted: found.length, ids: found.map(({ id }) => id), payroll };
  });
};

export const deleteRecord = async (id, { version, reason } = {}, actor) => {
  const recordId = checkId(id);
  await deleteRecords({ scope: { type: "records" }, records: [{ id: recordId, version }], reason }, actor);
  return { id: recordId };
};

// The values one edit can carry to other days. The date and weekday belong to each day itself.
const APPLIED = ["clockIn", "clockOut", "attendanceStatus", "leave", "hoursSource", "breakSource", "productiveSource"];

const outcomeOf = (record) => {
  const { result, review = [], actualHours, note } = record.calculation || {};
  return { result, review, actualHours, note };
};

// A day with no record gets the edited day's values, held to the same rules as a day HR types in.
const newDay = (source, date, employee, actor, at) => {
  if (date > officialToday()) return { problem: "This date is in the future." };
  if (source.timeZoneStatus !== "official") return { problem: "Confirm the time zone of the edited day before adding new days from it." };
  if (!employee) return { problem: "The employee was not found, so no new day can be added." };
  const ended = afterEmploymentProblem(employee, date);
  if (ended) return { problem: ended };
  const input = Object.fromEntries(APPLIED.map((field) => [field, String(source[field] ?? "")]));
  const checked = validateAttendanceRecord(
    { ...input, recordType: "dailyDetailed", employeeId: source.employeeId, date, day: shortWeekday(date) },
    { requireClocks: true },
  );
  if (checked.error) return { problem: checked.error };
  const value = normalizeAttendanceTimes(checked.value, OFFICIAL_TIME_ZONE);
  return {
    data: {
      ...value,
      calculation: calculateAttendance(value),
      historyId: randomUUID(),
      version: 0,
      employeeId: source.employeeId,
      employeeName: String(employee.name || "").trim(),
      employeeEmail: String(employee.email || "").trim().toLowerCase(),
      department: String(employee.department || "").trim() || "Unassigned",
      importedAt: at,
      importedBy: actor.id,
    },
  };
};

// Everything one "apply to other dates" would do, worked out from what is saved now. Reads only.
const planApply = async (recordId, { values = {}, version, dates } = {}, actor, read) => {
  const snapshot = await read(attendanceRecords.doc(recordId));
  if (!snapshot.exists) throw fail(404, "That attendance record was not found.");
  const stored = snapshot.data();
  checkVersion(stored, version);
  if (absentConflictOf(stored)?.state === "unresolved") throw fail(409, OPEN_CONFLICT);
  const source = revise(stored, values, recordId, actor);
  if (source.next.date !== stored.date) throw fail(400, "Change the date on its own, without applying it to other dates.");

  const current = valuesOf(stored);
  const changes = Object.fromEntries(APPLIED
    .filter((field) => values[field] !== undefined && String(values[field]) !== String(current[field]))
    .map((field) => [field, String(values[field])]));
  if (!Object.keys(changes).length) throw fail(400, "Change at least one value before applying it to other dates.");

  if (!Array.isArray(dates) || !dates.length) throw fail(400, "Choose at least one other date.");
  const chosen = [...new Set(dates.map(String))].sort();
  if (chosen.length > MAX_TARGET_DATES) throw fail(400, `Choose no more than ${MAX_TARGET_DATES} dates.`);
  if (chosen.some((date) => !isValidAttendanceDate(date))) throw fail(400, "Every chosen date must be a valid date.");
  if (chosen.includes(stored.date)) throw fail(400, "The day you are editing is already included. Choose other dates.");

  const employee = (await read(employees.doc(String(stored.employeeId)))).data();
  const targets = [];
  for (const date of chosen) {
    const id = `${stored.employeeId}_${date}`;
    const existing = await read(attendanceRecords.doc(id));
    if (!existing.exists) {
      const made = newDay(source.next, date, employee, actor, source.at);
      const problem = made.problem || (absentConflictOf(made.data) ? "Absent with clock times is a conflict." : "");
      targets.push(problem
        ? { id, date, action: "blocked", version: null, problem }
        : { id, date, action: "create", version: null, data: made.data, after: valuesOf(made.data), outcome: outcomeOf(made.data) });
      continue;
    }
    const target = existing.data();
    const base = { id, date, version: Number(target.version ?? 0), before: valuesOf(target) };
    if (absentConflictOf(target)?.state === "unresolved") {
      targets.push({ ...base, action: "blocked", problem: "This day has an unresolved attendance conflict. Decide it first." });
      continue;
    }
    if (Object.entries(changes).every(([field, value]) => String(base.before[field]) === value)) {
      targets.push({ ...base, action: "unchanged", after: base.before, outcome: outcomeOf(withCalculation(target)) });
      continue;
    }
    try {
      const revised = revise(target, { ...changes, confirmTimeZone: values.confirmTimeZone }, id, actor);
      if (absentConflictOf(revised.next)) targets.push({ ...base, action: "blocked", problem: "This would record Absent with clock times, which is a conflict." });
      else targets.push({ ...base, action: "update", data: revised.next, historyId: revised.historyId, after: valuesOf(revised.next), outcome: outcomeOf(revised.next) });
    } catch (error) {
      if (!error.statusCode) throw error;
      targets.push({ ...base, action: "blocked", problem: error.message });
    }
  }
  const written = targets.filter((target) => target.data);
  const payroll = await payrollOf([stored, ...written.map(({ date }) => ({ employeeId: stored.employeeId, date }))], read);
  return { stored, source, changes, targets, written, payroll };
};

const publicPlan = ({ stored, source, changes, targets, payroll }) => ({
  employeeId: stored.employeeId,
  employeeName: stored.employeeName || "",
  date: stored.date,
  changes,
  current: { before: source.before, after: valuesOf(source.next), outcome: outcomeOf(source.next) },
  targets: targets.map(({ date, action, version, before, after, outcome, problem }) => ({ date, action, version, before, after, outcome, problem })),
  payroll,
});

/** What applying an edit to other dates would change. Saves nothing. */
export const previewApply = async (id, body, actor) => publicPlan(await planApply(checkId(id), body, actor, directRead));

/**
 * Saves the edited day and applies the same changes to the chosen dates, all or nothing. Needs a
 * reason, the target versions HR reviewed (`reviewed`: [{ date, version|null }]) and, when saved
 * records would change, `overwrite: true`.
 */
const applyToDatesOnly = async (id, body = {}, actor) => {
  const recordId = checkId(id);
  const why = reasonOf(body.reason);
  return firestore.runTransaction(async (transaction) => {
    const plan = await planApply(recordId, body, actor, (reference) => transaction.get(reference));
    const { stored, source, targets, written, payroll } = plan;
    const blocked = targets.find((target) => target.action === "blocked");
    if (blocked) throw fail(409, `${blocked.date}: ${blocked.problem} Nothing was changed.`);
    const reviewed = new Map((Array.isArray(body.reviewed) ? body.reviewed : []).map((item) => [item?.date, item?.version ?? null]));
    if (targets.some((target) => !reviewed.has(target.date) || reviewed.get(target.date) !== target.version)) throw fail(409, CHANGED);
    if (written.some((target) => target.action === "update") && body.overwrite !== true) {
      throw fail(400, "Confirm that the saved records on the chosen dates may be overwritten.");
    }

    const batch = { id: randomUUID(), operation: "bulk_edit", recordsAffected: written.length + 1, sourceDate: stored.date };
    const common = { actor, at: source.at, source: "bulk_edit", reason: why, batch };
    transaction.set(attendanceRecords.doc(recordId), source.next);
    addAudit(transaction, { ...common, action: "updated", recordId, historyId: source.historyId, record: source.next, before: source.before, after: valuesOf(source.next) });
    for (const target of written) {
      const reference = attendanceRecords.doc(target.id);
      if (target.action === "create") {
        transaction.create(reference, target.data);
        addAudit(transaction, { ...common, action: "created", recordId: target.id, historyId: target.data.historyId, record: target.data, after: target.after });
      } else {
        transaction.set(reference, target.data);
        addAudit(transaction, { ...common, action: "updated", recordId: target.id, historyId: target.historyId, record: target.data, before: target.before, after: target.after });
      }
    }
    const count = (action) => written.filter((target) => target.action === action).length;
    return { updated: count("update") + 1, created: count("create"), unchanged: targets.length - written.length, payroll };
  });
};

// Saved, unpaid payroll of the months a change touched must be reviewed before it can be paid.
const database = { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) };
const thenReviewPayroll = (change) => async (...args) => {
  const result = await change(...args);
  const actor = args.at(-1);
  for (const item of result?.payroll || []) {
    if (item.status === "prepared") await flagPayrollReview(database, { employeeId: item.employeeId, months: [item.month], kind: "attendance", by: actor?.name || actor?.id || "HR" });
  }
  return result;
};
export const confirmDate = thenReviewPayroll(confirmDateOnly);
export const applyToDates = thenReviewPayroll(applyToDatesOnly);
export const deleteRecords = thenReviewPayroll(deleteRecordsOnly);
export const updateRecord = thenReviewPayroll(updateRecordOnly);
