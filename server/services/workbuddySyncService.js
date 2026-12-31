// What WorkBuddy sends (one way: WorkBuddy sends, HRMS receives). Two rules hold everywhere:
//   - what WorkBuddy sent is kept as sent, under `workbuddy`, next to the values HRMS uses;
//   - what HR changed in HRMS is never overwritten by a later send.
// Sending the same thing again changes nothing, so WorkBuddy can safely retry.
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { firestore } from "../config/firebase.js";
import { createUserService, updateUserService } from "./userService.js";
import { readDepartmentNames } from "./departmentService.js";
import { addAudit, valuesOf } from "./attendanceRecordService.js";
import { flagPayrollReview } from "./payrollReviewFlags.js";
import { calculateAttendance } from "../utils/attendanceCalculation.js";
import { isValidAttendanceDate } from "../utils/attendanceValidation.js";
import { afterEmploymentProblem } from "../utils/employmentEnd.js";
import { workingDatesBetween } from "../utils/leaveDays.js";
import { CULTURAL_LEAVE_TYPE, PERSONAL_LEAVE_TYPE } from "../utils/leavePolicy.js";
import { findOverlappingLeave, formatLeaveNumber, nextLeaveNumber } from "../utils/leaveRequestImport.js";
import { normalizeEmployeeEmail } from "../utils/employeeDirectory.js";
import { canonicalDepartment } from "../utils/departments.js";
import { formatClockMinutes, OFFICIAL_TIME_ZONE, shortWeekday, zonedParts } from "../utils/officialTime.js";

export const MAX_ITEMS = 200;
export const FIRST_DATE = "2027-01-01";
const ACTOR = { id: "workbuddy", name: "WorkBuddy" };
const OVERTIME_STATUSES = ["none", "pending", "approved", "rejected"];

const employees = firestore.collection("employees");
const attendanceRecords = firestore.collection("attendanceRecords");
const attendanceAudit = firestore.collection("attendanceAuditLog");
const payrollRecords = firestore.collection("payrollRecords");
const leaves = firestore.collection("leaveRequests");
const leaveCounter = firestore.collection("leaveRequestCounters").doc("sequence");

const refuse = (message) => Object.assign(new Error(message), { statusCode: 422 });
const text = (value) => String(value ?? "").trim();
const externalIdOf = (item) => {
  const id = text(item?.externalId);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw refuse("externalId is missing or not valid.");
  return id;
};

const linkedTo = async (externalId) => {
  const snapshot = await employees.where("workbuddy.externalId", "==", externalId).get();
  if (snapshot.size > 1) throw refuse("More than one HRMS employee carries this externalId. HR must check.");
  return snapshot.empty ? null : { id: snapshot.docs[0].id, ...snapshot.docs[0].data() };
};

/* ---------- Employees ---------- */

const sentEmployee = (item) => {
  const sent = {
    externalId: externalIdOf(item),
    employeeCode: text(item.employeeCode),
    name: text(item.name),
    email: normalizeEmployeeEmail(item.email),
    department: text(item.department),
    status: text(item.status).toLowerCase(),
  };
  if (!sent.name || !sent.email) throw refuse("name and email are required.");
  if (!["active", "inactive"].includes(sent.status)) throw refuse('status must be "active" or "inactive".');
  return sent;
};
const hrmsStatus = (status) => (status === "active" ? "Active" : "Not Active");
const sameText = (left, right) => text(left).toLowerCase() === text(right).toLowerCase();

// Which HRMS values a send may change: only those WorkBuddy itself changed, and only where HR had
// not put something different there.
const changesFor = (employee, sent, department) => {
  // HR accounts and archived employees are managed in HRMS only.
  if (employee.role === "HR" || employee.status === "Archived") return {};
  const before = employee.workbuddy;
  const changes = {};
  if (before) {
    for (const field of ["name", "email"]) {
      if (sent[field] && !sameText(sent[field], before[field]) && sameText(employee[field], before[field])) changes[field] = sent[field];
    }
    if (department && !sameText(sent.department, before.department) && sameText(employee.department, before.department)) changes.department = department;
  }
  // Nobody has given this person a department yet, so WorkBuddy's one fills the gap.
  if (department && !text(employee.department)) changes.department = department;
  const statusChanged = before ? before.status !== sent.status : sent.status === "inactive";
  const hrKeptStatus = before && employee.status !== hrmsStatus(before.status);
  if (statusChanged && !hrKeptStatus && employee.status !== hrmsStatus(sent.status)) changes.status = hrmsStatus(sent.status);
  return changes;
};

// WorkBuddy's department as HRMS spells it, or "" when it has none or one that is not on the HRMS list.
const departmentOf = async (sent) => {
  if (!sent.department) return "";
  const inUse = (await employees.get()).docs.map((doc) => doc.data().department);
  return canonicalDepartment(sent.department, inUse, await readDepartmentNames(firestore)) || "";
};

// Deleted in WorkBuddy. Nothing is removed or changed here: HR is asked on the Employees page.
const noteRemoval = async (item) => {
  const employee = await linkedTo(externalIdOf(item));
  if (!employee || employee.workbuddyRemoval || employee.status === "Archived") return;
  const removedAt = new Date(instant(item.removedAt, "removedAt")).toISOString();
  await employees.doc(employee.id).update({ workbuddyRemoval: { removedAt, decision: "" } });
};

const saveEmployee = async (item) => {
  if (text(item.status).toLowerCase() === "removed") return noteRemoval(item);
  const sent = sentEmployee(item);
  let employee = await linkedTo(sent.externalId);
  if (!employee) {
    const byEmail = (await employees.get()).docs.filter((doc) => normalizeEmployeeEmail(doc.data().email) === sent.email);
    if (byEmail.length > 1) throw refuse("This email matches more than one HRMS employee. HR must check.");
    if (byEmail.length) {
      employee = { id: byEmail[0].id, ...byEmail[0].data() };
      // Made again in WorkBuddy after being deleted there: the same person, under a new id.
      if (employee.workbuddy && !employee.workbuddyRemoval) throw refuse("This email belongs to an employee linked to another WorkBuddy account.");
    }
  }
  if (!employee) {
    // No login and no HR role: WorkBuddy cannot give access to HRMS. Without a department the
    // person is still added, and the Employees page asks HR to choose one.
    const created = await createUserService(
      { name: sent.name, email: sent.email, department: await departmentOf(sent), role: "Employee", status: hrmsStatus(sent.status) },
      { allowNoDepartment: true },
    );
    await employees.doc(created.id).update({ workbuddy: sent });
    return;
  }
  if (isDeepStrictEqual(employee.workbuddy, sent)) return;
  const changes = changesFor(employee, sent, await departmentOf(sent));
  if (Object.keys(changes).length) await updateUserService(employee.id, changes, ACTOR.name, { actor: ACTOR });
  await employees.doc(employee.id).update({ workbuddy: sent, ...(employee.workbuddyRemoval ? { workbuddyRemoval: null } : {}) });
};

/* ---------- Leave ---------- */

// WorkBuddy's leave types in HRMS terms. "Company Vacation" is the company's paid days: HRMS itself
// tells the fixed holidays from the two cultural days by the date. Every other leave is unpaid.
const LEAVE_POLICIES = {
  vacation: "cultural", cultural: "cultural",
  sick: "personal", personal: "personal", emergency: "personal", bereavement: "personal",
};
const POLICY_NAMES = { cultural: CULTURAL_LEAVE_TYPE, personal: PERSONAL_LEAVE_TYPE };

const sentLeave = (item) => {
  const sent = {
    externalId: externalIdOf(item),
    externalRequestId: text(item.externalRequestId),
    type: text(item.type).toLowerCase(),
    startDate: text(item.startDate),
    endDate: text(item.endDate),
    halfDay: Number(item.days) > 0 && Number(item.days) < 1,
    reason: text(item.reason).slice(0, 500),
    status: text(item.status).toLowerCase(),
    approvedAt: text(item.approvedAt),
    approvedBy: text(item.approvedBy).slice(0, 100),
  };
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(sent.externalRequestId)) throw refuse("externalRequestId is missing or not valid.");
  if (!["approved", "cancelled"].includes(sent.status)) throw refuse('status must be "approved" or "cancelled".');
  if (!Object.hasOwn(LEAVE_POLICIES, sent.type)) throw refuse(`type must be one of: ${Object.keys(LEAVE_POLICIES).join(", ")}.`);
  if (!isValidAttendanceDate(sent.startDate) || !isValidAttendanceDate(sent.endDate) || sent.endDate < sent.startDate) throw refuse("startDate and endDate must be dates (YYYY-MM-DD), in order.");
  if (sent.startDate < FIRST_DATE) throw refuse(`Leave is accepted from ${FIRST_DATE}.`);
  if (sent.halfDay && sent.startDate !== sent.endDate) throw refuse("A half day must start and end on the same date.");
  // Without the time of approval a paid day cannot be told from one approved too late.
  if (sent.status === "approved") sent.approvedAt = new Date(instant(item.approvedAt, "approvedAt")).toISOString();
  return sent;
};

const monthsOf = (dates) => [...new Set(dates.map((date) => date.slice(0, 7)))];

const saveLeave = async (item) => {
  const sent = sentLeave(item);
  const employee = await linkedTo(sent.externalId);
  if (!employee) throw refuse("No HRMS employee has this externalId. Send the employee first.");
  const dates = workingDatesBetween(sent.startDate, sent.endDate);
  if (!dates.length) throw refuse("These dates have no working day.");
  if (sent.status === "approved") {
    const ended = afterEmploymentProblem(employee, sent.endDate);
    if (ended) throw refuse(ended);
  }
  const reference = leaves.doc(`workbuddy_${sent.externalRequestId}`);
  const policyId = LEAVE_POLICIES[sent.type];

  const months = await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const stored = snapshot.exists ? snapshot.data() : null;
    if (stored && stored.employeeId !== employee.id) throw refuse("This externalRequestId belongs to another employee.");
    if (stored && isDeepStrictEqual(stored.workbuddy, sent)) return [];
    // Cancelled before it ever reached HRMS: there is nothing to undo.
    if (!stored && sent.status === "cancelled") return [];

    const touched = monthsOf([...dates, ...(stored ? workingDatesBetween(stored.startDate, stored.endDate) : [])]);
    for (const month of touched) {
      const payroll = await transaction.get(payrollRecords.doc(`${employee.id}_${month}`));
      if (payroll.exists && payroll.data().paymentStatus === "Paid") throw refuse(`${month} is already paid. HR must adjust it in HRMS.`);
    }
    const at = new Date().toISOString();
    if (sent.status === "cancelled") {
      transaction.update(reference, { status: "Cancelled", workbuddy: sent, updatedAt: at });
      return touched;
    }

    const own = (await transaction.get(leaves.where("employeeId", "==", employee.id))).docs
      .filter((doc) => doc.id !== reference.id).map((doc) => ({ id: doc.id, ...doc.data() }));
    const candidate = { employeeId: employee.id, startDate: sent.startDate, endDate: sent.endDate };
    // Two half days of one date are allowed: together they are that one day.
    const overlapping = own.filter((other) => findOverlappingLeave([other], candidate));
    const otherHalf = sent.halfDay && overlapping.length === 1 && Number(overlapping[0].days) === 0.5
      && overlapping[0].startDate === sent.startDate && overlapping[0].endDate === sent.endDate;
    if (overlapping.length && !otherHalf) throw refuse("HRMS already has a leave request for some of these days. HR must check it.");

    const values = {
      type: POLICY_NAMES[policyId],
      leavePolicyId: policyId,
      startDate: sent.startDate,
      endDate: sent.endDate,
      days: sent.halfDay ? 0.5 : dates.length,
      reason: sent.reason,
      status: "Approved",
      reviewedBy: sent.approvedBy || ACTOR.name,
      reviewedAt: sent.approvedAt,
      workbuddy: sent,
      updatedAt: at,
    };
    if (stored) {
      transaction.update(reference, values);
      return touched;
    }
    const counter = await transaction.get(leaveCounter);
    const history = counter.exists ? [] : (await transaction.get(leaves)).docs.map((doc) => doc.data());
    const number = nextLeaveNumber(counter.exists ? counter.data()?.nextNumber : null, history);
    if (counter.exists) transaction.update(leaveCounter, { nextNumber: number + 1 });
    else transaction.create(leaveCounter, { nextNumber: number + 1 });
    transaction.create(reference, {
      ...values,
      employeeId: employee.id,
      leaveNumber: formatLeaveNumber(number),
      sourceType: "workbuddy",
      sourceName: ACTOR.name,
      externalRequestId: sent.externalRequestId,
      createdBy: ACTOR.id,
      createdAt: at,
      attachment: null,
      attachmentMime: null,
    });
    return touched;
  });
  if (months.length) {
    await flagPayrollReview({ collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) }, { employeeId: employee.id, months, kind: "leave", by: ACTOR.name });
  }
};

/* ---------- Attendance ---------- */

const instant = (value, label) => {
  const time = typeof value === "string" && /(Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(time)) throw refuse(`${label} must be a time with its zone, such as 2027-01-04T14:00:00Z.`);
  return time;
};
const seconds = (value, label) => {
  const number = value ?? 0;
  if (!Number.isInteger(number) || number < 0 || number > 86400) throw refuse(`${label} must be a whole number of seconds.`);
  return number;
};
// "8:30" when it is whole minutes, otherwise "30601s", so no second is lost.
const duration = (value) => (value % 60 ? `${value}s` : `${Math.floor(value / 3600)}:${String((value % 3600) / 60).padStart(2, "0")}`);

// Replaceable so that tests can use fixed dates.
export const clock = { now: () => Date.now() };
// How far the sender's clock may run ahead of this server's.
const CLOCK_SKEW_MS = 5 * 60 * 1000;

const sentAttendance = (item) => {
  const externalId = externalIdOf(item);
  if (!isValidAttendanceDate(item.date)) throw refuse("date must use YYYY-MM-DD.");
  if (item.date < FIRST_DATE) throw refuse(`Attendance is accepted from ${FIRST_DATE}.`);
  const start = instant(item.clockIn, "clockIn");
  const end = item.clockOut === null || item.clockOut === undefined ? null : instant(item.clockOut, "clockOut");
  if (zonedParts(start, OFFICIAL_TIME_ZONE).date !== item.date) throw refuse("date must be the New York date of clockIn.");
  if (end !== null && (end <= start || end - start > 86400000)) throw refuse("clockOut must be after clockIn and within 24 hours of it.");
  if ((end ?? start) > clock.now() + CLOCK_SKEW_MS) throw refuse("clockIn and clockOut cannot be in the future.");
  const overtimeStatus = text(item.overtimeStatus || "none").toLowerCase();
  if (!OVERTIME_STATUSES.includes(overtimeStatus)) throw refuse(`overtimeStatus must be one of: ${OVERTIME_STATUSES.join(", ")}.`);
  const sent = {
    externalId,
    date: item.date,
    clockIn: new Date(start).toISOString(),
    clockOut: end === null ? null : new Date(end).toISOString(),
    workedSeconds: seconds(item.workedSeconds, "workedSeconds"),
    breakSeconds: seconds(item.breakSeconds, "breakSeconds"),
    overtimeSeconds: seconds(item.overtimeSeconds, "overtimeSeconds"),
    approvedOvertimeSeconds: seconds(item.approvedOvertimeSeconds, "approvedOvertimeSeconds"),
    overtimeStatus,
  };
  if (end !== null && sent.workedSeconds > Math.ceil((end - start) / 1000)) throw refuse("workedSeconds is longer than the time between clockIn and clockOut.");
  return sent;
};

// The HRMS record those values make, in the same shape as an imported day.
const recordValues = (sent) => {
  const start = Date.parse(sent.clockIn);
  const end = sent.clockOut === null ? null : Date.parse(sent.clockOut);
  const out = end === null ? null : zonedParts(end, OFFICIAL_TIME_ZONE);
  // Everything between the first Clock In and the last Clock Out that was not worked: breaks and gaps.
  const notWorked = end === null ? 0 : Math.max(0, Math.round((end - start) / 1000) - sent.workedSeconds);
  return {
    recordType: "dailyDetailed",
    date: sent.date,
    day: shortWeekday(sent.date),
    clockIn: formatClockMinutes(zonedParts(start, OFFICIAL_TIME_ZONE).minutes),
    clockOut: out ? formatClockMinutes(out.minutes) : "",
    attendanceStatus: out ? "Present" : "No clock out",
    leave: "",
    hoursSource: "",
    breakSource: out ? duration(notWorked) : "",
    productiveSource: out ? duration(sent.workedSeconds) : "",
    timeZone: OFFICIAL_TIME_ZONE,
    timeZoneStatus: "official",
    sourceTimeZone: OFFICIAL_TIME_ZONE,
    clockInAt: sent.clockIn,
    ...(out ? { clockOutAt: sent.clockOut, clockOutDate: out.date } : {}),
    clockOutNextDayInferred: false,
  };
};

// HR has decided something about this day, or it did not come from WorkBuddy in the first place.
const heldByHr = (stored) => !stored.fromWorkbuddy || Boolean(stored.updatedBy || stored.conflictReview);

const saveAttendance = async (item) => {
  const sent = sentAttendance(item);
  const employee = await linkedTo(sent.externalId);
  if (!employee) throw refuse("No HRMS employee has this externalId. Send the employee first.");
  const ended = afterEmploymentProblem(employee, sent.date);
  if (ended) throw refuse(ended);

  const recordId = `${employee.id}_${sent.date}`;
  const reference = attendanceRecords.doc(recordId);
  const month = sent.date.slice(0, 7);
  const changed = await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const stored = snapshot.exists ? snapshot.data() : null;
    if (stored && isDeepStrictEqual(stored.workbuddy, sent)) return false;
    const payroll = await transaction.get(payrollRecords.doc(`${employee.id}_${month}`));
    if (payroll.exists && payroll.data().paymentStatus === "Paid") throw refuse(`${month} is already paid. HR must adjust it in HRMS.`);
    const at = new Date().toISOString();

    if (stored && heldByHr(stored)) {
      transaction.update(reference, { workbuddy: sent, workbuddyReceivedAt: at });
      return false;
    }
    if (!stored) {
      // A day HR deleted or moved to another date stays that way.
      const [removed, moved] = await Promise.all([
        transaction.get(attendanceAudit.where("recordId", "==", recordId)),
        transaction.get(attendanceAudit.where("previousRecordId", "==", recordId)),
      ]);
      if (!moved.empty || removed.docs.some((doc) => doc.data().action === "deleted")) {
        throw refuse("HR removed this day in HRMS, so it was not added again.");
      }
    }
    const values = recordValues(sent);
    const next = {
      ...(stored || {
        employeeId: employee.id,
        employeeName: text(employee.name),
        employeeEmail: normalizeEmployeeEmail(employee.email),
        department: text(employee.department) || "Unassigned",
        historyId: randomUUID(),
        importedAt: at,
        importedBy: ACTOR.id,
      }),
      ...values,
      fromWorkbuddy: true,
      version: stored ? Number(stored.version ?? 0) + 1 : 0,
      workbuddy: sent,
      workbuddyReceivedAt: at,
    };
    if (!values.clockOutAt) {
      delete next.clockOutAt;
      delete next.clockOutDate;
    }
    next.calculation = calculateAttendance(next);
    transaction.set(reference, next);
    addAudit(transaction, {
      action: stored ? "updated" : "created", recordId, historyId: next.historyId, record: next, source: "workbuddy",
      actor: ACTOR, at, before: stored ? valuesOf(stored) : null, after: valuesOf(next),
    });
    return true;
  });
  if (changed) {
    await flagPayrollReview({ collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) }, { employeeId: employee.id, months: [month], kind: "attendance", by: ACTOR.name });
  }
};

// One at a time, so two items for the same person or day cannot race each other.
const receive = (save) => async (items) => {
  let saved = 0;
  const failed = [];
  for (const item of items) {
    try {
      await save(item || {});
      saved += 1;
    } catch (error) {
      // A fault of our own stops the request, so WorkBuddy retries it instead of dropping the item.
      if (!Number.isInteger(error.statusCode) || error.statusCode >= 500) throw error;
      failed.push({ externalId: text(item?.externalId), ...(item?.date ? { date: text(item.date) } : {}), reason: error.message });
    }
  }
  return { saved, failed };
};

export const receiveEmployees = receive(saveEmployee);
export const receiveAttendance = receive(saveAttendance);
export const receiveLeave = receive(saveLeave);
