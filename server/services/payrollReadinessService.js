// Read-only payroll readiness (Phase 3A.4). For one month: who could be calculated, what blocks whom, what HR should
// know, and a preview of the amounts. It WRITES NOTHING: no payroll record, snapshot, status, attendance or message.
//
// One employee's blocker never affects another employee. There is no override and no manual exception (D24).
// The last working date (D1e) is a warning and a Not Active status (D21e) is information: neither blocks or changes
// an amount. Leave is paid only where the company leave policy grants it (utils/leaveEntitlement.js).
// "evaluate" is the one evaluation of an employee's month: readiness and the saved calculation both use it.
import { CUTOVER_MONTH, currentOfficialMonth, isSystemMonth, isValidMonth, datesInMonth, workingDaysInMonth } from "../utils/payrollPeriod.js";
import { classifyLeave, holidaysIn, leaveByDate } from "../utils/leaveEntitlement.js";
import { leaveConflictsOf } from "../utils/leaveConflict.js";
import { officialToday } from "../utils/officialTime.js";
import { fromCents, toCents } from "../utils/money.js";
import { conflictBlocker, conflictDaysOf } from "../utils/attendanceConflict.js";
import { employeeBankCompletionMissing } from "../utils/employeeDirectory.js";
import { CONFLICT_BLOCKER, calculatePay } from "./payrollEngine.js";

const REAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateText = (value) => (REAL_DATE.test(String(value || "").trim()) ? String(value).trim() : "");
const failure = (statusCode, message) => Object.assign(new Error(message), { statusCode });

export const READINESS_NOTICES = Object.freeze([
  "Preview only: nothing is saved, finalized or paid.",
  "Only leave the company leave policy grants is paid; all other approved leave is unpaid. Pending leave has no effect.",
  "A past working day without attendance is an unpaid Leave Day. No attendance or leave record is created.",
]);

/**
 * The start date HR's records give: the employee joining date and the earliest saved employment contract (a later
 * contract is a renewal, not a new start). The system never picks between records that disagree.
 */
export const startDateOf = (employee, contracts) => {
  const joining = dateText(employee.joiningDate);
  const contractStarts = [...new Set(contracts.map((item) => dateText(item.contract?.startDate)).filter(Boolean))].sort();
  if (joining) {
    if (contractStarts.length && contractStarts[0] !== joining) return { state: "conflict", joiningDate: joining, contractStartDates: contractStarts };
    return { state: "known", date: joining };
  }
  if (contractStarts.length === 0) return { state: "missing" };
  if (contractStarts.length > 1) return { state: "conflict", joiningDate: "", contractStartDates: contractStarts };
  return { state: "known", date: contractStarts[0] };
};

const startDateBlocker = (start) => (start.state === "missing"
  ? { code: "START_DATE_MISSING", message: "No record has a start date.", action: "Set the joining date in Employee Edit with its source." }
  : { code: "START_DATE_CONFLICT", message: `The joining date (${start.joiningDate || "not set"}) and the employment contract (${start.contractStartDates.join(", ")}) disagree.`, action: "Correct the records; the system does not choose." });

export const createPayrollReadinessService = ({ database, terms, today = currentOfficialMonth }) => {
  const collection = (name) => database.collection(name);
  const rows = async (query) => (await query.get()).docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  const owned = (name, employeeId) => rows(collection(name).where("employeeId", "==", employeeId));

  const evaluate = async (employee, period) => {
    const monthDates = datesInMonth(period);
    const first = monthDates[0];
    const last = monthDates.at(-1);
    const summary = { id: employee.id, name: employee.name || "", department: employee.department || "Unassigned", employmentStatus: employee.status || "" };
    const blockers = [];
    const warnings = [];
    const notes = [];

    const record = await collection("payrollRecords").doc(`${employee.id}_${period}`).get();
    if (record.exists && record.data()?.paymentStatus === "Paid") {
      return { ...summary, state: "paid", blockers, warnings, notes: [{ code: "PAYROLL_ALREADY_PAID", message: "A Paid record exists for this month. It is never changed." }], preview: null, calculation: null, leaveConflicts: [] };
    }

    const contracts = (await rows(collection("employmentContracts").where("partyType", "==", "employee").where("partyId", "==", employee.id)));
    const start = startDateOf(employee, contracts);
    if (start.state === "known" && start.date > last) {
      return { ...summary, state: "not_employed", blockers, warnings, notes: [{ code: "STARTS_LATER", message: `Employment starts on ${start.date}, after this month.` }], preview: null, calculation: null, leaveConflicts: [] };
    }
    if (start.state !== "known") blockers.push(startDateBlocker(start));
    else if (start.date > first) blockers.push({ code: "PART_MONTH", message: `Employment starts on ${start.date}, partway through this month. No part-month amount is calculated.`, action: "An approved part-month rule is needed." });

    if (record.exists && record.data()?.source !== "system") blockers.push({ code: "LEGACY_RECORD_EXISTS", message: "A hand-entered payroll record already exists for this month.", action: "HR must supersede it explicitly before the system calculates this month." });

    const salary = await terms.payrollEligibility(employee.id, period);
    blockers.push(...salary.blockers);

    // Shown whether or not the salary is usable: it holds up this month by itself.
    const attendance = await owned("attendanceRecords", employee.id);
    const conflicts = conflictDaysOf(attendance, period);
    if (conflicts.length) blockers.push(conflictBlocker(conflicts));

    const lastWorkingDate = dateText(employee.lastWorkingDate);
    if (lastWorkingDate && lastWorkingDate <= last) {
      warnings.push({ code: "LASTWORKINGDATE_WARNING", message: `Last working date is ${lastWorkingDate}. No attendance is generated and no proration or settlement is applied; check this month's pay.` });
    }
    if (employee.status === "Not Active") {
      notes.push({ code: "EMPLOYMENT_NOT_ACTIVE_NOTE", message: "Not Active. This does not block or change salary already due; payment stays pending until HR records it." });
    }

    const [requests, decisions] = await Promise.all(["leaveRequests", "leaveAttendanceDecisions"].map((name) => owned(name, employee.id)));
    const joiningDate = start.state === "known" ? start.date : "";
    const companyDays = Object.fromEntries((await rows(collection("companyHolidays"))).map((item) => [item.id, item.name || "Company holiday"]));
    const leaveRows = leaveByDate(classifyLeave({ requests, joiningDate, companyDays })).filter((row) => row.date.startsWith(period));
    const leaveConflicts = leaveConflictsOf({ month: period, leaveRows, records: attendance, decisions });
    const openConflicts = leaveConflicts.filter((item) => item.state !== "resolved");
    const worked = new Set(leaveConflicts.filter((item) => item.stage2?.outcome === "worked").map((item) => item.date));
    const leave = {};
    for (const holiday of holidaysIn(period, joiningDate, undefined, companyDays)) leave[holiday.date] = { paid: true, reason: `Paid holiday: ${holiday.name}.` };
    // The office was closed for everyone, so a day not yet paid as a holiday is unpaid, not missing attendance.
    for (const date of Object.keys(companyDays)) {
      if (date.startsWith(period) && !leave[date] && !attendance.some((record) => record.date === date)) leave[date] = { paid: false, reason: "Company holiday: paid after 3 completed months." };
    }
    for (const row of leaveRows) if (!worked.has(row.date) && !leave[row.date]) leave[row.date] = { paid: row.paid, fraction: row.payFraction, reason: row.reason };

    if (period >= today()) warnings.push({ code: "MONTH_NOT_ENDED", message: "This month has not ended. Attendance and leave recorded later will change the figures." });
    if (openConflicts.length) blockers.push({ code: CONFLICT_BLOCKER, message: "Approved leave and recorded work disagree and HR has not finished deciding.", action: "Complete both stages for each date.", dates: openConflicts.map((item) => item.date) });

    let preview = null;
    let calculation = null;
    if (salary.ok) {
      try {
        toCents(salary.salary.amount);
        const calculated = calculatePay({ month: period, salary: salary.salary, records: attendance, leave, conflicts: openConflicts.map((item) => item.date), today: officialToday(), startDate: joiningDate, endDate: lastWorkingDate });
        calculation = { ...calculated, salaryTermId: salary.salary.termId, salaryTermVersion: salary.salary.termVersion, salarySource: salary.salary.documentBasis || null };
        // Shown on the payslip. The updated salary already contains the increment, so nothing here is paid or added.
        const increase = salary.salary.previousAmount === undefined ? 0n : toCents(salary.salary.amount) - toCents(salary.salary.previousAmount);
        if (increase > 0n) calculation.salaryIncrease = { previousSalary: fromCents(toCents(salary.salary.previousAmount)), increment: fromCents(increase), updatedSalary: calculated.salary };
        // A blocked month shows no amount: nothing about it may be acted on.
        const { days, blockers: engineBlockers, earnedToDate, ...figures } = calculated;
        // It changes every day, so it is shown in the preview and never saved with a payroll.
        delete calculation.earnedToDate;
        const missing = days.filter((day) => day.effect === "leave_day").map((day) => day.date);
        if (missing.length) warnings.push({ code: "ATTENDANCE_MISSING", message: `No attendance for ${missing.length} working day(s), so they count as unpaid: ${missing.join(", ")}. Check WorkBuddy sent them before saving.` });
        blockers.push(...engineBlockers.filter((item) => !blockers.some((existing) => existing.code === item.code)));
        if (blockers.length === 0) preview = { ...figures, earnedToDate };
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        blockers.push({ code: "SALARY_AMOUNT_UNUSABLE", message: "The salary amount has more than two decimals or is not a usable number.", action: "Withdraw this term and enter it again." });
      }
    }
    return { ...summary, state: blockers.length ? "needs_action" : "ready", blockers, warnings, notes, preview, calculation, leaveConflicts };
  };

  // What the readiness list shows: the figures without the day-by-day detail.
  const employeeReadiness = async (employee, period) => {
    const { calculation: _calculation, leaveConflicts: _leaveConflicts, ...result } = await evaluate(employee, period);
    return result;
  };

  // Months the system does not calculate still show the conflicts that stop them being confirmed or paid.
  const conflictsOnly = async (period) => {
    const byEmployee = new Map();
    for (const record of await rows(collection("attendanceRecords"))) {
      if (!byEmployee.has(record.employeeId)) byEmployee.set(record.employeeId, []);
      byEmployee.get(record.employeeId).push(record);
    }
    const results = [];
    for (const [employeeId, records] of byEmployee) {
      const days = conflictDaysOf(records, period);
      if (!days.length) continue;
      const paid = await collection("payrollRecords").doc(`${employeeId}_${period}`).get();
      if (paid.exists && paid.data()?.paymentStatus === "Paid") continue;
      const employee = await collection("employees").doc(employeeId).get();
      const data = employee.exists ? employee.data() : {};
      results.push({ id: employeeId, name: data.name || days[0].employeeName || "", department: data.department || "Unassigned", employmentStatus: data.status || "", state: "needs_action", blockers: [conflictBlocker(days)], warnings: [], notes: [], preview: null });
    }
    return results.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  };

  const readiness = async (period) => {
    if (!isValidMonth(period)) throw failure(400, "Period must be YYYY-MM");
    const base = { period, cutoverMonth: CUTOVER_MONTH, systemMonth: isSystemMonth(period), workingDays: workingDaysInMonth(period), leaveIncluded: true, notices: [...READINESS_NOTICES] };
    if (!base.systemMonth) {
      const conflicted = await conflictsOnly(period);
      return { ...base, notices: [`Months before ${CUTOVER_MONTH} are hand-entered records. The system never calculates or changes them.`], employees: conflicted, counts: conflicted.length ? { needs_action: conflicted.length } : {} };
    }
    const employees = await rows(collection("employees"));
    const results = [];
    for (const employee of employees.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")) || a.id.localeCompare(b.id))) {
      // An archived record without any salary term is not on the payroll at all.
      if (employee.status === "Archived" && (await owned("salaryTerms", employee.id)).length === 0) continue;
      try {
        const result = await employeeReadiness(employee, period);
        // Details HR still has to fill in, listed separately from what concerns this month's figures.
        if (!["paid", "not_employed"].includes(result.state)) {
          const missing = [];
          if (!String(employee.department || "").trim()) missing.push("department");
          if (!startDateOf(employee, []).date) missing.push("joining date");
          if (result.blockers.some((item) => /SALARY/.test(item.code))) missing.push("salary");
          const bank = employeeBankCompletionMissing({ ...employee, accountNumber: employee.accountNumber || employee.accountNumberMasked });
          if (bank.length) missing.push(`bank details (${bank.join(", ")})`);
          // Said only once WorkBuddy is in use.
          if (!employee.workbuddy && employees.some((other) => other.workbuddy)) missing.push("WorkBuddy link");
          result.missingDetails = missing;
        }
        results.push(result);
      } catch (error) {
        // One employee's broken record must not hide everyone else's answer.
        console.error(`Payroll readiness failed for employee ${employee.id}:`, error.message);
        results.push({ id: employee.id, name: employee.name || "", department: employee.department || "Unassigned", employmentStatus: employee.status || "", state: "needs_action", blockers: [{ code: "READINESS_ERROR", message: "This employee's records could not be read.", action: "Try again; if it persists, review the records." }], warnings: [], notes: [], preview: null });
      }
    }
    const counts = results.reduce((all, item) => ({ ...all, [item.state]: (all[item.state] || 0) + 1 }), {});
    return { ...base, employees: results, counts };
  };

  return { readiness, evaluate };
};
