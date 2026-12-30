// The month's day counts from attendance (automatic), and what HR decides about them (editable). Classifications and
// counts record HR's check; the amount always comes from the verified hours.
import StatusBadge from "../ui/StatusBadge";
import { formatDuration } from "../../utils/duration";
import { REVIEW_STATUS } from "../../utils/attendanceReview";

const TILES = [
  ["full", "Full days"], ["short", "Short days"], ["absent", "Absent days"], ["unpaidLeave", "Unpaid leave days"],
  ["paidLeave", "Paid holidays"], ["missing", "Missing attendance"], ["noClockOut", "No clock-out"], ["unverified", "Unverified days"], ["conflict", "Conflicts"],
];
const ATTENTION = new Set(["short", "missing", "noClockOut", "unverified", "conflict"]);
const shortDate = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" });
const listOf = (days, type) => days.filter((day) => day.type === type).map((day) => shortDate(day.date)).join(", ");
const field = "mt-1 w-full rounded-lg border border-teal-300 bg-white px-3 py-2 text-right text-sm text-slate-800 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

export function ReviewStatus({ status }) {
  return <span data-testid="review-status"><StatusBadge tone={REVIEW_STATUS[status].tone}>{REVIEW_STATUS[status].label}</StatusBadge></span>;
}

export default function AttendanceReview({ review }) {
  const { counts, days, shortDays, classes } = review;
  return (
    <section className="space-y-3" aria-label="Attendance review" data-testid="attendance-review">
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">From attendance · automatic</h3>
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3 lg:grid-cols-5">
          {TILES.map(([key, label]) => (
            <div key={key}>
              <dt className="text-xs text-slate-500">{label}</dt>
              <dd className={`text-lg font-bold tabular-nums ${counts[key] && ATTENTION.has(key) ? "text-amber-700" : "text-slate-800"}`} data-testid={`count-${key}`}>{counts[key]}</dd>
            </div>
          ))}
        </dl>
        {[["missing", "Missing attendance"], ["noClockOut", "No clock-out"], ["unverified", "Unverified"], ["absent", "Absent"], ["unpaidLeave", "Unpaid leave"], ["conflict", "Conflict"]]
          .filter(([type]) => counts[type])
          .map(([type, label]) => <p key={type} className="mt-1 text-xs text-slate-600" data-testid={`dates-${type}`}><strong>{label}:</strong> {listOf(days, type)}. Not paid.</p>)}
      </div>

      <div className="space-y-3 rounded-xl border-2 border-teal-200 p-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-teal-700">HR review · editable</h3>
        {shortDays.length > 0 ? (
          <ul className="space-y-2">
            {shortDays.map((day) => (
              <li key={day.date} className="grid items-center gap-2 text-sm sm:grid-cols-[minmax(0,1fr)_12rem]">
                <span className="text-slate-700"><strong>{shortDate(day.date)}</strong> · {day.clockIn || "—"} – {day.clockOut || "—"} · {formatDuration(day.shortSeconds)} short</span>
                <select aria-label={`Classification for ${day.date}`} value={classes[day.date] || ""} onChange={(event) => review.classify(day.date, event.target.value)} className="w-full rounded-lg border border-teal-300 bg-white px-2 py-1.5 text-sm text-slate-800">
                  <option value="">Needs review</option>
                  <option value="half_day">Half day</option>
                  <option value="short_day">Short day</option>
                </select>
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-slate-500">No short days to classify.</p>}
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-slate-600">Verified full days
            <input type="number" min="0" max="31" step="1" value={review.fullValue} onChange={(event) => review.setFull(event.target.value)} className={field} />
          </label>
          <label className="text-xs font-semibold text-slate-600">Verified half days
            <input type="number" min="0" max="31" step="1" value={review.halfValue} onChange={(event) => review.setHalf(event.target.value)} className={field} />
          </label>
        </div>
        {review.countsChanged && (
          <p className="flex flex-wrap items-center gap-2 text-xs font-semibold text-amber-800">
            These counts differ from attendance, so a reason is needed.
            <button type="button" onClick={review.useAutomatic} className="rounded-lg border border-teal-300 bg-white px-2 py-1 text-teal-800 hover:bg-teal-100">Use attendance counts</button>
          </p>
        )}
        <p className="text-xs text-slate-500">Classifications and counts record your check. They do not change the amount: pay is for the verified hours.</p>
        <label className="flex items-start gap-3 text-sm font-semibold text-slate-800">
          <input type="checkbox" checked={review.confirmed} disabled={review.pending > 0} onChange={(event) => review.setConfirmed(event.target.checked)} className="mt-1 h-4 w-4 accent-teal-700" />
          <span>I have checked the attendance and these figures
            {review.pending > 0 && <span className="block text-xs font-normal text-amber-700">Classify {review.pending} short day(s) first.</span>}
          </span>
        </label>
      </div>
    </section>
  );
}
