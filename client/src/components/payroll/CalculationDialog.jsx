import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { decideLeaveConflict, getPayrollCalculation, savePayrollCalculation } from "../../api/payrollApi";
import { formatMoney, formatPeriod } from "../../payslips/payslipData";
import { formatDuration } from "../../utils/duration";
import Modal from "../ui/Modal";
import AttendanceReview, { ReviewStatus } from "./AttendanceReview";
import useAttendanceReview from "./useAttendanceReview";
import ConfirmedSalary from "./ConfirmedSalary";
import { calculationReviewDays } from "../../utils/attendanceReview";
import PasswordConfirmDialog from "../PasswordConfirmDialog";
import { Loading } from "../ui/Loader";

// HR reviews the automatic figures of one month, adds corrections with reasons and saves them. The figures
// come from the confirmed salary, the attendance and the approved leave; nothing here can override a blocker.
const field = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";
const DAY_LABELS = {
  full_day: "Full day", short: "Short time", absent: "Absent (unpaid)", paid_leave: "Paid leave or holiday", unpaid_leave: "Unpaid leave",
  absent_conflict: "Attendance conflict", conflict: "Leave conflict", none: "No verified hours (not paid)", leave_day: "Leave Day, no record (unpaid)",
};
const failureText = (error, fallback) => error.response?.data?.message || error.message || fallback;
const sameCorrection = (a, b) => a.label === b.label && a.type === b.type && Number(a.amount) === Number(b.amount) && a.reason === b.reason;

function ConflictStages({ employeeId, conflict, onDecided }) {
  const [finding, setFinding] = useState("attendance_genuine");
  const [outcome, setOutcome] = useState("leave");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const stage = conflict.state === "open" ? 1 : 2;
  const attendanceWrong = conflict.stage1?.finding === "attendance_wrong";
  const record = async () => {
    setBusy(true);
    setError("");
    try {
      await decideLeaveConflict(employeeId, conflict.date, { stage, reason, evidenceKey: conflict.evidenceKey, ...(stage === 1 ? { finding } : { outcome: attendanceWrong ? "leave" : outcome }) });
      setReason("");
      await onDecided();
    } catch (failure) {
      setError(failureText(failure, "The decision could not be recorded."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm" data-testid={`leave-conflict-${conflict.date}`}>
      <p className="font-semibold text-amber-900">{conflict.date}: approved {conflict.leaveType} and recorded work</p>
      <p className="text-xs text-slate-600">{conflict.attendance.map((item) => `${item.status || "No status"} ${item.clockIn || "?"} – ${item.clockOut || "?"}`).join("; ")}</p>
      {conflict.stage1 && <p className="text-xs text-slate-600">Stage 1 by {conflict.stage1.by}: attendance {conflict.stage1.finding === "attendance_genuine" ? "genuine" : "wrong"}. {conflict.stage1.reason}</p>}
      {conflict.state === "resolved" ? (
        <p className="text-xs font-semibold text-emerald-700">Decided by {conflict.stage2.by}: {conflict.stage2.outcome === "worked" ? "Worked" : "Leave stands"}. {conflict.stage2.reason}</p>
      ) : (
        <div className="space-y-2">
          {stage === 1 ? (
            <label className="block text-xs font-semibold text-slate-600">Stage 1: the attendance evidence
              <select className={field} value={finding} onChange={(event) => setFinding(event.target.value)}>
                <option value="attendance_genuine">The attendance is genuine</option>
                <option value="attendance_wrong">The attendance is wrong</option>
              </select>
            </label>
          ) : (
            <label className="block text-xs font-semibold text-slate-600">Stage 2: what the day finally was
              <select className={field} value={attendanceWrong ? "leave" : outcome} disabled={attendanceWrong} onChange={(event) => setOutcome(event.target.value)}>
                <option value="leave">Leave stands</option>
                <option value="worked">Worked (Present)</option>
              </select>
            </label>
          )}
          <label className="block text-xs font-semibold text-slate-600">Reason for {conflict.date} (at least 10 characters)
            <input type="text" className={field} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
          </label>
          {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
          <button type="button" className="action-btn" disabled={busy || reason.trim().length < 10} onClick={record}>Record stage {stage}</button>
        </div>
      )}
    </li>
  );
}

export default function CalculationDialog({ employee, period, onSaved, onClose }) {
  const [view, setView] = useState(null);
  const [corrections, setCorrections] = useState([]);
  const [changeReason, setChangeReason] = useState("");
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // Read again after a conflict decision or a refused save, keeping the corrections HR has typed.
  const [version, setVersion] = useState(0);
  const keepCorrections = useRef(false);
  const reload = () => {
    keepCorrections.current = true;
    setVersion((current) => current + 1);
  };
  useEffect(() => {
    let active = true;
    getPayrollCalculation(employee.id, period)
      .then((response) => {
        if (!active) return;
        const data = response.data.data;
        setView(data);
        if (!keepCorrections.current) setCorrections(data.adjustments.map((item) => ({ ...item })));
      })
      .catch((failure) => { if (active) setError(failureText(failure, "The calculation could not be loaded.")); });
    return () => { active = false; };
  }, [employee.id, period, version]);

  const calculation = view?.calculation;
  const review = useAttendanceReview(calculationReviewDays(calculation), employee.attendanceChanged ? undefined : employee.record?.verification);
  const money = (value) => formatMoney(Number(value), calculation?.currency || "LKR");
  const saved = view?.adjustments || [];
  const correctionsChanged = view && (saved.length !== corrections.length || saved.some((item) => !corrections.some((other) => sameCorrection(item, other))));
  const [zeroConfirmed, setZeroConfirmed] = useState(false);
  const incomplete = corrections.some((item) => !item.label.trim() || !(Number(item.amount) > 0) || item.reason.trim().length < 10);
  const net = calculation
    ? corrections.reduce((total, item) => total + (item.type === "deduct" ? -1 : 1) * (Number(item.amount) || 0), Number(calculation.netPay))
    : 0;
  // Nothing to pay is saved only when HR says so and gives a reason.
  const isZero = Boolean(calculation) && view.blockers.length === 0 && Math.abs(net) < 0.005;
  const needsReason = isZero || (Boolean(view?.record) && (view.manualRecord || correctionsChanged));
  const canSave = Boolean(calculation) && view.blockers.length === 0 && !incomplete && net >= 0 && (!isZero || zeroConfirmed) && (!needsReason || changeReason.trim().length >= 10) && review.ready && (!review.countsChanged || changeReason.trim().length >= 10);
  const change = (index, key, value) => setCorrections((current) => current.map((item, at) => (at === index ? { ...item, [key]: value } : item)));

  // Saving payroll needs the password again; the server checks the sign-in itself.
  const [askPassword, setAskPassword] = useState(false);
  const submit = (event) => {
    event.preventDefault();
    if (canSave && !isSaving) setAskPassword(true);
  };
  const save = async () => {
    setAskPassword(false);
    if (!canSave || isSaving) return;
    setIsSaving(true);
    setError("");
    try {
      const response = await savePayrollCalculation(employee.id, period, {
        adjustments: corrections.map(({ label, type, amount, reason }) => ({ label, type, amount, reason })),
        changeReason,
        verification: review.payload(),
        ...(isZero ? { confirmZeroPay: zeroConfirmed } : {}),
      });
      onSaved(response.data.data);
    } catch (failure) {
      setError(failureText(failure, "The payroll could not be saved."));
      setIsSaving(false);
      reload();
    }
  };

  const row = (label, value, testId) => (
    <div className="flex justify-between gap-3 py-1.5" data-testid={testId}>
      <dt className="text-slate-600">{label}</dt>
      <dd className="font-semibold tabular-nums text-slate-800">{value}</dd>
    </div>
  );

  return (
    <>
      <Modal
        size="lg"
        title={`Payroll calculation for ${employee.name}`}
        description={`${formatPeriod(period)} · ${employee.id} · ${employee.department}`}
        busy={isSaving}
        onClose={onClose}
        footer={
          <>
            <button type="button" data-dismiss onClick={onClose} disabled={isSaving} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
            <button type="submit" form="payroll-calculation" disabled={!canSave || isSaving} className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
              {isSaving && <Loader2 className="animate-spin" size={16} />}
              Save payroll
            </button>
          </>
        }
      >
        <form id="payroll-calculation" onSubmit={submit} className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <ConfirmedSalary salary={employee.confirmedSalary} employeeId={employee.id} />
            {calculation && <ReviewStatus status={employee.record?.verification && !view.changedSinceSaved && !review.confirmed ? "prepared" : review.status} />}
          </div>
          {!view && !error && <Loading label="Calculating…" />}
          {view?.blockers.length > 0 && (
            <ul className="space-y-1 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800" data-testid="calculation-blockers">
              {view.blockers.map((item) => <li key={item.code}><strong>{item.message}</strong>{item.dates?.length ? ` (${item.dates.join(", ")})` : ""} {item.action}</li>)}
            </ul>
          )}
          {(view?.changedSinceSaved || view?.record?.recalculationRequired) && view.record?.paymentStatus !== "Paid" && <p className="rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-800">{view.record?.recalculationRequired?.reason || "Attendance, leave or salary changed"} after this payroll was saved. Review and save it again.{view.record?.netPay != null && view.netPay != null && <span className="mt-1 block" data-testid="saved-and-latest-net">Saved net pay {money(view.record.netPay)} → latest {money(view.netPay)}.</span>}</p>}
          {view?.manualRecord && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">A hand-entered record of {money(view.record.total || 0)} exists. Saving replaces it; the old figures are kept in the audit log.</p>}
          {view?.leaveConflicts.length > 0 && (
            <ul className="space-y-2">{view.leaveConflicts.map((conflict) => <ConflictStages key={conflict.date} employeeId={employee.id} conflict={conflict} onDecided={reload} />)}</ul>
          )}
          {view?.warnings.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-slate-600">{view.warnings.map((item) => <li key={item.code}>{item.message}</li>)}</ul>
          )}

          {calculation && (
            <>
              <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200 px-4 py-1 text-sm">
                {row(`Monthly salary (${calculation.salarySource?.document?.reference || "confirmed salary term"})`, money(calculation.salary), "calc-salary")}
                {row("Working days (Monday to Saturday)", calculation.workingDays)}
                {row("Required / payable hours", `${formatDuration(calculation.requiredSeconds)} / ${formatDuration(calculation.payableSeconds)}`, "calc-hours")}
                {row("Hourly rate (shown rounded)", money(calculation.hourlyRate), "calc-rate")}
                {row(`Absent: ${calculation.absentDays} day(s)`, `− ${money(calculation.deductions.absence)}`, "calc-absence")}
                {row(`Unpaid leave: ${calculation.unpaidLeaveDays} day(s)`, `− ${money(calculation.deductions.unpaidLeave)}`, "calc-unpaid-leave")}
                {row(`Short time: ${formatDuration(calculation.shortSeconds)}`, `− ${money(calculation.deductions.shortTime)}`, "calc-short")}
                {row(`No verified attendance: ${calculation.days.filter((day) => day.effect === "none").length} day(s)`, `− ${money(calculation.deductions.unverified || 0)}`, "calc-unrecorded")}
                {row(view.blockers.length ? "Before corrections (blocked, not final)" : "Before corrections", money(calculation.netPay))}
              </dl>

              <AttendanceReview review={review} />

              <details className="rounded-xl border border-slate-200 px-4 py-2 text-sm">
                <summary className="cursor-pointer font-semibold text-slate-700">Every working date</summary>
                <ul className="mt-2 text-xs" data-testid="calculation-days">
                  {calculation.days.map((day) => (
                    <li key={day.date} className="flex justify-between gap-3 border-b border-slate-100 py-1">
                      <span>{day.date}</span>
                      <span className="text-right text-slate-600">{DAY_LABELS[day.effect] || day.effect}{day.shortSeconds ? ` ${formatDuration(day.shortSeconds)}` : ""}{day.leave && !day.effect.endsWith("_leave") ? `, ${day.leaveFraction} day ${day.leave} leave` : ""}{day.reason && day.effect !== "none" ? ` · ${day.reason}` : ""}</span>
                    </li>
                  ))}
                </ul>
              </details>

              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold text-slate-700">HR corrections (each needs a reason)</legend>
                {corrections.map((item, index) => (
                  <div key={index} className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-[2fr_1fr_1fr]">
                    <label className="text-xs font-semibold text-slate-600">Correction {index + 1}<input type="text" className={field} value={item.label} maxLength={80} onChange={(event) => change(index, "label", event.target.value)} /></label>
                    <label className="text-xs font-semibold text-slate-600">Effect {index + 1}<select className={field} value={item.type} onChange={(event) => change(index, "type", event.target.value)}><option value="add">Add to pay</option><option value="bonus">Bonus (fixed)</option><option value="deduct">Deduct</option></select></label>
                    <label className="text-xs font-semibold text-slate-600">Amount {index + 1}<input type="number" min="0.01" step="0.01" className={field} value={item.amount} onChange={(event) => change(index, "amount", event.target.value)} /></label>
                    <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Reason for correction {index + 1}<input type="text" className={field} value={item.reason} maxLength={500} onChange={(event) => change(index, "reason", event.target.value)} /></label>
                    <button type="button" className="action-btn self-end justify-self-end" onClick={() => setCorrections((current) => current.filter((_, at) => at !== index))}>Remove</button>
                  </div>
                ))}
                <button type="button" className="action-btn" onClick={() => setCorrections((current) => [...current, { label: "", type: "add", amount: "", reason: "" }])}>Add correction</button>
              </fieldset>

              {isZero && (
                <div role="alert" data-testid="zero-pay" className="rounded-xl border-2 border-red-300 bg-red-50 p-3 text-sm text-red-900">
                  <p className="font-bold">This payroll comes to zero.</p>
                  <ul className="mt-1 list-disc pl-5">{(view.zeroPay || ["HR corrections bring the pay to zero."]).map((item) => <li key={item}>{item}</li>)}</ul>
                  <label className="mt-2 flex items-start gap-2 font-semibold">
                    <input type="checkbox" checked={zeroConfirmed} onChange={(event) => setZeroConfirmed(event.target.checked)} className="mt-0.5 h-4 w-4" />
                    I have checked attendance and salary, and zero is correct
                  </label>
                </div>
              )}

              {(needsReason || review.countsChanged) && (
                <label className="block text-xs font-semibold text-slate-600">Reason for changing the saved payroll (at least 10 characters)
                  <input type="text" className={field} value={changeReason} maxLength={500} onChange={(event) => setChangeReason(event.target.value)} />
                </label>
              )}
              {view.blockers.length === 0 && <p className="text-right text-lg font-bold text-teal-700" data-testid="calc-net">Net pay {money(net.toFixed(2))}</p>}
            </>
          )}
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </form>
      </Modal>
      {askPassword && (
        <PasswordConfirmDialog
          title="Confirm your password to save"
          description="Payroll changes need your password again."
          onConfirmed={save}
          onClose={() => setAskPassword(false)}
        />
      )}
    </>
  );
}
