// Automatic payroll for system months (2027-01 onwards). The figures come from the confirmed salary, the stored
// attendance and the approved leave through the SAME evaluation readiness uses; HR reviews them and saves.
// HR may add corrections, each with a reason; every save, correction and decision is written to payrollAuditLog.
// A saved record is never trusted later: before payment, sharing or export it is calculated again, and any
// difference or open conflict holds it. Paid records are never changed.
import { createHash } from "node:crypto";
import { fromCents, toCents } from "../utils/money.js";
import { CUTOVER_MONTH, isSystemMonth, isValidMonth } from "../utils/payrollPeriod.js";
import { FINDINGS, OUTCOMES } from "../utils/leaveConflict.js";
import { cleanVerification } from "../utils/payrollReview.js";

export const PAYROLL_AUDIT_COLLECTION = "payrollAuditLog";
export const DECISIONS_COLLECTION = "leaveAttendanceDecisions";
export const MIN_REASON_LENGTH = 10;
const MAX_ADJUSTMENTS = 10;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
export const MANUAL_IN_SYSTEM_MONTH = "This month is calculated by the system. Replace the hand-entered record with a calculation first.";
export const CHANGED_SINCE_SAVED = "Attendance, leave or salary changed after this payroll was saved. Review the calculation and save it again.";

const failure = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });
const reasonText = (value, label) => {
  const clean = String(value ?? "").trim();
  if (clean.length < MIN_REASON_LENGTH || clean.length > 500) throw failure(400, `${label}: give a reason of 10 to 500 characters`);
  return clean;
};
const plain = (value) => JSON.parse(JSON.stringify(value));
const sameAdjustment = (a, b) => a.label === b.label && a.type === b.type && a.amount === b.amount && a.reason === b.reason;

/** HR's corrections. An unchanged one keeps who entered it and when. */
export const cleanAdjustments = (input, { by, at, previous = [] }) => {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input) || input.length > MAX_ADJUSTMENTS) throw failure(400, `At most ${MAX_ADJUSTMENTS} corrections can be entered`);
  return input.map((item) => {
    const label = String(item?.label ?? "").trim();
    if (!label || label.length > 80) throw failure(400, "Each correction needs a short description");
    if (!["add", "deduct", "bonus"].includes(item.type)) throw failure(400, "Say whether each correction is a bonus, or adds to or deducts from the pay");
    let cents;
    try {
      cents = toCents(item.amount);
    } catch {
      throw failure(400, `${label}: the amount must be a number with at most two decimals`);
    }
    if (cents <= 0n || cents > 1_000_000_000n) throw failure(400, `${label}: the amount must be more than zero and at most 10,000,000`);
    const clean = { label, type: item.type, amount: fromCents(cents), reason: reasonText(item.reason, label) };
    const before = previous.find((entry) => sameAdjustment(entry, clean));
    return before || { ...clean, by, at };
  });
};

const netWith = (calculation, adjustments) => {
  const net = adjustments.reduce((total, item) => total + (item.type === "deduct" ? -toCents(item.amount) : toCents(item.amount)), toCents(calculation.netPay));
  if (net < 0n) throw failure(400, "The corrections deduct more than the pay");
  return fromCents(net);
};

/** Everything that decides the amount. If any of it changes, the saved record no longer stands. */
export const fingerprintOf = (calculation, adjustments) => createHash("sha256").update(JSON.stringify([
  calculation.currency, calculation.salary, calculation.netPay, calculation.salaryTermId, calculation.salaryTermVersion,
  calculation.days.map((day) => [day.date, day.effect, day.leave || "", day.leaveFraction || 0, day.shortSeconds || 0]),
  adjustments.map((item) => [item.type, item.amount, item.label]),
])).digest("hex");

const blockerText = (blocker) => `${blocker.message}${blocker.dates?.length ? ` (${blocker.dates.join(", ")})` : ""}`;

// The same database, with every read made through one transaction.
const readingThrough = (database, transaction) => {
  const bound = (query) => ({
    doc: (id) => { const ref = query.doc(id); return { id, get: () => transaction.get(ref) }; },
    where: (...args) => bound(query.where(...args)),
    get: () => transaction.get(query),
  });
  return { collection: (name) => bound(database.collection(name)), runTransaction: () => { throw new Error("A check inside a payment writes nothing."); } };
};

const zeroPayReasons = (calculation, adjustments) => {
  const count = (effect) => calculation.days.filter((day) => day.effect === effect && day.reason !== "no_record").length;
  const noRecord = calculation.days.filter((day) => day.reason === "no_record").length;
  return [
    calculation.days.every((day) => !["full_day", "short"].includes(day.effect)) ? "There is no verified worked day this month." : "",
    count("leave_day") ? `${count("leave_day")} working day(s) have no attendance.` : "",
    count("none") ? `${count("none")} day(s) have attendance that is not verified.` : "",
    noRecord ? `${noRecord} working day(s) have no attendance recorded.` : "",
    count("absent") ? `${count("absent")} day(s) are Absent.` : "",
    count("unpaid_leave") ? `${count("unpaid_leave")} day(s) are unpaid leave.` : "",
    adjustments.some((item) => item.type === "deduct") ? "HR corrections deduct from the pay." : "",
  ].filter(Boolean);
};
export const ZERO_NOT_CONFIRMED = "This payroll is zero and has not been confirmed. Open it, check the reasons and save it again.";

export const createSystemPayrollService = ({ database, evaluate, readinessOn, payslipNumberFor, now = () => new Date().toISOString() }) => {
  const collection = (name) => database.collection(name);
  const recordRef = (employeeId, period) => collection("payrollRecords").doc(`${employeeId}_${period}`);
  const actor = (user) => user?.name || user?.email || "HR";
  const audit = (transaction, entry) => transaction.set(collection(PAYROLL_AUDIT_COLLECTION).doc(), plain(entry));

  const load = async (employeeId, period, transaction = null) => {
    const reader = transaction ? readingThrough(database, transaction) : database;
    const check = transaction && readinessOn ? readinessOn(reader) : evaluate;
    if (!ID.test(String(employeeId || ""))) throw failure(404, "Employee not found");
    if (!isValidMonth(period)) throw failure(400, "Period must be YYYY-MM");
    if (!isSystemMonth(period)) throw failure(409, `Months before ${CUTOVER_MONTH} are hand-entered. The system does not calculate them.`);
    const snapshot = await reader.collection("employees").doc(employeeId).get();
    if (!snapshot.exists) throw failure(404, "Employee not found");
    const employee = { id: employeeId, ...snapshot.data() };
    const [evaluation, saved] = await Promise.all([check(employee, period), reader.collection("payrollRecords").doc(`${employeeId}_${period}`).get()]);
    return { employee, evaluation, record: saved.exists ? saved.data() : null };
  };

  // Blockers that stop a calculation being saved. A hand-entered record is replaced only with a reason, at save.
  const blocking = (evaluation) => evaluation.blockers.filter((item) => item.code !== "LEGACY_RECORD_EXISTS");

  /** What HR reviews: the figures, every date, what blocks, and whether the saved record still stands. */
  const view = async (employeeId, period) => {
    const { employee, evaluation, record } = await load(employeeId, period);
    const paid = record?.paymentStatus === "Paid";
    const adjustments = record?.source === "system" ? record.adjustments || [] : [];
    const calculation = evaluation.calculation;
    const blockers = blocking(evaluation);
    return {
      employeeId, employeeName: employee.name || "", period, state: evaluation.state,
      blockers, warnings: evaluation.warnings, notes: evaluation.notes, leaveConflicts: evaluation.leaveConflicts,
      calculation: paid ? record.calculation || null : calculation,
      adjustments,
      netPay: paid ? record.netPay ?? null : calculation && blockers.length === 0 ? netWith(calculation, adjustments) : null,
      record,
      manualRecord: Boolean(record) && record.source !== "system",
      zeroPay: !paid && calculation && blockers.length === 0 && Number(netWith(calculation, adjustments)) === 0 ? zeroPayReasons(calculation, adjustments) : null,
      changedSinceSaved: !paid && record?.source === "system" && blockers.length === 0 && Boolean(calculation) && fingerprintOf(calculation, adjustments) !== record.fingerprint,
    };
  };

  /** Why a saved, unpaid record of a system month may not be paid, shared or exported. "" when it stands. */
  const hold = async (employeeId, period, record, transaction = null) => {
    if (!record || record.paymentStatus === "Paid" || !isSystemMonth(period)) return "";
    if (record.source !== "system") return MANUAL_IN_SYSTEM_MONTH;
    const { evaluation } = await load(employeeId, period, transaction);
    const blockers = blocking(evaluation);
    if (blockers.length) return blockers.map(blockerText).join(" ");
    if (Number(record.netPay) === 0 && !record.zeroPayConfirmed) return ZERO_NOT_CONFIRMED;
    if (!evaluation.calculation || fingerprintOf(evaluation.calculation, record.adjustments || []) !== record.fingerprint) return CHANGED_SINCE_SAVED;
    return "";
  };

  const save = async (employeeId, period, body = {}, user) => {
    const { employee, evaluation, record } = await load(employeeId, period);
    if (record?.paymentStatus === "Paid") throw failure(409, "Paid payroll records cannot be edited.");
    const blockers = blocking(evaluation);
    if (blockers.length || !evaluation.calculation) {
      throw failure(409, blockers.length ? blockers.map(blockerText).join(" ") : "This month cannot be calculated.", { blockers });
    }
    const timestamp = now();
    const calculation = evaluation.calculation;
    const previous = record?.source === "system" ? record.adjustments || [] : [];
    const adjustments = cleanAdjustments(body.adjustments, { by: actor(user), at: timestamp, previous });
    const netPay = netWith(calculation, adjustments);
    const changedCorrections = previous.length !== adjustments.length || previous.some((item) => !adjustments.some((other) => sameAdjustment(item, other)));
    let changeReason = "";
    if (record && record.source !== "system") changeReason = reasonText(body.changeReason, "Replacing the hand-entered record");
    else if (record && changedCorrections) changeReason = reasonText(body.changeReason, "Changing a saved payroll");

    const datesWith = (effect) => calculation.days.filter((day) => day.effect === effect).map((day) => day.date);
    const review = body.verification === undefined ? null : cleanVerification(body.verification, {
      shortDates: datesWith("short"), fullDays: datesWith("full_day").length, by: actor(user), at: timestamp,
    });
    if (review?.countsChanged) changeReason = changeReason || reasonText(body.changeReason, "Changing the day counts");
    // A payroll of nothing is saved only when HR says so, with a reason.
    const zero = Number(netPay) === 0;
    if (zero && body.confirmZeroPay !== true) {
      const reasons = zeroPayReasons(calculation, adjustments);
      throw failure(409, `This payroll comes to zero. ${reasons.join(" ")} Confirm that zero is correct before saving.`, { code: "ZERO_PAY", reasons });
    }
    if (zero) changeReason = changeReason || reasonText(body.changeReason, "Saving a zero payroll");
    const payslipNumber = await payslipNumberFor(employee);
    const ref = recordRef(employeeId, period);
    const fingerprint = fingerprintOf(calculation, adjustments);
    return database.runTransaction(async (transaction) => {
      const current = (await transaction.get(ref)).data() || null;
      if (current?.paymentStatus === "Paid") throw failure(409, "Paid payroll records cannot be edited.");
      if ((current?.updatedAt || "") !== (record?.updatedAt || "")) throw failure(409, "This payroll was changed by someone else. Open it again.");
      const next = plain({
        employeeId, period, source: "system", payslipNumber,
        currency: calculation.currency, legacyCurrency: calculation.currency,
        verification: review?.stored,
        total: Number(netPay), netPay, calculation, adjustments, fingerprint,
        zeroPayConfirmed: zero ? { by: actor(user), at: timestamp, reasons: zeroPayReasons(calculation, adjustments) } : undefined,
        paymentStatus: current?.paymentStatus || "Unpaid", paymentHistory: current?.paymentHistory || [],
        createdAt: current?.createdAt || timestamp, updatedAt: timestamp, updatedBy: actor(user),
      });
      transaction.set(ref, next);
      audit(transaction, {
        action: !current ? "payroll.calculated" : current.source === "system" ? "payroll.recalculated" : "payroll.manualRecordReplaced",
        employeeId, period, by: actor(user), at: timestamp, reason: changeReason,
        corrections: adjustments,
        verification: review?.stored,
        before: current ? { total: current.total ?? null, source: current.source || "manual", record: current } : null,
        after: { total: next.total, netPay, fingerprint },
      });
      return next;
    });
  };

  /** One of the two stages of an approved-leave against recorded-work conflict (D4). */
  const decideLeaveConflict = async (employeeId, date, body = {}, user) => {
    const period = String(date || "").slice(0, 7);
    const { evaluation, record } = await load(employeeId, period);
    if (record?.paymentStatus === "Paid") throw failure(409, "Payroll for this month is already paid and is not changed.");
    const conflict = evaluation.leaveConflicts.find((item) => item.date === date);
    if (!conflict) throw failure(409, "There is no approved-leave conflict on this date.");
    if (body.evidenceKey !== conflict.evidenceKey) throw failure(409, "The attendance or leave changed. Open the calculation again and re-check the evidence.");
    const reason = reasonText(body.reason, "Decision");
    const timestamp = now();
    const stamp = { reason, by: actor(user), at: timestamp };
    let next;
    if (body.stage === 1) {
      if (!FINDINGS.includes(body.finding)) throw failure(400, "Say whether the attendance evidence is genuine");
      next = { stage1: { ...stamp, finding: body.finding }, stage2: null };
    } else if (body.stage === 2) {
      if (!conflict.stage1) throw failure(409, "Verify the attendance evidence first (stage 1).");
      if (!OUTCOMES.includes(body.outcome)) throw failure(400, "Choose whether the day was worked or stays as leave");
      if (conflict.stage1.finding === "attendance_wrong" && body.outcome === "worked") throw failure(409, "The attendance was found to be wrong, so the day cannot be confirmed as worked.");
      next = { stage1: conflict.stage1, stage2: { ...stamp, outcome: body.outcome } };
    } else throw failure(400, "Stage must be 1 or 2");

    const ref = collection(DECISIONS_COLLECTION).doc(`${employeeId}_${date}`);
    return database.runTransaction(async (transaction) => {
      const current = (await transaction.get(ref)).data() || null;
      const history = [...(current?.history || []), { stage: body.stage, ...next[`stage${body.stage}`], evidenceKey: conflict.evidenceKey }];
      const decision = plain({ employeeId, date, evidenceKey: conflict.evidenceKey, requestId: conflict.requestId, ...next, history });
      transaction.set(ref, decision);
      audit(transaction, { action: `payroll.leaveConflict.stage${body.stage}`, employeeId, period, date, by: actor(user), at: timestamp, reason, value: body.stage === 1 ? body.finding : body.outcome, attendance: conflict.attendance, requestId: conflict.requestId });
      return decision;
    });
  };

  return { view, save, hold, decideLeaveConflict };
};
