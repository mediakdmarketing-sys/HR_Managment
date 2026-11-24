// The controls for typing attendance, used by manual entry and by the edit dialog: a calendar for
// the date (the Day follows from it) and hour / minute / AM-PM selectors for a time.
import { ATTENDANCE_STATUSES, canonicalStatus, joinClock, parseHrDate, splitClock } from "../../utils/hrDailyAttendance";

const control = "rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm text-slate-700 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";
const MINUTES = Array.from({ length: 60 }, (_, minute) => String(minute).padStart(2, "0"));
const HOURS = Array.from({ length: 12 }, (_, index) => String(index + 1));

export function DateField({ value, label, onChange, min, max, disabled }) {
  const iso = parseHrDate(value) || "";
  return (
    <div className="min-w-40">
      <input
        type="date"
        value={iso}
        min={min}
        max={max}
        disabled={disabled}
        aria-label={label}
        // A click anywhere in the field opens the calendar, where the browser allows it.
        onClick={(event) => { try { event.currentTarget.showPicker?.(); } catch { /* already open */ } }}
        onChange={(event) => onChange(event.target.value)}
        className={`${control} w-full`}
      />
      {iso && <p className="mt-0.5 text-[11px] text-slate-500">{new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</p>}
    </div>
  );
}

export function TimeField({ value, label, onChange, disabled }) {
  const parts = splitClock(value);
  const select = (part, name, options) => (
    <select value={parts[part]} disabled={disabled} aria-label={`${label} ${name}`} onChange={(event) => onChange(joinClock({ ...parts, [part]: event.target.value }))} className={control}>
      <option value="">--</option>
      {options.map((option) => <option key={option} value={option}>{option}</option>)}
    </select>
  );
  return (
    <div className="flex items-center gap-1 whitespace-nowrap">
      {select("hour", "hour", HOURS)}
      <span aria-hidden="true">:</span>
      {select("minute", "minute", MINUTES)}
      {select("period", "AM/PM", ["AM", "PM"])}
      {value && <button type="button" disabled={disabled} aria-label={`Clear ${label}`} onClick={() => onChange("")} className="rounded px-1 text-slate-500 hover:text-red-700">×</button>}
    </div>
  );
}

export function StatusField({ value, label, onChange, disabled }) {
  return (
    <select value={canonicalStatus(value) || ""} disabled={disabled} aria-label={label} onChange={(event) => onChange(event.target.value)} className={`${control} w-full`}>
      <option value="">Choose</option>
      {ATTENDANCE_STATUSES.map((status) => <option key={status}>{status}</option>)}
    </select>
  );
}
