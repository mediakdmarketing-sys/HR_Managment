// HR's view of how a month is paid: the hours, the rate and what each recorded date pays. Read only;
// attendance records are corrected in Attendance, never here.
import { formatMoney } from "../../payslips/payslipData";
import { formatDuration } from "../../utils/duration";
import { REQUIRED_PRODUCTIVE_HOURS } from "../../utils/workRules";

const KIND_LABELS = { full: "Full day", short: "Short day", absent: "Absent: not paid", leave: "Leave: not paid", leave_day: "Leave Day: not paid", paid_leave: "Paid leave or holiday", sunday: "Sunday: not paid", conflict: "Conflict: resolve in Attendance", unverified: "Not verified: not paid" };
const hours = (value) => (typeof value === "number" ? formatDuration(Math.round(value * 3600)) : "—");
const shortDate = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" });

/** Required, worked, payable and short time, the hourly rate and the amount. A missing figure says so. */
export function PayFigures({ pay, currency = "LKR", amountLabel = "Payable amount" }) {
  const money = (value) => (value === null || value === undefined ? "Not set" : formatMoney(Number(value), currency));
  const figures = [
    ["required", "Required hours", formatDuration(pay.requiredSeconds)],
    ["worked", "Actual worked hours", formatDuration(pay.workedSeconds)],
    ["payable", "Payable hours", formatDuration(pay.payableSeconds)],
    ["shortfall", "Shortfall hours", formatDuration(pay.shortfallSeconds)],
    ["rate", "Hourly rate", money(pay.hourlyRate)],
    ["amount", amountLabel, money(pay.total)],
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {figures.map(([key, label, value]) => (
        <div key={key} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
          <dt className="text-xs font-semibold text-slate-500">{label}</dt>
          <dd className="text-base font-bold tabular-nums text-slate-800" data-testid={`figure-${key}`}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function AttendanceDays({ sheet }) {
  const { counts } = sheet;
  return (
    <section data-testid="payroll-attendance" aria-label="Attendance for this month">
      <p className="text-xs text-slate-500">
        Each day pays its productive hours, up to {REQUIRED_PRODUCTIVE_HOURS}; breaks are not paid. {counts.recordedDays} recorded day(s): {counts.fullDays} full, {counts.shortDays} short.
        {counts.paidLeaveDays > 0 && <> {counts.paidLeaveDays} paid leave day(s).</>}
        {counts.leaveDays > 0 && <strong className="text-amber-700"> {counts.leaveDays} unpaid Leave Day(s), {counts.missingDays} of them without an attendance record.</strong>}
      </p>
      {/* No scroll box of its own: the dialog is the one thing that scrolls. Narrow screens hide columns instead. */}
      {sheet.days.length > 0 && (
        <div className="mt-2 rounded-xl border border-slate-200">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-2 py-2 text-left font-semibold sm:px-3">Date</th>
                <th className="hidden px-2 py-2 text-left font-semibold sm:table-cell sm:px-3">Clock in – out</th>
                <th className="hidden px-2 py-2 text-right font-semibold md:table-cell">Total</th>
                <th className="hidden px-2 py-2 text-right font-semibold md:table-cell">Break</th>
                <th className="px-2 py-2 text-right font-semibold sm:px-3">Productive</th>
                <th className="px-2 py-2 text-right font-semibold sm:px-3">Paid</th>
                <th className="hidden px-2 py-2 text-right font-semibold md:table-cell">Short</th>
                <th className="px-2 py-2 text-left font-semibold sm:px-3">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sheet.days.map((day) => (
                <tr key={day.date} data-testid={`day-${day.date}`} className={["short", "unverified", "conflict"].includes(day.kind) ? "bg-amber-50/70" : undefined}>
                  <td className="px-2 py-1.5 font-semibold text-slate-700 sm:px-3">{shortDate(day.date)}</td>
                  <td className="hidden px-2 py-1.5 text-slate-600 sm:table-cell sm:px-3">{day.clockIn || day.clockOut ? `${day.clockIn || "—"} – ${day.clockOut || "—"}` : day.status || "—"}</td>
                  <td className="hidden px-2 py-1.5 text-right tabular-nums text-slate-600 md:table-cell">{hours(day.totalHours)}</td>
                  <td className="hidden px-2 py-1.5 text-right tabular-nums text-slate-600 md:table-cell">{hours(day.breakHours)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-slate-700 sm:px-3">{formatDuration(day.workedSeconds)}</td>
                  <td className="px-2 py-1.5 text-right font-semibold tabular-nums text-slate-800 sm:px-3">{formatDuration(day.payableSeconds)}</td>
                  <td className="hidden px-2 py-1.5 text-right tabular-nums text-amber-700 md:table-cell">{day.kind === "sunday" ? "—" : formatDuration(Math.max(0, REQUIRED_PRODUCTIVE_HOURS * 3600 - day.payableSeconds))}</td>
                  <td className="px-2 py-1.5 text-slate-700 sm:px-3" title={day.note || undefined}>{KIND_LABELS[day.kind]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
