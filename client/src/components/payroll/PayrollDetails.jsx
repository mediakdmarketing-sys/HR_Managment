// HR's View Details: the complete calculation of one employee's month, separate from the payslip.
import { useEffect, useState } from "react";
import { getPayrollCalculation } from "../../api/payrollApi";
import { formatMoney, formatPeriod, getEarnings } from "../../payslips/payslipData";
import { formatDuration } from "../../utils/duration";
import { errorMessage } from "../../utils/friendlyMessage";
import { getRole } from "../../utils/auth";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import { Loading } from "../ui/Loader";
import AttendanceDays, { PayFigures } from "./AttendanceDays";
import ConfirmedSalary from "./ConfirmedSalary";
import PayrollHistory from "./PayrollHistory";
import SavedAndLatest from "./SavedAndLatest";

const DAY_LABELS = { leave_day: "Leave Day (no record): not paid", full_day: "Full day", short: "Short day", absent: "Absent: not paid", paid_leave: "Paid leave or holiday", unpaid_leave: "Unpaid leave: not paid", absent_conflict: "Attendance conflict", conflict: "Leave conflict", none: "No verified hours: not paid" };

// A hand-entered month: the saved figures when there are any, otherwise what attendance gives now.
function EnteredMonth({ employee }) {
  const { record, attendanceSheet: sheet, suggested } = employee;
  const currency = record?.legacyCurrency || "LKR";
  const saved = record?.payBasis ? {
    requiredSeconds: record.requiredSeconds, payableSeconds: record.payableSeconds, shortfallSeconds: record.shortfallSeconds,
    workedSeconds: record.attendanceSnapshot?.counts?.workedSeconds, hourlyRate: record.hourlyRate, total: record.total,
  } : null;
  const pay = saved || (!record && employee.draftPay) || null;
  return (
    <div className="space-y-4">
      {record && record.paymentStatus !== "Paid" && employee.attendanceChanged && (
        <div className="rounded-xl bg-red-50 p-3 text-sm text-red-800" data-testid="details-outdated">
          <p className="font-semibold">{employee.review?.reason || "Attendance changed"} after this payroll was saved. Edit the payroll to recalculate it.</p>
          {employee.latestPay && <SavedAndLatest record={record} payableSeconds={employee.latestPay.payableSeconds} total={employee.latestPay.total} />}
        </div>
      )}
      {employee.attendanceChangedAfterPayment && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900" data-testid="details-paid-changed">Attendance was changed after this payment. The saved calculation below is what was paid; the dates below are the records as they are now.</p>
      )}
      {record && !record.payBasis && (
        <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900" data-testid="old-basis">
          <p className="font-semibold">Saved before the pay-for-hours-worked policy. Saved total: {formatMoney(record.total, currency)}.</p>
          <ul className="mt-1 text-xs">{getEarnings(record, currency).earnings.map((row) => <li key={row.label}>{row.label}: {row.count} = {formatMoney(row.amount, currency)}</li>)}</ul>
        </div>
      )}
      {pay ? (
        <>
          <p className="text-sm font-semibold text-slate-700">{saved ? "Saved calculation" : "Draft from attendance, not saved"}</p>
          <PayFigures pay={pay} currency={currency} />
          {pay.hourlyRate !== null && (
            <p className="text-sm text-slate-600" data-testid="formula">
              {formatDuration(pay.payableSeconds)} payable × {formatMoney(pay.hourlyRate, currency)} per hour (full-day rate {formatMoney(record?.fullDayRate ?? suggested.fullDayRate, currency)} ÷ 9 h)
              {record?.payBasis === "hours-v1" && record.increment > 0 && <> + increment {formatMoney(record.increment, currency)}</>}
              {record?.bonus > 0 && <> + bonus {formatMoney(record.bonus, currency)}</>} = <strong>{formatMoney(pay.total, currency)}</strong>
              {record?.payBasis !== "hours-v1" && (record?.increment ?? suggested.increment) > 0 && <span className="block text-xs text-slate-500">The full-day rate includes an increment of {formatMoney(record?.increment ?? suggested.increment, currency)}.</span>}
            </p>
          )}
          {pay.hourlyRate === null && <p className="text-sm font-semibold text-amber-700">Rate not set. HR needs to save this employee&apos;s Full Day Rate in Salary Terms.</p>}
          {saved && record.attendancePayableSeconds !== record.payableSeconds && (
            <p className="text-sm text-amber-700">HR entered these payable hours. Attendance showed {record.attendancePayableSeconds === null ? "no records" : formatDuration(record.attendancePayableSeconds)}.</p>
          )}
        </>
      ) : !record && <p className="text-sm text-slate-600">No attendance is recorded for this month and no payroll is saved.</p>}
      {sheet && <AttendanceDays sheet={sheet} />}
      {record && <PayrollHistory employeeId={employee.id} period={record.period} />}
    </div>
  );
}

// A calculated month: the saved calculation, or (HR only) the current one.
function CalculatedMonth({ employee, period }) {
  const stored = employee.record?.calculation || null;
  const [state, setState] = useState({ calculation: stored, net: employee.record?.netPay ?? null, error: "", loading: !stored });
  useEffect(() => {
    if (stored || getRole() !== "HR") return undefined;
    let active = true;
    getPayrollCalculation(employee.id, period)
      .then((response) => { if (active) setState({ calculation: response.data.data.calculation, net: response.data.data.netPay, error: "", loading: false }); })
      .catch((error) => { if (active) setState({ calculation: null, net: null, error: errorMessage(error, "The calculation could not be loaded."), loading: false }); });
    return () => { active = false; };
  }, [employee.id, period, stored]);

  const { calculation } = state;
  if (state.loading && getRole() === "HR") return <Loading label="Calculating…" />;
  if (!calculation) return <p className="text-sm text-slate-600">{state.error || "No calculation is available. HR needs to confirm the salary and calculate this month."}</p>;
  const money = (value) => formatMoney(Number(value), calculation.currency);
  const { deductions } = calculation;
  return (
    <div className="space-y-4">
      {stored && employee.attendanceChanged && <p className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800" data-testid="details-outdated">{employee.review?.reason || "Attendance, leave or salary changed"} after this payroll was saved. Review the calculation to see the latest figures.</p>}
      {employee.attendanceChangedAfterPayment && <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900" data-testid="details-paid-changed">Attendance was changed after this payment. The paid figures are unchanged.</p>}
      <p className="text-sm font-semibold text-slate-700">{stored ? "Saved calculation" : "Current calculation, not saved"} · monthly salary {money(calculation.salary)}, {calculation.workingDays} working days</p>
      <PayFigures
        pay={{ requiredSeconds: calculation.requiredSeconds, workedSeconds: calculation.workedSeconds, payableSeconds: calculation.payableSeconds, shortfallSeconds: calculation.requiredSeconds - calculation.payableSeconds, hourlyRate: calculation.hourlyRate, total: state.net }}
        currency={calculation.currency}
      />
      <ul className="text-sm text-slate-600">
        <li>Short days: {money(deductions.shortTime)} not paid</li>
        <li>Absence: {money(deductions.absence)} not paid</li>
        <li>Unpaid leave: {money(deductions.unpaidLeave)} not paid</li>
        <li>No verified attendance: {money(deductions.unverified || 0)} not paid</li>
        {(employee.record?.adjustments || []).map((item) => <li key={item.label}>{item.type === "bonus" ? "Bonus" : "HR correction"}, {item.label}: {item.type === "deduct" ? "−" : "+"} {money(item.amount)} ({item.reason})</li>)}
      </ul>
      <ul className="rounded-xl border border-slate-200 px-3 text-xs">
        {calculation.days.map((day) => (
          <li key={day.date} className="flex justify-between gap-3 border-b border-slate-100 py-1">
            <span>{day.date}</span>
            <span className="text-right text-slate-600">{typeof day.productiveHours === "number" ? `${day.clockIn} – ${day.clockOut}, total ${(day.productiveHours + (day.breakHours || 0)).toFixed(2)} h, break ${day.breakHours} h, productive ${day.productiveHours} h · ` : ""}{DAY_LABELS[day.effect] || day.effect}{day.shortSeconds ? `, ${formatDuration(day.shortSeconds)} short` : ""}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function PayrollDetails({ employee, period, systemMonth, onClose }) {
  return (
    <Modal size="lg" title="Payroll details" description={`${employee.name} · ${formatPeriod(period)}`} onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <div className="mb-3"><ConfirmedSalary salary={employee.confirmedSalary} employeeId={employee.id} /></div>
      {employee.record?.verification && <p className="mb-3 text-sm text-slate-700" data-testid="verification">HR Verified by {employee.record.verification.confirmedBy}: {employee.record.verification.fullDays} full day(s), {employee.record.verification.halfDays} half day(s).</p>}
      {systemMonth ? <CalculatedMonth employee={employee} period={period} /> : <EnteredMonth employee={employee} />}
    </Modal>
  );
}
