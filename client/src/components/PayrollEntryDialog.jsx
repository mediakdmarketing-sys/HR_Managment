import { useState } from "react";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import {
  calculateWorkbookPayrollPreview,
  formatMoney,
  formatPeriod,
  previewHoursPay,
} from "../payslips/payslipData";
import { currencyOptions } from "../utils/payrollAttendance";
import { formatDuration } from "../utils/duration";
import AttendanceDays, { PayFigures } from "./payroll/AttendanceDays";
import PayrollHistory from "./payroll/PayrollHistory";
import PasswordConfirmDialog from "./PasswordConfirmDialog";
import { isReauthRequired } from "../utils/reauth";
import { workingDaysInMonth } from "../utils/attendanceMonth";
import { REQUIRED_PRODUCTIVE_HOURS } from "../utils/workRules";
import Modal from "./ui/Modal";
import SavedAndLatest from "./payroll/SavedAndLatest";
import AttendanceReview, { ReviewStatus } from "./payroll/AttendanceReview";
import useAttendanceReview from "./payroll/useAttendanceReview";
import ConfirmedSalary from "./payroll/ConfirmedSalary";
import { salaryTermsPath, sheetReviewDays } from "../utils/attendanceReview";

const inputClassName =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-right text-sm text-slate-700 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

const previewMoney = (amount, currency) =>
  /^[A-Z]{3}$/.test(String(currency || "").toUpperCase())
    ? formatMoney(amount, String(currency).toUpperCase())
    : Number(amount).toFixed(2);

// Pay is for hours worked. The payable hours come from attendance (HR may type a different figure,
// with a reason). The Full Day Rate and increment come from the employee's salary configuration (Salary
// Terms) and cannot be typed here; without a rate nothing can be saved: none is assumed.
function PayrollEntryDialog({ employee, period, onSave, onClose }) {
  const rate = employee.suggested || {};
  const sheet = employee.attendanceSheet || null;
  const recorded = Boolean(sheet?.days.length);
  const attendanceHours = recorded ? Math.round((sheet.counts.payableSeconds / 3600) * 100) / 100 : null;
  // null follows attendance. A saved figure that HR typed stays typed.
  // When attendance changed after the save, the editor starts from the latest attendance: hours typed and
  // day decisions made for the old records are not carried over.
  const outdated = Boolean(employee.attendanceChanged);
  const [typedHours, setTypedHours] = useState(() => {
    const record = outdated ? null : employee.record;
    return record?.payBasis && record.payableSeconds !== record.attendancePayableSeconds ? String(record.payableHours) : null;
  });
  const [askPassword, setAskPassword] = useState(null);
  const [entry, setEntry] = useState({
    bonus: employee.record?.bonus || "",
    workbookEnabled: Boolean(employee.record?.workbookBreakdown),
    basicSalary: employee.record?.workbookBreakdown?.basicSalary ?? "",
    allowance: employee.record?.workbookBreakdown?.allowance ?? "",
    incentive: employee.record?.workbookBreakdown?.incentive ?? "",
    noPayLeaveDays: employee.record?.workbookBreakdown?.noPayLeaveDays ?? "",
    missingLeadsHours: employee.record?.workbookBreakdown?.missingLeadsHours ?? "",
    // A new breakdown starts from the company rule: this month's Monday-to-Saturday days, and the
    // 9 productive hours Attendance uses. A saved breakdown keeps its own values.
    workingDayDivisor: employee.record?.workbookBreakdown?.workingDayDivisor ?? (workingDaysInMonth(period) || 26),
    hoursPerDay: employee.record?.workbookBreakdown?.hoursPerDay ?? REQUIRED_PRODUCTIVE_HOURS,
    incentiveNetTreatment: employee.record?.workbookBreakdown?.incentiveNetTreatment ?? "unconfirmed",
    currency: employee.record?.workbookBreakdown?.currency ?? "",
  });
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [correctionReason, setCorrectionReason] = useState("");
  const review = useAttendanceReview(sheetReviewDays(sheet), outdated ? undefined : employee.record?.verification);
  const status = employee.record?.verification && !employee.attendanceChanged && !review.confirmed ? "prepared" : review.status;
  const hours = typedHours ?? (attendanceHours ?? "");
  const overridden = recorded && typedHours !== null && typedHours !== "" && Math.abs(Number(typedHours) - attendanceHours) >= 0.01;
  const payableSeconds = overridden || !recorded ? Math.round((Number(hours) || 0) * 3600) : sheet.counts.payableSeconds;
  const preview = previewHoursPay({ payableSeconds, fullDayRate: rate.fullDayRate, bonus: entry.bonus });
  const rateSet = Number(rate.fullDayRate) > 0;
  // No attendance record at all: any hours HR gives need a reason (the server checks the same).
  const manualEntry = !(sheet?.counts.recordedDays > 0) && (!recorded || (typedHours !== null && typedHours !== ""));
  const reasonMissing = (manualEntry && !correctionReason.trim()) || (review.countsChanged && correctionReason.trim().length < 10);
  const requiredSeconds = sheet?.counts.requiredSeconds ?? workingDaysInMonth(period) * REQUIRED_PRODUCTIVE_HOURS * 3600;
  const referencePreview = calculateWorkbookPayrollPreview(entry);

  const update = (event) => setEntry((current) => ({ ...current, [event.target.name]: event.target.value }));

  const submit = async (event) => {
    event?.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    setError("");
    try {
      const legacy = { bonus: Number(entry.bonus) || 0, verification: review.payload() };
      // Without a figure here the server pays what attendance shows.
      if (overridden || manualEntry) legacy.payableHours = hours === "" ? "" : Number(hours);
      if (entry.workbookEnabled) {
        Object.assign(
          legacy,
          Object.fromEntries(
            ["basicSalary", "allowance", "incentive", "noPayLeaveDays", "missingLeadsHours", "workingDayDivisor", "hoursPerDay"]
              .map((key) => [key, Number(entry[key]) || 0]),
          ),
          {
            workbookEnabled: true,
            currency: entry.currency,
            incentiveNetTreatment: entry.incentiveNetTreatment,
          },
        );
      } else {
        legacy.workbookEnabled = false;
      }
      // Changing a saved record needs a reason; the server checks it and keeps it in the audit log.
      if (correctionReason.trim()) legacy.correctionReason = correctionReason.trim();
      if (sheet) legacy.attendanceFingerprint = sheet.fingerprint;
      // Someone else's newer save is refused rather than overwritten.
      legacy.expectedUpdatedAt = employee.record?.updatedAt || "";
      await onSave(legacy);
    } catch (saveError) {
      // The five minutes after the password check have passed: ask again, then save.
      if (isReauthRequired(saveError)) setAskPassword(true);
      else setError(saveError.response?.data?.message || "Unable to save the payroll details.");
      setIsSaving(false);
    }
  };

  return (
    <>
      <Modal
        size="lg"
        title={`${employee.record ? "Edit payroll" : "Add payroll"} · ${formatPeriod(period)}`}
        description={`${employee.name} · ${employee.id} · ${employee.department}`}
        busy={isSaving}
        onClose={onClose}
        footer={
          <>
            <button type="button" data-dismiss onClick={onClose} disabled={isSaving} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
            <button type="submit" form="payroll-entry" disabled={isSaving || !rateSet || reasonMissing || !review.ready} className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
              {isSaving && <Loader2 className="animate-spin" size={16} />}
              Save
            </button>
          </>
        }
      >
        <form id="payroll-entry" onSubmit={submit}>
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <ConfirmedSalary salary={employee.confirmedSalary} employeeId={employee.id} />
            <ReviewStatus status={status} />
          </div>
          {employee.confirmedSalary?.confirmed && <p className="mb-3 text-xs text-slate-500">This month is paid from the Full Day Rate below, not the monthly salary. Monthly-salary pay starts January 2027.</p>}
          {outdated && (
            <div className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-800" data-testid="recalculation">
              <p className="font-semibold">{employee.review?.reason || "Attendance changed"} after this payroll was saved. Check the figures and save again.</p>
              <SavedAndLatest record={employee.record} payableSeconds={payableSeconds} total={rateSet ? preview.total : null} />
              <p className="mt-1 text-xs">Nothing changes until you press Save.</p>
            </div>
          )}
          {!recorded && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">No daily attendance is recorded for this month. Enter the payable hours only after verifying them.</p>}
          {!rateSet && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900" data-testid="rate-missing">Rate not set. Save this employee&apos;s Full Day Rate in Salary Terms first; none is assumed. <Link to={salaryTermsPath(employee.id)} className="underline">Set Full Day Rate</Link></p>}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="text-xs font-semibold text-slate-600" data-testid="configured-rate">
              Full Day Rate (LKR, 9 hours)
              <span className="mt-1 block py-2 text-right text-sm text-slate-800">{rateSet ? formatMoney(rate.fullDayRate, "LKR") : "Rate not set"}</span>
              {rateSet && <span className="block font-normal text-slate-400">From {formatPeriod(rate.rateFrom)}{rate.increment > 0 ? `, includes increment ${formatMoney(rate.increment, "LKR")}` : ""}</span>}
            </div>
            <label className="text-xs font-semibold text-slate-600">
              Payable hours
              <input type="number" min="0" max="279" step="0.01" required value={hours} onChange={(event) => setTypedHours(event.target.value)} className={`${inputClassName} mt-1`} />
              {recorded && <span className="mt-0.5 block font-normal text-slate-400">Attendance: {formatDuration(sheet.counts.payableSeconds)}</span>}
            </label>
            <label className="text-xs font-semibold text-slate-600">
              Bonus (LKR, fixed)
              <input type="number" min="0" step="0.01" name="bonus" value={entry.bonus} onChange={update} className={`${inputClassName} mt-1`} />
              <span className="mt-0.5 block font-normal text-slate-400">This month only, on top of the hours</span>
            </label>
          </div>
          {overridden && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-amber-800">These hours differ from attendance, so a reason is needed.</span>
              <button type="button" onClick={() => setTypedHours(null)} className="rounded-lg border border-teal-300 bg-white px-2 py-1 font-semibold text-teal-800 hover:bg-teal-100">Use attendance hours</button>
            </div>
          )}
          <div className="my-4">
            <PayFigures pay={{ requiredSeconds, workedSeconds: recorded ? sheet.counts.workedSeconds : null, payableSeconds, shortfallSeconds: Math.max(0, requiredSeconds - payableSeconds), hourlyRate: rateSet ? preview.hourlyRate : null, total: rateSet ? preview.total : null }} />
          </div>
          <div className="space-y-4">
            <AttendanceReview review={review} />
            {sheet && <AttendanceDays sheet={sheet} />}
          </div>
          <section className="mt-6 rounded-xl border border-slate-200 p-4">
            <label className="flex items-start gap-3 text-sm font-semibold text-slate-800">
              <input
                type="checkbox"
                checked={entry.workbookEnabled}
                onChange={(event) => update({ target: { name: "workbookEnabled", value: event.target.checked } })}
                className="mt-1 h-4 w-4 accent-teal-700"
              />
              Use the optional Excel workbook salary breakdown
            </label>
            <p className="mt-2 text-xs text-slate-500">
              For reference only: the amount paid is always the hours calculation above. Workbook reference: gross = basic salary + allowance (incentive excluded). For a new breakdown the working-day divisor starts as this month’s Monday-to-Saturday days ({workingDaysInMonth(period)}) and hours per day as {REQUIRED_PRODUCTIVE_HOURS}, the same rule Attendance uses; both can be changed for each payroll record.
            </p>
            {entry.workbookEnabled && (
              <>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {[
                    ["basicSalary", "Basic salary"],
                    ["allowance", "Allowance"],
                    ["incentive", "Incentive"],
                    ["noPayLeaveDays", "No-pay leave days"],
                    ["missingLeadsHours", "Missing leads hours"],
                    ["workingDayDivisor", "Working-day divisor"],
                    ["hoursPerDay", "Hours per day"],
                  ].map(([key, label]) => (
                    <label key={key} className="text-xs font-semibold text-slate-600">
                      {label}
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={entry[key]}
                        onChange={update}
                        name={key}
                        required
                        className={`${inputClassName} mt-1 text-right`}
                      />
                    </label>
                  ))}
                  <label className="text-xs font-semibold text-slate-600">
                    Payment currency
                    <select
                      value={entry.currency}
                      onChange={update}
                      name="currency"
                      required
                      className={`${inputClassName} mt-1`}
                    >
                      <option value="">Select currency</option>
                      {currencyOptions(entry.currency).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-600">
                    Incentive treatment in net pay
                    <select
                      value={entry.incentiveNetTreatment}
                      onChange={update}
                      name="incentiveNetTreatment"
                      className={`${inputClassName} mt-1`}
                    >
                      <option value="unconfirmed">Not configured — net pay pending HR decision</option>
                      <option value="include">Include incentive after deductions</option>
                      <option value="exclude">Exclude incentive from net pay</option>
                    </select>
                  </label>
                </div>
                {referencePreview && (
                  <div className="mt-4 grid gap-2 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-2">
                    <p>Gross salary (incentive excluded): <strong>{previewMoney(referencePreview.grossSalary, entry.currency)}</strong></p>
                    <p>No-pay leave deduction: <strong>{previewMoney(referencePreview.noPayLeaveDeduction, entry.currency)}</strong></p>
                    <p>Missing leads deduction: <strong>{previewMoney(referencePreview.missingLeadsDeduction, entry.currency)}</strong></p>
                    <p>Net pay: <strong>{referencePreview.netPay === null ? "Pending HR incentive policy" : previewMoney(referencePreview.netPay, entry.currency)}</strong></p>
                  </div>
                )}
                {!entry.currency && <p className="mt-2 text-xs text-amber-800">Choose the payment currency explicitly; it is not inferred from employment country.</p>}
                <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                  HR review required: the supplied workbook excludes incentive from gross salary, and its net-pay treatment is not established by that formula. Select an explicit treatment before a net amount is calculated.
                </p>
              </>
            )}
          </section>
          {(employee.record || overridden || manualEntry || review.countsChanged) && (
            <label className="mt-4 block text-xs font-semibold text-slate-600">
              {manualEntry
                ? `Reason for entering hours without attendance (required${employee.record ? "; at least 10 characters to change a saved figure" : ""})`
                : "Reason for this change (needed when a saved figure, the attendance hours or the counts are changed, at least 10 characters)"}
              <input type="text" value={correctionReason} maxLength={500} onChange={(event) => setCorrectionReason(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100" />
            </label>
          )}
          {employee.record && <PayrollHistory employeeId={employee.id} period={period} />}
          {error && <p role="alert" className="mt-4 text-sm text-red-600">{error}</p>}
        </form>
      </Modal>
      {askPassword && (
        <PasswordConfirmDialog
          title="Confirm your password to save"
          description="Payroll changes need your password again."
          onConfirmed={async () => { setAskPassword(null); await submit(); }}
          onClose={() => setAskPassword(null)}
        />
      )}
    </>
  );
}

export default PayrollEntryDialog;
