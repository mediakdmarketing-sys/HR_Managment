import { randomBytes, randomInt } from "node:crypto";
import { firestore } from "../config/firebase.js";
import {
  calculateHoursPay,
  calculateWorkbookPayroll,
  workbookFieldsPresent,
} from "../utils/payrollCalculations.js";
import { maskAccountNumber } from "../utils/employeeDirectory.js";
import { conflictDaysOf } from "../utils/attendanceConflict.js";
import { canonicalStatus } from "../utils/attendanceCalculation.js";
import { withCalculation } from "./attendanceRecordService.js";
import { isSystemMonth } from "../utils/payrollPeriod.js";
import { attendanceSheetOf } from "../utils/payrollAttendanceSheet.js";
import { REQUIRED_SECONDS } from "../utils/attendanceCalculation.js";
import { workingDatesInMonth } from "../utils/payrollPeriod.js";
import { createSalaryTermService } from "./salaryTermService.js";
import { createPayrollReadinessService, startDateOf } from "./payrollReadinessService.js";
import { createPayRateService, PAY_RATES_COLLECTION, rateOn } from "./payRateService.js";
import { cleanVerification } from "../utils/payrollReview.js";
import { classifyLeave, holidaysIn, leaveByDate } from "../utils/leaveEntitlement.js";
import { companyDaysFrom, companyHolidays } from "./companyHolidayService.js";
import { officialToday } from "../utils/officialTime.js";
import { buildStatement, statementProblem } from "../utils/salaryStatement.js";
import { confirmationHold, confirmationSummary, CONFIRMATIONS } from "./salaryConfirmationService.js";
import { CHANGED_SINCE_SAVED, createSystemPayrollService, MIN_REASON_LENGTH, PAYROLL_AUDIT_COLLECTION } from "./systemPayrollService.js";

const employees = firestore.collection("employees");
// One document per employee per month, ID "<employeeId>_<YYYY-MM>".
const records = firestore.collection("payrollRecords");
const attendanceMonthlySummaries = firestore.collection("attendanceMonthlySummaries");
const attendanceRecords = firestore.collection("attendanceRecords");
const leaveRequests = firestore.collection("leaveRequests");
const employmentContracts = firestore.collection("employmentContracts");
const payRates = firestore.collection(PAY_RATES_COLLECTION);
// payslipNumbers/<employeeId> holds the employee's number; payslipCodes/<prefix> holds the
// 4-digit codes already used in that department, so two people never share one.
const payslipNumbers = firestore.collection("payslipNumbers");
const payslipCodes = firestore.collection("payslipCodes");
// Payslip PDFs shared over WhatsApp, keyed by an unguessable token used in the link.
const payslipShares = firestore.collection("payslipShares");
// Salary confirmations, one per employee per month, with the same ID as the payroll record.
const salaryConfirmations = firestore.collection(CONFIRMATIONS);
// How long a payslip link works: PAYSLIP_SHARE_DAYS (1-30), 7 days when not set.
const shareDays = () => {
  const days = Number(process.env.PAYSLIP_SHARE_DAYS);
  return Number.isInteger(days) && days >= 1 && days <= 30 ? days : 7;
};

// What stops one employee's month from being confirmed or paid because of attendance: an open
// conflict, or a conflict resolved after the payroll was saved (it must be saved again).
const attendanceHold = (record, conflictDays) => {
  if (conflictDays.length) {
    return `Attendance Conflict – Absent status with recorded working hours (${conflictDays.map((day) => day.date).join(", ")}). Confirm Absent or Worked in Attendance first.`;
  }
  if (record?.recalculationRequired) return `${record.recalculationRequired.reason} after this payroll was saved. Check the figures and save the payroll again first.`;
  return "";
};
const attendanceOf = async (employeeId, read = (query) => query.get()) =>
  (await read(attendanceRecords.where("employeeId", "==", employeeId))).docs.map((doc) => doc.data());
// One employee's month as payroll pays it: attendance, then the paid leave of the company leave policy.
const REAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const sheetOf = ({ employee, attendance, requests, contracts, companyDays = {} }, period) => {
  const start = startDateOf(employee, contracts);
  const joiningDate = start.state === "known" ? start.date : "";
  const lastWorking = String(employee.lastWorkingDate || "").trim();
  const paidLeave = {};
  const unpaidLeave = [];
  for (const row of leaveByDate(classifyLeave({ requests, joiningDate, companyDays }))) {
    if (!row.date.startsWith(period)) continue;
    if (row.paid) paidLeave[row.date] = { fraction: row.payFraction, name: row.reason };
    else unpaidLeave.push(row.date);
  }
  for (const holiday of holidaysIn(period, joiningDate, undefined, companyDays)) paidLeave[holiday.date] = { fraction: 1, name: `Paid holiday: ${holiday.name}.` };
  return attendanceSheetOf(attendance, period, {
    paidLeave, unpaidLeave, today: officialToday(), startDate: joiningDate, endDate: REAL_DATE.test(lastWorking) ? lastWorking : "",
  });
};
const sheetFor = async (employeeId, period, attendance, read = (query) => query.get()) => {
  const [employee, requests, contracts, holidays] = await Promise.all([
    read(employees.doc(employeeId)),
    read(leaveRequests.where("employeeId", "==", employeeId)),
    read(employmentContracts.where("partyType", "==", "employee").where("partyId", "==", employeeId)),
    read(companyHolidays),
  ]);
  return sheetOf({
    employee: employee.data() || {}, attendance, companyDays: companyDaysFrom(holidays),
    requests: requests.docs.map((doc) => ({ ...doc.data(), id: doc.id })),
    contracts: contracts.docs.map((doc) => ({ ...doc.data(), id: doc.id })),
  }, period);
};
const payRateService = createPayRateService({ database: { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) } });
export const RATE_NOT_SET = "Rate not set. Save the employee's Full Day Rate in Salary Terms first.";

// A hand-entered record saved from daily attendance remembers what it saw. When those records change
// afterwards, HR reviews the figures again before anything is paid. Figures are never rewritten here.
const ATTENDANCE_CHANGED = "Attendance changed after this payroll was saved. Edit the payroll and check the figures again.";
// Saved with hours HR typed while the month had no attendance at all: attendance recorded since then
// makes those figures out of date too.
const savedWithoutAttendance = (record) => Boolean(record?.payBasis) && !record.attendanceSnapshot && record.attendancePayableSeconds === null;
const needsSheet = (record) => Boolean(record?.attendanceSnapshot) || savedWithoutAttendance(record);
const staleHold = (record, sheet) => {
  if (!needsSheet(record) || record.paymentStatus === "Paid" || !sheet) return "";
  const changed = record.attendanceSnapshot ? sheet.fingerprint !== record.attendanceSnapshot.fingerprint : sheet.counts.recordedDays > 0;
  return changed ? ATTENDANCE_CHANGED : "";
};
// A paid month is never changed. HR is told when its attendance was touched after the payment, from the
// attendance audit log, which also covers records saved before payroll kept a fingerprint.
const changedAfterPayment = async (record, period) => {
  const paidAt = record?.paymentStatus === "Paid" && (record.paymentHistory?.at(-1)?.confirmedAt || record.paymentUpdatedAt);
  if (!paidAt) return false;
  const entries = await firestore.collection("attendanceAuditLog").where("employeeId", "==", record.employeeId).get();
  // A record moved out of the paid month counts too.
  return entries.docs.some((doc) => (String(doc.data().date).startsWith(`${period}-`) || String(doc.data().previousRecordId || "").includes(`_${period}-`)) && String(doc.data().at) > paidAt);
};
export const PAY_BASIS = "hours-v2";
const INCREMENT_BASIS = "Saved when the increment was added on top of the hours. Edit and save it again before payment.";
const OLD_BASIS = "Saved before the pay-for-hours-worked policy. Edit and save it again before payment.";
// An unpaid hand-entered record that could pay for time not worked is held until it is saved on hours.
// (Deleting its attendance must not make it payable.)
const policyHold = (record, ownAttendance, period) => {
  if (!record || record.paymentStatus === "Paid" || record.source === "system" || isSystemMonth(period)) return "";
  if (record.payBasis) return record.payBasis === "hours-v1" && record.increment > 0 ? INCREMENT_BASIS : "";
  return OLD_BASIS;
};
const holdFor = (record, ownAttendance, period, sheet) =>
  attendanceHold(record, conflictDaysOf(ownAttendance, period)) || policyHold(record, ownAttendance, period) || staleHold(record, sheet);
const sheetIfNeeded = async (record, employeeId, period, attendance, read) =>
  (needsSheet(record) && record.paymentStatus !== "Paid" ? sheetFor(employeeId, period, attendance, read) : null);
const held = (message) => Object.assign(new Error(message), { statusCode: 409 });

export const COMPANY_CODE = process.env.PAYSLIP_COMPANY_CODE || "999";

// Fields that belong to the optional workbook breakdown. They are removed from a record when
// HR saves it without the breakdown, so an old net pay can never be exported or shown.
const WORKBOOK_FIELDS = ["workbookBreakdown", "basicSalary", "allowance", "incentive", "noPayLeaveDays", "missingLeadsHours", "workingDayDivisor", "hoursPerDay", "currency", "incentiveNetTreatment"];

const departmentLetters = (department) =>
  String(department || "").replace(/[^a-z]/gi, "").slice(0, 2).toUpperCase().padEnd(2, "X");

const employeeSummary = (snapshot) => {
  const data = snapshot.data();
  return {
    id: snapshot.id,
    name: data.name,
    email: data.email,
    phone: data.phone || "",
    role: data.role || "Employee",
    designation: data.designation || data.role || "Employee",
    department: data.department || "Unassigned",
    status: data.status,
    countryCode: data.countryCode || "",
    countryOfEmployment: data.countryOfEmployment || "",
  };
};

// Format <company code><first 2 letters of department><4 random digits>, e.g. 999DI4821.
// The number is kept for later months; it changes only if the employee changes department.
const assignPayslipNumber = (employee) => {
  const prefix = `${COMPANY_CODE}${departmentLetters(employee.department)}`;
  const numberRef = payslipNumbers.doc(employee.id);
  const codesRef = payslipCodes.doc(prefix);
  return firestore.runTransaction(async (transaction) => {
    const [numberSnapshot, codesSnapshot] = await Promise.all([
      transaction.get(numberRef),
      transaction.get(codesRef),
    ]);
    const current = numberSnapshot.data()?.number;
    if (current?.startsWith(prefix)) return current;

    const used = codesSnapshot.data()?.codes || {};
    if (Object.keys(used).length >= 10000) {
      throw new Error(`No payslip numbers left for prefix ${prefix}`);
    }
    let code;
    do {
      code = String(randomInt(10000)).padStart(4, "0");
    } while (used[code]);

    const number = `${prefix}${code}`;
    transaction.set(codesRef, { codes: { [code]: employee.id } }, { merge: true });
    transaction.set(numberRef, { number, assignedAt: new Date().toISOString() });
    return number;
  });
};

// Automatic payroll for system months, on the same database.
const database = { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) };
const salaryTerms = createSalaryTermService({ database });
export const systemPayroll = createSystemPayrollService({
  database,
  evaluate: createPayrollReadinessService({ database, terms: salaryTerms }).evaluate,
  readinessOn: (reader) => createPayrollReadinessService({ database: reader, terms: createSalaryTermService({ database: reader }) }).evaluate,
  payslipNumberFor: (employee) => assignPayslipNumber({ ...employee, department: employee.department || "Unassigned" }),
});

// The confirmed salary that applies to a month, exactly as payroll would accept it. Nothing is shown in its place
// when there is none: the reason is given instead.
// These stop the monthly-salary calculation but do not make a confirmed salary unconfirmed: it is shown, with why.
const SHOWN_WITH_NOTE = ["ALLOWANCES_NOT_ALL_INCLUSIVE", "SALARY_BREAKDOWN_UNCLEAR", "SALARY_CHANGE_MID_MONTH"];
const confirmedSalaryOf = async (employeeId, period) => {
  try {
    const { salary, blockers, resolveStatus } = await salaryTerms.payrollEligibility(employeeId, period);
    if (salary) return { confirmed: true, amount: salary.amount, currency: salary.currency, effectiveFromMonth: salary.effectiveFromMonth, note: "" };
    if (resolveStatus === "confirmed" && blockers.every((blocker) => SHOWN_WITH_NOTE.includes(blocker.code))) {
      const { term, amount, currency } = await salaryTerms.resolve(employeeId, period);
      return { confirmed: true, amount, currency, effectiveFromMonth: term.effectiveFromMonth, note: blockers[0]?.message || "" };
    }
    return { confirmed: false, note: blockers[0]?.message || "No confirmed salary for this month." };
  } catch {
    return { confirmed: false, note: "The salary records could not be read." };
  }
};

// What a hand-entered month pays: the hours HR saved, or the hours attendance shows, at the rate HR
// configured. Without a rate there is no amount; none is assumed.
const payOf = (sheet, fullDayRate) => {
  const { requiredSeconds, payableSeconds, shortfallSeconds, workedSeconds } = sheet.counts;
  const figures = fullDayRate > 0 ? calculateHoursPay({ payableSeconds, fullDayRate }) : { hourlyRate: null, hoursAmount: null, total: null };
  return { requiredSeconds, payableSeconds, shortfallSeconds, workedSeconds, fullDayRate: fullDayRate > 0 ? fullDayRate : null, ...figures };
};

// The same figures for a saved month that is out of date, with the bonus HR had saved.
const latestPayOf = (sheet, fullDayRate, bonus) => {
  const pay = payOf(sheet, fullDayRate);
  return pay.total === null ? pay : { ...pay, total: calculateHoursPay({ payableSeconds: pay.payableSeconds, fullDayRate, bonus }).total };
};

// What the daily records of a hand-entered month hold, shown to HR beside the payroll entry. Nothing
// here is turned into full or half days or a deduction: HR enters those after checking attendance.
const dailyAttendanceOf = (records, period) => {
  const days = records.filter((record) => String(record.date || "").startsWith(`${period}-`));
  if (!days.length) return null;
  const counts = { days: days.length, fullDays: 0, shortDays: 0, absentDays: 0, leaveDays: 0, otherDays: 0 };
  for (const record of days) {
    const status = canonicalStatus(record.attendanceStatus);
    const result = withCalculation(record).calculation?.result;
    if (status === "Absent") counts.absentDays += 1;
    else if (status === "Leave") counts.leaveDays += 1;
    else if (result === "full_day") counts.fullDays += 1;
    else if (result === "short") counts.shortDays += 1;
    else counts.otherDays += 1;
  }
  return counts;
};

// Every active employee (plus anyone with a record for the month), each with that month's
// record and the saved Full Day Rate and increment in force in that month, if any.
const unpaidFlag = (record) => (record && record.paymentStatus !== "Paid" ? record.recalculationRequired : null);
// One description of why a saved month needs HR's review, however many ways it was noticed.
const reviewOf = (record, { sheet, latest, rate, hold }) => {
  const flag = unpaidFlag(record);
  const stale = Boolean(staleHold(record, sheet));
  const differs = hold === CHANGED_SINCE_SAVED;
  if (!flag && !stale && !differs) return null;
  const pay = sheet ? latestPayOf(sheet, rate, record.bonus) : null;
  return {
    reason: flag?.reason || (stale ? "Attendance changed" : "Attendance, leave or salary changed"),
    changedAt: flag?.at || "",
    savedAmount: record.total ?? record.netPay ?? null,
    latestAmount: record.source === "system" ? latest ?? null : pay?.total ?? null,
  };
};

export const listPayroll = async (period, { includeSalary = false } = {}) => {
  const [leaveSnapshot, contractSnapshot, rateSnapshot] = await Promise.all([leaveRequests.get(), employmentContracts.get(), payRates.get()]);
  const allRequests = leaveSnapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
  const allContracts = contractSnapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
  const allRates = rateSnapshot.docs.map((doc) => doc.data());
  const [employeeSnapshot, recordSnapshot, numberSnapshot, attendanceSnapshot, dailySnapshot] = await Promise.all([
    employees.get(),
    records.get(),
    payslipNumbers.get(),
    attendanceMonthlySummaries.get(),
    attendanceRecords.get(),
  ]);
  const confirmations = new Map((await salaryConfirmations.get()).docs.map((doc) => [doc.id, doc.data()]));
  const daily = dailySnapshot.docs.map((doc) => doc.data());
  const allRecords = recordSnapshot.docs.map((doc) => doc.data());
  const numbers = new Map(numberSnapshot.docs.map((doc) => [doc.id, doc.data().number]));
  const attendanceSummaries = attendanceSnapshot.docs.map((doc) => doc.data());

  // A saved month the system calculates is checked again, so the list says why it cannot be paid.
  const holds = new Map(await Promise.all(allRecords
    .filter((record) => record.period === period && record.paymentStatus !== "Paid" && isSystemMonth(period))
    .map(async (record) => [record.employeeId, await systemPayroll.hold(record.employeeId, period, record).catch(() => "This record could not be checked.")])));

  const paidThenChanged = new Set((await Promise.all(allRecords
    .filter((record) => record.period === period && record.paymentStatus === "Paid")
    .map(async (record) => ((await changedAfterPayment(record, period)) ? record.employeeId : null)))).filter(Boolean));

  // What a flagged system month would pay now, to show beside the saved figure.
  const latest = new Map(await Promise.all(allRecords
    .filter((record) => record.period === period && record.source === "system" && unpaidFlag(record) && isSystemMonth(period))
    .map(async (record) => [record.employeeId, await systemPayroll.view(record.employeeId, period).then((view) => view.netPay).catch(() => null)])));

  const stored = new Map(employeeSnapshot.docs.map((doc) => [doc.id, doc.data()]));
  // Salaries are sent to HR only.
  const salaries = new Map(includeSalary
    ? await Promise.all(employeeSnapshot.docs.map(async (doc) => [doc.id, await confirmedSalaryOf(doc.id, period)]))
    : []);

  return employeeSnapshot.docs
    .map(employeeSummary)
    .map((employee) => {
      const ownRecords = allRecords.filter((record) => record.employeeId === employee.id);
      const record = ownRecords.find((item) => item.period === period) || null;
      const attendanceSummary = attendanceSummaries.find(
        (summary) => summary.employeeId === employee.id && summary.month === period,
      ) || null;
      const ownAttendance = daily.filter((item) => item.employeeId === employee.id);
      const sheet = isSystemMonth(period) ? null : sheetOf({
        employee: stored.get(employee.id), attendance: ownAttendance,
        requests: allRequests.filter((item) => item.employeeId === employee.id),
        contracts: allContracts.filter((item) => item.partyType === "employee" && item.partyId === employee.id),
      }, period);
      const rate = rateOn(allRates.filter((item) => item.employeeId === employee.id), period);
      const suggested = rate
        ? { fullDayRate: rate.fullDayRate, increment: rate.increment, rateFrom: rate.effectiveFromMonth }
        : { fullDayRate: null, increment: 0, rateFrom: "" };
      return {
        ...employee,
        attendanceSheet: sheet,
        confirmedSalary: salaries.get(employee.id) || null,
        draftPay: sheet && !record && (sheet.counts.recordedDays || sheet.counts.paidLeaveDays) ? payOf(sheet, suggested.fullDayRate) : null,
        // The saved, unpaid figures no longer match what is recorded now.
        attendanceChanged: Boolean(staleHold(record, sheet)) || holds.get(employee.id) === CHANGED_SINCE_SAVED || Boolean(unpaidFlag(record)),
        review: reviewOf(record, { sheet, latest: latest.get(employee.id), rate: suggested.fullDayRate, hold: holds.get(employee.id) }),
        attendanceChangedAfterPayment: paidThenChanged.has(employee.id),
        // What saving again would pay, shown beside the saved figures. Nothing is written here.
        latestPay: staleHold(record, sheet) || (unpaidFlag(record) && sheet) ? latestPayOf(sheet, suggested.fullDayRate, record.bonus) : null,
        payslipNumber: record?.payslipNumber || numbers.get(employee.id) || "",
        record,
        attendanceSummary,
        dailyAttendance: isSystemMonth(period) ? null : dailyAttendanceOf(daily.filter((item) => item.employeeId === employee.id), period),
        paymentHold: (unpaidFlag(record) ? attendanceHold(record, []) : "") || holds.get(employee.id) || policyHold(record, ownAttendance, period) || staleHold(record, sheet)
          || confirmationHold(confirmations.get(`${employee.id}_${period}`), record),
        confirmation: confirmationSummary(confirmations.get(`${employee.id}_${period}`), record),
        attendanceConflictDates: conflictDaysOf(daily.filter((item) => item.employeeId === employee.id), period).map((day) => day.date),
        suggested,
      };
    })
    .filter((employee) => employee.status === "Active" || employee.record)
    .sort((a, b) => a.name.localeCompare(b.name));
};

// The figures HR types for a hand-entered month.
const MANUAL_FIGURES = ["bonus", "payableHours", "hourlyRate", "fullDays", "halfDays", "laggingHours", "fullDayRate", "halfDayRate", "laggingHourRate", "increment", "total", "basicSalary", "allowance", "incentive", "noPayLeaveDays", "missingLeadsHours", "workingDayDivisor", "hoursPerDay", "currency", "incentiveNetTreatment"];
const figuresOf = (record) => Object.fromEntries(MANUAL_FIGURES.filter((key) => record[key] !== undefined).map((key) => [key, record[key]]));

// Every figure that differs, for the audit trail.
const changesBetween = (before, after) => [...new Set([...Object.keys(before || {}), ...Object.keys(after)])]
  .filter((field) => JSON.stringify(before?.[field]) !== JSON.stringify(after[field]))
  .map((field) => ({ field, from: before?.[field] ?? null, to: after[field] ?? null }));

export const saveRecord = async (employeeId, period, entry, user, { correctionReason = "", attendanceFingerprint, expectedUpdatedAt, verification } = {}) => {
  if (isSystemMonth(period)) {
    throw held("This month is calculated by the system from salary, attendance and leave. Use Calculate, and add corrections with a reason.");
  }
  const reason = typeof correctionReason === "string" ? correctionReason.trim() : "";
  const recordData = {
    ...entry,
    employeeId,
    period,
    legacyCurrency: "LKR",
    updatedBy: user.name || user.email || "",
    updatedAt: new Date().toISOString(),
  };
  if (workbookFieldsPresent(entry)) {
    const breakdown = calculateWorkbookPayroll(entry);
    if (breakdown.error) {
      const error = new Error(breakdown.error);
      error.statusCode = 400;
      throw error;
    }
    recordData.workbookBreakdown = breakdown.value;
    recordData.workbookEnabled = true;
  }

  const employeeSnapshot = await employees.doc(employeeId).get();
  if (!employeeSnapshot.exists) return null;
  const employee = employeeSummary(employeeSnapshot);
  const reference = records.doc(`${employeeId}_${period}`);
  const existing = await reference.get();
  if (existing.data()?.paymentStatus === "Paid") {
    const error = new Error("Paid payroll records cannot be edited.");
    error.statusCode = 409;
    throw error;
  }
  // Read only: saving payroll never changes an attendance record.
  const ownAttendance = await attendanceOf(employeeId);
  const sheet = await sheetFor(employeeId, period, ownAttendance);
  const rate = rateOn(await payRateService.ratesOf(employeeId), period);
  if (!rate) throw Object.assign(new Error(RATE_NOT_SET), { statusCode: 409 });
  Object.assign(recordData, { fullDayRate: rate.fullDayRate, increment: rate.increment, rateEffectiveFrom: rate.effectiveFromMonth });
  if (attendanceFingerprint && attendanceFingerprint !== sheet.fingerprint) {
    throw held("Attendance changed while you were editing. Reload the payroll and check the figures again.");
  }
  const fromAttendance = sheet.counts.recordedDays || sheet.counts.paidLeaveDays ? sheet.counts.payableSeconds : null;
  const typed = entry.payableHours ?? null;
  const payableSeconds = typed === null ? fromAttendance : Math.round(typed * 3600);
  if (payableSeconds === null) throw Object.assign(new Error("There is no attendance for this month. Enter the payable hours."), { statusCode: 400 });
  // Hours HR types in place of the attendance figure are allowed, with a reason.
  const overridden = fromAttendance !== null && Math.abs(payableSeconds - fromAttendance) >= 36;
  const seconds = overridden || fromAttendance === null ? payableSeconds : fromAttendance;
  // Hours typed into a month without a single attendance record have nothing to support them but HR's reason.
  // (A paid holiday is not an attendance record.)
  const manualHours = typed !== null && !sheet.counts.recordedDays;
  if (manualHours && !reason) throw Object.assign(new Error("There is no attendance for this month. Give a reason for the payable hours you entered."), { statusCode: 400 });
  if (reason.length > 500) throw Object.assign(new Error("The reason must be 500 characters or fewer."), { statusCode: 400 });
  const review = verification === undefined ? null : cleanVerification(verification, {
    shortDates: [...new Set(sheet.days.filter((day) => day.kind === "short").map((day) => day.date))],
    fullDays: sheet.counts.fullDays, by: recordData.updatedBy, at: recordData.updatedAt,
  });
  if (review?.countsChanged && reason.length < MIN_REASON_LENGTH) {
    throw Object.assign(new Error("Give a reason of at least 10 characters for counts that differ from attendance."), { statusCode: 400 });
  }
  const pay = calculateHoursPay({ payableSeconds: seconds, fullDayRate: rate.fullDayRate, bonus: entry.bonus });
  Object.assign(recordData, {
    payBasis: PAY_BASIS,
    payableSeconds: seconds,
    payableHours: Math.round((seconds / 3600) * 100) / 100,
    requiredSeconds: workingDatesInMonth(period).length * REQUIRED_SECONDS,
    attendancePayableSeconds: fromAttendance,
    hourlyRate: pay.hourlyRate,
    hoursAmount: pay.hoursAmount,
    total: pay.total,
  });
  recordData.shortfallSeconds = Math.max(0, recordData.requiredSeconds - seconds);
  if (fromAttendance !== null) recordData.attendanceSnapshot = { fingerprint: sheet.fingerprint, counts: sheet.counts };
  if (review) recordData.verification = { ...review.stored, attendanceFingerprint: sheet.fingerprint };
  const payslipNumber = await assignPayslipNumber(employee);
  recordData.payslipNumber = payslipNumber;
  const now = recordData.updatedAt;
  await firestore.runTransaction(async (transaction) => {
    const existing = await transaction.get(reference);
    const existingRecord = existing.data() || {};
    if (existingRecord.paymentStatus === "Paid") {
      const error = new Error("Paid payroll records cannot be edited.");
      error.statusCode = 409;
      throw error;
    }
    // Someone else saved since this editor opened the month: they are told, not overwritten.
    if (expectedUpdatedAt !== undefined && String(expectedUpdatedAt || "") !== String(existingRecord.updatedAt || "")) {
      throw held("This payroll was changed by someone else. Reload it and check the latest figures.");
    }
    // Changing a saved record, or saving again after a conflict was resolved, is a correction: it needs a reason.
    const before = existing.exists ? figuresOf(existingRecord) : null;
    const changed = before && JSON.stringify(before) !== JSON.stringify(figuresOf({ ...(recordData.workbookBreakdown ? existingRecord : {}), ...recordData }));
    // A first entry without attendance needs only the reason checked above; everything else keeps its rule.
    if ((changed || (overridden && !manualHours)) && reason.length < MIN_REASON_LENGTH) {
      throw Object.assign(new Error(overridden && !existing.exists
        ? "Give a reason of at least 10 characters for paying hours that differ from attendance."
        : "Give a reason of at least 10 characters for changing this saved payroll."), { statusCode: 400 });
    }
    const kept = { ...existingRecord };
    // Saving again with a reason is the review a resolved conflict asks for. An open conflict still holds the record.
    delete kept.recalculationRequired;
    delete kept.attendanceSnapshot;
    // A review belongs to the figures it was made for.
    delete kept.verification;
    // Day counts and lagging hours are no longer pay units; the old figures stay in the audit trail.
    for (const field of ["attendanceClassifications", "fullDays", "halfDays", "laggingHours", "halfDayRate", "laggingHourRate"]) delete kept[field];
    if (!recordData.workbookBreakdown) for (const field of WORKBOOK_FIELDS) delete kept[field];
    transaction.set(reference, {
      ...kept,
      ...recordData,
      paymentStatus: existingRecord.paymentStatus || "Unpaid",
      paymentHistory: existingRecord.paymentHistory || [],
      createdAt: existingRecord.createdAt || now,
    });
    transaction.set(firestore.collection(PAYROLL_AUDIT_COLLECTION).doc(), JSON.parse(JSON.stringify({
      action: existing.exists ? "payroll.manualCorrected" : "payroll.manualEntered",
      employeeId, period, by: recordData.updatedBy, byId: user.id || user.uid || "", at: now, reason,
      // Kept only when the hours were typed with no attendance behind them.
      manualHoursWithoutAttendance: manualHours ? recordData.payableHours : undefined,
      changes: changesBetween(before || {}, figuresOf(recordData)),
      attendanceCounts: recordData.attendanceSnapshot?.counts,
      verification: recordData.verification,
      clearedRecalculation: existingRecord.recalculationRequired || null,
      before, after: figuresOf(recordData),
    })));
  });
  const record = { ...recordData, paymentStatus: "Unpaid" };
  return record;
};

/** Who changed one employee's month, when, and what, newest first. */
export const payrollHistory = async (employeeId, period) =>
  (await firestore.collection(PAYROLL_AUDIT_COLLECTION).where("employeeId", "==", employeeId).get()).docs
    .map((doc) => doc.data())
    .filter((entry) => entry.period === period)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .map(({ action, by, at, reason = "", manualHoursWithoutAttendance = null, verification = null, changes, before = null, after = null }) => ({ action, by, at, reason, manualHoursWithoutAttendance, verification, changes: changes || changesBetween(before, after || {}) }));

export const confirmPayment = async ({ employeeId, period, user, reference = "" }) => {
  const document = records.doc(`${employeeId}_${period}`);
  const now = new Date().toISOString();
  return firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(document);
    if (!snapshot.exists) {
      const error = new Error("Payroll must be created before payment can be confirmed.");
      error.statusCode = 404;
      throw error;
    }
    const current = snapshot.data();
    if (current.paymentStatus === "Paid") {
      const error = new Error("This payroll is already marked Paid; duplicate payment confirmation is blocked.");
      error.statusCode = 409;
      throw error;
    }
    const read = (query) => transaction.get(query);
    const attendance = await attendanceOf(employeeId, read);
    // A system month is calculated again inside this transaction, so nothing can change in between.
    const hold = holdFor(current, attendance, period, await sheetIfNeeded(current, employeeId, period, attendance, read))
      || await systemPayroll.hold(employeeId, period, current, transaction)
      || confirmationHold((await transaction.get(salaryConfirmations.doc(`${employeeId}_${period}`))).data(), current);
    if (hold) throw held(hold);
    // Who the person was when paid, so a reprint never picks up a later name or department.
    const person = (await transaction.get(employees.doc(employeeId))).data() || {};
    const paymentEvent = {
      status: "Paid",
      confirmedAt: now,
      confirmedBy: user.name || user.email || user.id || "HR",
      reference: String(reference || "").trim(),
      method: "Manual external confirmation",
    };
    const next = {
      ...current,
      paymentStatus: "Paid",
      paidSnapshot: {
        name: person.name || "",
        designation: person.designation || person.role || "Employee",
        department: person.department || "Unassigned",
        employmentCountry: person.countryOfEmployment || person.countryCode || "",
        payslipNumber: current.payslipNumber || "",
        paidAt: now,
        period,
        amount: (!current.payBasis && current.workbookBreakdown?.netPay) || (current.total ?? current.netPay ?? null),
      },
      paymentHistory: [...(Array.isArray(current.paymentHistory) ? current.paymentHistory : []), paymentEvent],
      paymentUpdatedAt: now,
      paymentUpdatedBy: paymentEvent.confirmedBy,
    };
    transaction.set(document, next);
    return next;
  });
};

export const prepareBankExport = async ({ period, countryCode }) => {
  const employeeSnapshot = await employees.get();
  const payrollSnapshot = await records.get();
  const employeesById = new Map(
    employeeSnapshot.docs.map((document) => [document.id, { id: document.id, ...document.data() }]),
  );
  const payrollRows = payrollSnapshot.docs
    .map((document) => ({ id: document.id, ...document.data() }))
    .filter((record) => record.period === period && (record.paymentStatus || "Unpaid") === "Unpaid");
  const daily = (await attendanceRecords.get()).docs.map((document) => document.data());
  const sheets = new Map(await Promise.all(payrollRows.map(async (record) => [record.id,
    await sheetIfNeeded(record, record.employeeId, period, daily.filter((item) => item.employeeId === record.employeeId))])));
  const inCountry = payrollRows.filter((record) => employeesById.get(record.employeeId)?.countryCode === countryCode);
  const systemHolds = new Map(await Promise.all(inCountry.map(async (record) => [record.id, await systemPayroll.hold(record.employeeId, period, record)])));
  const confirmations = new Map((await salaryConfirmations.get()).docs.map((doc) => [doc.id, doc.data()]));
  return inCountry
    .map((record) => {
      const employee = employeesById.get(record.employeeId);
      const accountNumber = String(employee.accountNumber || "").replace(/[\s-]/g, "");
      const errors = [];
      if (!employee.bankName) errors.push("Bank name is missing.");
      if (!employee.accountHolderName) errors.push("Account holder name is missing.");
      if (!/^\d{6,20}$/.test(accountNumber)) errors.push("Account number is missing or invalid.");
      if (countryCode === "IN" && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(String(employee.ifscCode || "").trim().toUpperCase())) {
        errors.push("A valid IFSC code is required.");
      }
      const currency = record.workbookBreakdown?.currency || record.currency || record.legacyCurrency || "";
      if (!/^[A-Z]{3}$/.test(currency)) errors.push("Payroll currency is missing or invalid.");
      // Sri Lanka: paid from a BOC account in rupees, routed by bank and branch code.
      if (countryCode === "LK") {
        if (/^[A-Z]{3}$/.test(currency) && currency !== "LKR") errors.push(`Salary currency is ${currency}, not LKR. Confirm the payment currency.`);
        if (!String(employee.bankCode || "").trim()) errors.push("Bank code is missing.");
        if (!String(employee.bankBranchCode || "").trim()) errors.push("Branch code is missing.");
      }
      // India: paid through Wise to an Indian account.
      if (countryCode === "IN" && /^[A-Z]{3}$/.test(currency) && currency !== "INR") {
        errors.push(`Salary currency is ${currency}; the account is in India. Confirm the Wise conversion.`);
      }
      const hold = holdFor(record, daily.filter((item) => item.employeeId === record.employeeId), period, sheets.get(record.id)) || systemHolds.get(record.id)
        || confirmationHold(confirmations.get(record.id), record);
      if (hold) errors.push(hold);
      // On the hours basis the workbook breakdown is a reference only: it never decides the amount.
      const workbook = record.payBasis ? null : record.workbookBreakdown;
      const amount = hold ? null : workbook ? workbook.netPay : record.total;
      if (workbook && (amount === null || amount === undefined)) {
        errors.push("Net pay is pending an HR policy decision.");
      }
      if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) {
        errors.push("Payroll amount is unavailable.");
      }
      return {
        employeeId: employee.id,
        employeeName: employee.name || "",
        employmentCountry: employee.countryOfEmployment || "",
        currency,
        period,
        amount: amount ?? "",
        paymentStatus: "Unpaid",
        bankName: employee.bankName || "",
        bankBranch: employee.bankBranch || "",
        bankCode: employee.bankCode || "",
        branchCode: employee.bankBranchCode || "",
        ifscCode: countryCode === "IN" ? String(employee.ifscCode || "").trim().toUpperCase() : "",
        accountHolderName: employee.accountHolderName || "",
        accountNumber: errors.some((error) => error.includes("Account number"))
          ? ""
          : accountNumber,
        accountNumberMasked: maskAccountNumber(accountNumber),
        validationStatus: errors.length ? "Needs review" : "Internal field checks passed; not bank-ready",
        validationErrors: errors,
        paymentReference: "",
      };
    });
};

// Unpaid records that belong to neither payment file, so HR is told instead of losing them silently.
export const listUnexported = async (period) => {
  const [employeeSnapshot, payrollSnapshot] = await Promise.all([employees.get(), records.get()]);
  const byId = new Map(employeeSnapshot.docs.map((document) => [document.id, document.data()]));
  return payrollSnapshot.docs
    .map((document) => document.data())
    .filter((record) => record.period === period && (record.paymentStatus || "Unpaid") === "Unpaid")
    .filter((record) => !["LK", "IN"].includes(byId.get(record.employeeId)?.countryCode))
    .map((record) => ({ employeeId: record.employeeId, employeeName: byId.get(record.employeeId)?.name || "" }));
};

// What a salary confirmation statement is made from: the employee, the saved payroll record and, when
// one can be made, the statement itself and whatever already holds the month.
export const confirmationSource = async (employeeId, period, { statement = true } = {}) => {
  const [employeeSnapshot, recordSnapshot] = await Promise.all([employees.doc(employeeId).get(), records.doc(`${employeeId}_${period}`).get()]);
  if (!employeeSnapshot.exists) throw Object.assign(new Error("Employee not found"), { statusCode: 404 });
  const employee = { ...employeeSnapshot.data(), id: employeeId };
  const record = recordSnapshot.data() || null;
  if (!statement || statementProblem(record)) return { employee, record, statement: null, hold: "" };
  const attendance = await attendanceOf(employeeId);
  const hold = holdFor(record, attendance, period, await sheetIfNeeded(record, employeeId, period, attendance))
    || await systemPayroll.hold(employeeId, period, record);
  return { employee, record, hold, statement: buildStatement({ employee, period, record, sheet: await sheetFor(employeeId, period, attendance) }) };
};

// Removes every link for one employee's month; returns how many there were.
export const revokePayslipShares = async (employeeId, period) => {
  const links = await payslipShares.where("employeeId", "==", employeeId).where("period", "==", period).get();
  await Promise.all(links.docs.map((doc) => doc.ref.delete()));
  return links.docs.length;
};

// Stores the PDF behind a new random link, replacing any earlier link for the same month.
export const sharePayslip = async (employeeId, period, pdfBase64) => {
  const record = (await records.doc(`${employeeId}_${period}`).get()).data();
  if (!record) return null;
  if (record.paymentStatus !== "Paid") {
    const attendance = await attendanceOf(employeeId);
    const hold = holdFor(record, attendance, period, await sheetIfNeeded(record, employeeId, period, attendance)) || await systemPayroll.hold(employeeId, period, record);
    if (hold) throw held(hold);
  }
  await revokePayslipShares(employeeId, period);

  const token = randomBytes(24).toString("base64url");
  const now = Date.now();
  const days = shareDays();
  const expiresAt = new Date(now + days * 24 * 60 * 60 * 1000).toISOString();
  await payslipShares.doc(token).set({
    employeeId,
    period,
    payslipNumber: record.payslipNumber,
    recordUpdatedAt: record.updatedAt || "",
    pdf: pdfBase64,
    createdAt: new Date(now).toISOString(),
    expiresAt,
  });
  return { token, expiresInDays: days, expiresAt };
};

// The payroll was saved again since the PDF was made, or (unpaid) its attendance has changed.
const outdatedShare = async ({ employeeId, period, recordUpdatedAt }) => {
  const record = (await records.doc(`${employeeId}_${period}`).get()).data();
  if (!record) return false;
  if (recordUpdatedAt !== undefined && recordUpdatedAt !== (record.updatedAt || "")) return true;
  if (record.paymentStatus === "Paid") return false;
  const attendance = needsSheet(record) ? await attendanceOf(employeeId) : [];
  if (needsSheet(record) && staleHold(record, await sheetFor(employeeId, period, attendance))) return true;
  return (await systemPayroll.hold(employeeId, period, record)) === CHANGED_SINCE_SAVED;
};

export const getSharedPayslip = async (token) => {
  const snapshot = await payslipShares.doc(token).get();
  const share = snapshot.data();
  if (!share) return null;
  if (share.expiresAt < new Date().toISOString()) {
    await snapshot.ref.delete();
    return null;
  }
  return (await outdatedShare(share)) ? null : share;
};
