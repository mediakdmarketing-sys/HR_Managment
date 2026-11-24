// Who changed this month's payroll, when, and what changed. Read when HR opens it.
import { useState } from "react";
import { getPayrollHistory } from "../../api/payrollApi";
import { errorMessage } from "../../utils/friendlyMessage";
import { formatDateTime } from "../../utils/userTime.js";

const LABELS = {
  payableHours: "Payable hours", hourlyRate: "Hourly rate",
  fullDays: "Full days", halfDays: "Half days", laggingHours: "Lagging hours", fullDayRate: "Full day rate", halfDayRate: "Half day rate",
  laggingHourRate: "Lagging hour rate", increment: "Increment", bonus: "Bonus", total: "Total", dayClassifications: "Day decisions",
  basicSalary: "Basic salary", allowance: "Allowance", incentive: "Incentive", noPayLeaveDays: "No-pay leave days",
  missingLeadsHours: "Missing leads hours", workingDayDivisor: "Working-day divisor", hoursPerDay: "Hours per day",
  currency: "Currency", incentiveNetTreatment: "Incentive treatment",
};
const show = (value) => {
  if (value === null || value === undefined) return "—";
  if (typeof value !== "object") return String(value);
  const entries = Object.entries(value);
  return entries.length ? entries.map(([key, item]) => `${key}: ${item}`).join(", ") : "none";
};

export default function PayrollHistory({ employeeId, period }) {
  const [state, setState] = useState({ entries: null, error: "" });
  const load = (event) => {
    if (!event.currentTarget.open || state.entries) return;
    getPayrollHistory(employeeId, period)
      .then((response) => setState({ entries: response.data.data, error: "" }))
      .catch((error) => setState({ entries: null, error: errorMessage(error, "The history could not be loaded.") }));
  };
  return (
    <details className="mt-4 rounded-xl border border-slate-200 p-3 text-sm" onToggle={load} data-testid="payroll-history">
      <summary className="cursor-pointer font-semibold text-slate-700">Change history</summary>
      {state.error && <p role="alert" className="mt-2 text-red-600">{state.error}</p>}
      {state.entries?.length === 0 && <p className="mt-2 text-slate-500">No changes recorded.</p>}
      <ol className="mt-2 space-y-3">
        {(state.entries || []).map((entry) => (
          <li key={`${entry.at}-${entry.action}`} className="border-l-2 border-teal-200 pl-3">
            <p className="font-semibold text-slate-700">{entry.by || "Unknown"} · {formatDateTime(entry.at)}</p>
            {entry.manualHoursWithoutAttendance !== null && entry.manualHoursWithoutAttendance !== undefined && (
              <p className="font-semibold text-amber-800">{entry.manualHoursWithoutAttendance} payable hours entered with no attendance records</p>
            )}
            {entry.verification && <p className="text-xs text-slate-600">Attendance checked: {entry.verification.fullDays} full day(s), {entry.verification.halfDays} half day(s).</p>}
            {entry.reason && <p className="text-slate-600">Reason: {entry.reason}</p>}
            <ul className="text-xs text-slate-500">
              {entry.changes.map((change) => (
                <li key={change.field}>{LABELS[change.field] || change.field}: {show(change.from)} → {show(change.to)}</li>
              ))}
              {!entry.changes.length && <li>Saved again with no figure changed.</li>}
            </ul>
          </li>
        ))}
      </ol>
    </details>
  );
}
