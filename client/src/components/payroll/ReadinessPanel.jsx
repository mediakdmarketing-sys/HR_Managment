import { useState } from "react";
import { Link } from "react-router-dom";
import { getPayrollReadiness } from "../../api/payrollApi";
import { formatMoney, monthLabel } from "../../utils/salaryTerms";
import { formatDuration } from "../../utils/duration";

const STATE = {
  // Not "Ready": nothing here approves a payment, and HR corrections are made in the calculation.
  ready: ["No blockers found (preview)", "bg-emerald-50 text-emerald-800 ring-emerald-200"],
  needs_action: ["Needs HR action", "bg-red-50 text-red-800 ring-red-200"],
  paid: ["Already paid", "bg-slate-100 text-slate-700 ring-slate-200"],
  not_employed: ["Not employed this month", "bg-slate-100 text-slate-700 ring-slate-200"],
};
const Line = ({ item, tone }) => (
  <li className={tone}>
    <span className="font-semibold">{item.code}</span>: {item.message}{item.action ? <span className="font-medium"> {item.action}</span> : null}
    {item.days && (
      <ul className="mt-1 space-y-0.5 pl-3">
        {item.days.map((day) => <li key={day.date}>{day.date}: {day.status} · Clock In {day.clockIn || "not recorded"} · Clock Out {day.clockOut || "not recorded"} · Conflict unresolved · HR review: not reviewed</li>)}
        <li><Link to="/attendance" className="font-semibold underline">Review in Attendance</Link></li>
      </ul>
    )}
  </li>
);

// The read-only payroll readiness check of one month. It has no button that changes anything.
export default function ReadinessPanel({ period }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true); setError("");
    try {
      setResult((await getPayrollReadiness(period)).data.data);
    } catch (failure) {
      setResult(null);
      setError(failure.response?.data?.message || "Payroll readiness could not be checked.");
    } finally {
      setBusy(false);
    }
  };
  // An answer for another month is not shown under this one.
  const shown = result?.period === period ? result : null;
  const counts = Object.entries(shown?.counts || {});

  return (
    <section data-testid="readiness-panel" className="space-y-3 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Payroll readiness for {monthLabel(period)}</h2>
          <p className="text-xs text-slate-500">A read-only check. It saves, finalizes and pays nothing.</p>
        </div>
        <button type="button" onClick={check} disabled={busy} className="rounded-xl bg-slate-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Checking…" : "Check readiness"}</button>
      </div>
      {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
      {shown && (
        <>
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-slate-600" data-testid="readiness-notices">{shown.notices.map((notice) => <li key={notice}>{notice}</li>)}</ul>
          {counts.length > 0 && <p className="text-sm font-medium text-slate-700" data-testid="readiness-counts">{counts.map(([state, count]) => `${STATE[state]?.[0] || state}: ${count}`).join(" · ")}</p>}
          {shown.employees.some((employee) => employee.missingDetails?.length) && (
            <details className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200" data-testid="missing-details">
              <summary className="cursor-pointer font-semibold">Details still to fill in ({shown.employees.filter((employee) => employee.missingDetails?.length).length} employees)</summary>
              <ul className="mt-2 space-y-1 text-xs">
                {shown.employees.filter((employee) => employee.missingDetails?.length).map((employee) => (
                  <li key={employee.id}><Link to={`/employees/${employee.id}`} className="font-semibold underline">{employee.name || employee.id}</Link>: {employee.missingDetails.join(", ")}</li>
                ))}
              </ul>
            </details>
          )}
          <ul className="space-y-2">
            {shown.employees.map((employee) => (
              <li key={employee.id} data-testid={`readiness-${employee.id}`} className={`rounded-xl px-4 py-3 text-sm ring-1 ${STATE[employee.state]?.[1] || STATE.paid[1]}`}>
                <p className="font-semibold">{employee.name || employee.id} <span className="font-normal">· {employee.department} · {STATE[employee.state]?.[0] || employee.state}</span></p>
                {employee.preview && (
                  <p className="mt-1">
                    Estimate before HR corrections, not a saved or paid amount: {formatMoney(Number(employee.preview.netPay), employee.preview.currency)} of {formatMoney(Number(employee.preview.salary), employee.preview.currency)}
                    {" "}(absent {employee.preview.absentDays}{employee.preview.unverifiedSeconds > 0 ? `, ${formatDuration(employee.preview.unverifiedSeconds)} with no verified attendance (not paid)` : ""}, short time {formatDuration(employee.preview.shortSeconds)}{employee.preview.secondsRounded ? ", rounded to the whole second" : ""}, deductions {employee.preview.deductions.total})
                    {employee.preview.earnedToDate != null && <span className="block font-medium" data-testid="earned-to-date">Earned so far (working days up to today): {formatMoney(Number(employee.preview.earnedToDate), employee.preview.currency)}</span>}
                  </p>
                )}
                <ul className="mt-1 space-y-0.5 text-xs">
                  {employee.blockers.map((item) => <Line key={item.code} item={item} />)}
                  {employee.warnings.map((item) => <Line key={item.code} item={item} tone="text-amber-800" />)}
                  {employee.notes.map((item) => <Line key={item.code} item={item} tone="text-slate-600" />)}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
