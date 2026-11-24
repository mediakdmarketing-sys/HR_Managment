import { AlertTriangle, CheckCircle2, ClipboardCheck, Eye, FileText, Loader2, MessageCircle, Pencil, Plus } from "lucide-react";
import EmployeeAvatar from "../EmployeeAvatar";
import StatusBadge from "../ui/StatusBadge";
import { formatDuration } from "../../utils/duration";
import { reviewNeeded, ROW_STATUS, rowState } from "../../utils/payrollRow";
import { formatMoney } from "../../payslips/payslipData";
import { whatsappNumber } from "../../payslips/whatsapp";
import ConfirmedSalary from "./ConfirmedSalary";
import RowMenu from "./RowMenu";
import { countReviewDays, needsAttention, REVIEW_STATUS, sheetReviewDays } from "../../utils/attendanceReview";
import { formatDate } from "../../utils/userTime.js";

// The same columns for the heading row and every employee row, from tablet width up.
export const ROW_GRID = "md:grid md:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)] md:items-center md:gap-4";

const paidOn = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : formatDate(value, { day: "numeric", month: "short", year: "numeric" }, "en-GB");
};

const Caption = ({ children }) => <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 md:hidden">{children}</span>;

export default function PayrollRow({ employee, systemMonth, isHr, sending, onDetails, onEdit, onReview, onConfirm, onPayslip, onWhatsApp, onConfirmation }) {
  const { record } = employee;
  const { key, paid, hold, draft, oldBasis, paidSeconds, shortSeconds } = rowState(employee);
  const status = ROW_STATUS[key];
  // Saved figures that no longer match the records are never printed or sent.
  const outdated = !paid && Boolean(employee.attendanceChanged);
  const changed = reviewNeeded(employee);
  // The review panel already says what changed; another hold (a conflict, a missing rate) still shows.
  const otherHold = changed && /(after|since) this payroll was saved|changed after this payroll/i.test(hold) ? "" : hold;
  const amount = (value) => (value === null || value === undefined ? "not available" : formatMoney(Number(value), record.legacyCurrency || record.currency || "LKR"));
  const canSend = record && !outdated && whatsappNumber(employee.phone);
  const lastPayment = record?.paymentHistory?.at(-1);
  const editLocked = paid || (systemMonth && !isHr);
  // Where the month's attendance check stands. A calculated month not yet saved is reviewed when it is opened.
  const stale = employee.attendanceChanged || Boolean(record?.recalculationRequired);
  const review = paid ? ""
    : record ? (stale ? "review" : record.verification ? "verified" : "review")
      : employee.attendanceSheet ? (needsAttention(countReviewDays(sheetReviewDays(employee.attendanceSheet))) ? "review" : "auto") : "";

  const printButton = (
    <button type="button" disabled={!record || outdated} title={!record ? "Add this month's payroll first" : outdated ? "Review and save the payroll again first" : undefined} onClick={onPayslip} className="action-btn disabled:cursor-not-allowed disabled:opacity-40">
      <FileText size={14} aria-hidden="true" />View &amp; print
    </button>
  );
  const editButton = (
    <button
      type="button"
      disabled={editLocked}
      title={paid ? "Paid payroll records cannot be edited." : systemMonth && !isHr ? "Only HR can calculate payroll." : undefined}
      onClick={onEdit}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:cursor-not-allowed disabled:opacity-40 ${record ? "bg-teal-50 text-teal-700 hover:bg-teal-100" : "bg-teal-700 text-white hover:bg-teal-800"}`}
    >
      {record ? <Pencil size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
      {paid ? "Locked" : systemMonth ? (record ? "Review" : "Calculate") : record ? "Edit" : "Add"}
    </button>
  );
  const confirmButton = (
    <button
      type="button"
      disabled={Boolean(hold)}
      title={hold || undefined}
      onClick={onConfirm}
      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:cursor-not-allowed disabled:opacity-40"
    >
      <CheckCircle2 size={14} aria-hidden="true" />Confirm paid
    </button>
  );

  return (
    <li data-testid={`payroll-row-${employee.id}`} className={`border-l-4 px-4 py-4 sm:px-5 ${key === "hold" ? "border-l-red-300" : "border-l-transparent"}`}>
      <div className={ROW_GRID}>
        <div className="flex min-w-0 items-center gap-3">
          <EmployeeAvatar id={employee.id} name={employee.name} size="md" />
          <div className="min-w-0">
            <p className="truncate font-semibold text-slate-800">{employee.name}</p>
            <p className="truncate text-xs text-slate-500">{employee.id} · {employee.department}</p>
            <p className="truncate text-xs text-slate-500">{employee.email}</p>
            <ConfirmedSalary salary={employee.confirmedSalary} employeeId={employee.id} compact />
          </div>
        </div>

        <dl className="mt-3 grid grid-cols-2 gap-3 md:contents">
          <div className="min-w-0">
            <dt><Caption>Payable hours</Caption></dt>
            <dd>
              {oldBasis ? (
                <span className="text-xs font-semibold text-amber-700">Old basis: {record.fullDays} full / {record.halfDays} half</span>
              ) : paidSeconds === undefined ? (
                <span className="text-sm text-slate-500">—</span>
              ) : (
                <>
                  <span className="block text-sm font-semibold tabular-nums text-slate-800" data-testid={draft ? `draft-hours-${employee.id}` : undefined}>{formatDuration(paidSeconds)}</span>
                  {shortSeconds > 0 && <span className="block text-xs font-medium tabular-nums text-amber-700">{formatDuration(shortSeconds)} short</span>}
                  {shortSeconds === 0 && <span className="block text-xs text-slate-500">No shortfall</span>}
                </>
              )}
            </dd>
          </div>
          <div className="min-w-0">
            <dt><Caption>Amount</Caption></dt>
            <dd>
              {record ? (
                <span className="text-base font-bold tabular-nums text-slate-900">{formatMoney(record.total, record.legacyCurrency || "LKR")}</span>
              ) : draft ? (
                <span data-testid={`draft-total-${employee.id}`}>
                  {draft.total === null
                    ? <span className="block text-sm font-semibold text-amber-700">Rate not set: HR to confirm</span>
                    : <span className="block text-base font-bold tabular-nums text-slate-600">{formatMoney(draft.total, "LKR")}</span>}
                  <span className="block text-[11px] text-slate-500">Draft from attendance, not saved</span>
                </span>
              ) : (
                <span className="text-sm text-slate-500">Not added{!systemMonth && employee.suggested && !employee.suggested.fullDayRate && <span className="block text-xs font-semibold text-amber-700">Rate not set</span>}</span>
              )}
            </dd>
          </div>
        </dl>

        <div className="mt-3 md:mt-0">
          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
          {review && !changed && <p className="mt-1 text-[11px] font-semibold text-slate-500" data-testid={`review-${employee.id}`}>{record?.verification && review === "verified" ? "Payroll Prepared · HR Verified" : REVIEW_STATUS[review].label}</p>}
          {employee.confirmation && (
            <p className={`mt-1 text-[11px] font-semibold ${employee.confirmation.outdated || employee.confirmation.status.startsWith("Disputed") ? "text-amber-700" : "text-slate-500"}`} data-testid={`confirmation-${employee.id}`}>
              {employee.confirmation.status}{employee.confirmation.outdated ? " (out of date)" : ""}
            </p>
          )}
          {lastPayment && (
            <p className="mt-1 text-[11px] text-slate-500">
              Last confirmed: {paidOn(lastPayment.confirmedAt)}{lastPayment.reference ? ` · Ref: ${lastPayment.reference}` : ""}
            </p>
          )}
        </div>
      </div>

      {otherHold && (
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700" data-testid={`hold-${employee.id}`}>
          <AlertTriangle size={14} aria-hidden="true" className="mt-px shrink-0" />{otherHold}
        </p>
      )}

      {changed && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900" data-testid={`outdated-${employee.id}`}>
          <span>
            <strong>Review required: {changed.reason.toLowerCase()} after this payroll was saved.</strong>{" "}
            Saved {amount(changed.savedAmount)}, latest {amount(changed.latestAmount)} (not saved).
            {employee.latestPay && <> Latest attendance: {formatDuration(employee.latestPay.payableSeconds)}.</>}
            {changed.changedAt && <> Changed {paidOn(changed.changedAt)}.</>}
          </span>
          <button type="button" onClick={systemMonth ? onEdit : onReview} disabled={editLocked} className="action-btn">Review &amp; recalculate</button>
        </div>
      )}
      {paid && employee.attendanceChangedAfterPayment && (
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900" data-testid={`paid-changed-${employee.id}`}>
          <AlertTriangle size={14} aria-hidden="true" className="mt-px shrink-0" />Attendance was changed after this payment. The paid figures are unchanged.
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 md:justify-end">
        {/* One main action for where the row stands; the rest are under More. */}
        {!changed && (paid ? printButton : record && !hold ? confirmButton : editButton)}
        <RowMenu label={`More actions for ${employee.name}`}>
          <button type="button" onClick={onDetails} className="action-btn">
            <Eye size={14} aria-hidden="true" />View details
          </button>
          {!paid && printButton}
          {isHr && (
            <button type="button" disabled={!record} title={!record ? "Add this month's payroll first" : undefined} onClick={onConfirmation} className="action-btn disabled:cursor-not-allowed disabled:opacity-40">
              <ClipboardCheck size={14} aria-hidden="true" />Salary confirmation
            </button>
          )}
          <button
            type="button"
            disabled={!canSend || sending}
            title={!record ? "Add this month's payroll first" : outdated ? "Review and save the payroll again first" : !canSend ? "Add a phone number to this employee's profile" : "Send the payslip on WhatsApp"}
            onClick={onWhatsApp}
            className="action-btn disabled:cursor-not-allowed disabled:opacity-40"
          >
            {sending ? <Loader2 className="animate-spin" size={14} aria-hidden="true" /> : <MessageCircle size={14} aria-hidden="true" />}WhatsApp
          </button>
          {(paid || changed || (record && !hold)) && editButton}
          {record && !paid && (hold || changed) && confirmButton}
        </RowMenu>
      </div>
    </li>
  );
}
