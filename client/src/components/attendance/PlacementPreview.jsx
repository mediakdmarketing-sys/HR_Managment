// Before importing: the file's date and times beside the New York ones, and what moved.
import { timeZoneLabel } from "../../utils/officialTime";
import { weekdayName } from "../../utils/hrDailyAttendance";

const SHOWN = 200;
const times = ({ clockIn, clockOut }) => (clockIn || clockOut ? `${clockIn || "—"} to ${clockOut || "—"}` : "no times");
const when = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value.date) ? `${weekdayName(value.date).slice(0, 3)} ${value.date}` : value.date);

const notes = ({ moved, monthChanged, sundayChanged, sunday, official }) => [
  !official && "Not converted: needs review",
  moved && "Date moves",
  monthChanged && "Moves to another payroll month",
  sundayChanged && (sunday ? "Becomes a Sunday (not paid)" : "No longer a Sunday"),
  !sundayChanged && sunday && "Sunday (not paid)",
].filter(Boolean);

function PlacementPreview({ rows = [] }) {
  const placed = rows.filter((row) => row.status === "ready" && row.placement);
  if (!placed.length) return null;
  const { zone } = placed[0].placement;
  const count = (key) => placed.filter((row) => row.placement[key]).length;
  return (
    <div className="mt-3" data-testid="placement-preview">
      <p className="text-sm font-semibold text-slate-800">File times: {zone ? timeZoneLabel(zone) : "time zone not known"}</p>
      <p className="text-xs text-slate-600">{count("moved")} date(s) move, {count("monthChanged")} change payroll month, {count("sundayChanged")} change to or from Sunday.</p>
      <div className="mt-2 max-h-56 overflow-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[34rem] text-left text-xs">
          <thead className="sticky top-0 bg-slate-50 text-slate-600">
            <tr><th className="px-3 py-2">Row</th><th className="px-3 py-2">In the file</th><th className="px-3 py-2">New York (saved)</th><th className="px-3 py-2">Note</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {placed.slice(0, SHOWN).map(({ rowNumber, placement }) => (
              <tr key={rowNumber} className={placement.moved ? "bg-amber-50" : ""}>
                <td className="px-3 py-1.5 text-slate-500">{rowNumber}</td>
                <td className="px-3 py-1.5">{when(placement.written)}<span className="block font-mono text-slate-500">{times(placement.written)}</span></td>
                <td className="px-3 py-1.5">{placement.official ? <>{when(placement.official)}<span className="block font-mono text-slate-500">{times(placement.official)}</span></> : "As written"}</td>
                <td className="px-3 py-1.5 font-semibold text-amber-800">{notes(placement).join(" · ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {placed.length > SHOWN && <p className="mt-1 text-xs text-slate-500">Showing the first {SHOWN} of {placed.length} rows.</p>}
    </div>
  );
}

export default PlacementPreview;
