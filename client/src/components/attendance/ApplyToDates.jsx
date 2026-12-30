// "Apply these changes to other dates", inside the edit dialog: choosing the dates, and the review of
// exactly what would be written before HR confirms it.
import { useState } from "react";
import { monthDates, isSunday } from "../../utils/attendanceMonth";
import { fieldClassName, PayrollWarning } from "./shared";

export const MAX_DATES = 31;
const LABELS = { clockIn: "Clock In", clockOut: "Clock Out", attendanceStatus: "Status", leave: "Leave", hoursSource: "Hours", breakSource: "Break", productiveSource: "Productivity" };
const ACTIONS = { update: "Update saved record", create: "New record", unchanged: "Already has these values", blocked: "Cannot apply" };
const resultText = ({ result, review = [], actualHours, note } = {}) => {
  const outcome = result === "full_day" ? `Full Day (${actualHours} h)` : result === "short" ? `Short (${actualHours} h)` : note || "Not calculated";
  return review.length ? `${outcome}. Needs HR review` : outcome;
};

export function DatePicker({ recordDate, records, employeeId, chosen, onChange, disabled }) {
  const [month, setMonth] = useState(recordDate.slice(0, 7));
  const saved = new Set(records.filter((record) => record.employeeId === employeeId).map((record) => record.date));
  const toggle = (date) => onChange(chosen.includes(date) ? chosen.filter((item) => item !== date) : [...chosen, date].sort());
  const days = monthDates(month);
  const offset = days.length ? new Date(`${days[0]}T00:00:00Z`).getUTCDay() : 0;

  return (
    <div className="space-y-3 rounded-xl bg-slate-50 p-3" data-testid="apply-dates">
      <p className="text-xs font-semibold text-slate-700" data-testid="apply-current">You are editing {recordDate}. It is always included.</p>
      <label className="block max-w-xs text-xs font-semibold text-slate-600">
        Month to choose from
        <input type="month" value={month} disabled={disabled} onChange={(event) => setMonth(event.target.value)} className={fieldClassName} />
      </label>
      <div className="grid max-w-md grid-cols-7 gap-1 text-center text-xs" role="group" aria-label="Target dates">
        {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((name) => <span key={name} className="font-semibold text-slate-500">{name}</span>)}
        {Array.from({ length: offset }, (_, index) => <span key={`gap-${index}`} />)}
        {days.map((date) => {
          const on = chosen.includes(date);
          return (
            <button
              key={date}
              type="button"
              disabled={disabled || date === recordDate || (!on && chosen.length >= MAX_DATES)}
              aria-pressed={on}
              aria-label={`${date}${saved.has(date) ? ", has a saved record" : ", no record"}`}
              onClick={() => toggle(date)}
              className={`rounded-lg py-1.5 font-semibold disabled:opacity-30 ${date === recordDate ? "!opacity-100 outline-2 outline-slate-800 " : ""}${on ? "bg-teal-700 text-white" : saved.has(date) ? "bg-white text-slate-800 ring-1 ring-teal-500" : `bg-white ${isSunday(date) ? "text-red-600" : "text-slate-500"} ring-1 ring-slate-200`}`}
            >
              {Number(date.slice(-2))}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-slate-500">Green border: already has a record. Dark outline: the day you are editing. Red number: Sunday.</p>
      <p className="text-xs text-slate-700" data-testid="apply-chosen">
        {chosen.length ? <><strong>{chosen.length} date(s) selected:</strong> {chosen.join(", ")}</> : "No other date selected yet."}
      </p>
      {chosen.length > 0 && <button type="button" className="action-btn" disabled={disabled} onClick={() => onChange([])}>Clear selected dates</button>}
    </div>
  );
}

export function ApplyReview({ plan, reason, onReason, overwrite, onOverwrite, disabled }) {
  const fields = Object.keys(plan.changes);
  const updates = plan.targets.filter((target) => target.action === "update").length;
  const creates = plan.targets.filter((target) => target.action === "create").length;
  const rows = [{ date: plan.date, action: "current", ...plan.current }, ...plan.targets];
  return (
    <section className="space-y-3" data-testid="apply-review">
      <h3 className="font-semibold text-slate-800">Check before saving — nothing has been saved yet</h3>
      <p className="text-sm text-slate-700">{plan.employeeName} · {plan.employeeId}. Changes: {fields.map((field) => `${LABELS[field]} = ${plan.changes[field] || "blank"}`).join("; ")}.</p>
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800" data-testid="apply-summary">
        Besides {plan.date}: {updates} saved record{updates === 1 ? "" : "s"} will change and {creates} new record{creates === 1 ? "" : "s"} will be created.
      </p>
      <ul className="max-h-64 space-y-2 overflow-y-auto">
        {rows.map((row) => (
          <li key={row.date} className={`rounded-lg border px-3 py-2 text-xs ${row.action === "blocked" ? "border-red-200 bg-red-50 text-red-800" : row.action === "create" ? "border-teal-300 bg-teal-50 text-slate-700" : "border-slate-200 text-slate-700"}`}>
            <p className="font-semibold">{row.date} · {row.action === "current" ? "The day you are editing" : ACTIONS[row.action]}</p>
            {row.problem && <p className="mt-0.5">{row.problem}</p>}
            {row.action === "create" && <p className="mt-0.5">{row.after.attendanceStatus}, {row.after.clockIn || "—"} to {row.after.clockOut || "—"}, break {row.after.breakSource || "—"}</p>}
            {row.before && row.after && fields.map((field) => (row.before[field] !== row.after[field]
              ? <p key={field} className="mt-0.5">{LABELS[field]}: {row.before[field] || "blank"} → {row.after[field] || "blank"}</p>
              : null))}
            {row.outcome && <p className="mt-0.5 text-slate-500">Result: {resultText(row.outcome)}</p>}
          </li>
        ))}
      </ul>
      {plan.targets.some((target) => target.action === "blocked") && <p role="alert" className="text-sm font-medium text-red-700">Go back and remove the dates that cannot take the change. Nothing is saved while one of them is selected.</p>}
      <PayrollWarning payroll={plan.payroll} />
      {updates > 0 && (
        <label className="flex items-start gap-2 text-sm text-slate-800">
          <input type="checkbox" className="mt-1" checked={overwrite} disabled={disabled} onChange={(event) => onOverwrite(event.target.checked)} />
          <span>Overwrite the {updates} saved record{updates === 1 ? "" : "s"} listed above.</span>
        </label>
      )}
      <label className="block text-xs font-semibold text-slate-600">
        Reason for this change (at least 10 characters)
        <textarea value={reason} disabled={disabled} onChange={(event) => onReason(event.target.value)} maxLength={500} rows={2} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100" />
      </label>
    </section>
  );
}
