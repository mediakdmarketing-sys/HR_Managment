// The employment end date of an archived employee: what it is, where it came from, and HR's correction.
import { useCallback, useEffect, useState } from "react";
import { CalendarCheck, Pencil } from "lucide-react";
import { getEmploymentEnd, saveEmploymentEnd } from "../api/userApi";
import { dayLabel } from "../utils/dayLabel";
import { toast } from "../utils/toast";
import { errorMessage } from "../utils/friendlyMessage";
import { todayIso } from "./attendance/shared";
import Button from "./ui/Button";
import Modal from "./ui/Modal";
import LoadError from "./ui/LoadError";
import { Loading } from "./ui/Loader";

const SOURCES = {
  latest_attendance: "Taken from the latest attendance record.",
  archive_date: "No attendance records, so the day the employee was archived.",
  manual: "Entered by HR.",
};
const field = "mt-1 w-full rounded-xl border border-slate-200 p-3 text-sm font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

export default function EmploymentEndPanel({ employeeId, onSaved }) {
  const [view, setView] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState(null); // { date, reason }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(() => getEmploymentEnd(employeeId)
    .then((response) => { setView(response.data.data); setLoadError(""); })
    .catch((problem) => setLoadError(errorMessage(problem, "The employment end date could not be loaded."))), [employeeId]);
  useEffect(() => { load(); }, [load]);

  const open = () => {
    setError("");
    setEditing({ date: view.date || view.suggestion?.date || "", reason: "" });
  };
  const save = async (event) => {
    event.preventDefault();
    if (!editing.date) return setError("Choose the employment end date.");
    if (editing.reason.trim().length < 5) return setError("Give a short reason (at least 5 characters).");
    setBusy(true);
    setError("");
    try {
      const response = await saveEmploymentEnd(employeeId, { date: editing.date, reason: editing.reason.trim() });
      setView(response.data.data);
      setEditing(null);
      toast.success("Employment end date saved.");
      onSaved?.();
    } catch (problem) {
      setError(errorMessage(problem, "The date could not be saved. Nothing was changed."));
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  return (
    <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6" data-testid="employment-end">
      {loadError ? <LoadError message={loadError} onRetry={() => { setLoadError(""); load(); }} />
        : !view ? <Loading label="Loading employment end date..." />
          : (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 gap-3">
                <CalendarCheck className="mt-1 shrink-0 text-amber-700" size={22} aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-bold text-slate-800">Archived employee: employment end date</h2>
                  <p className="mt-1 text-lg font-bold text-slate-900" data-testid="employment-end-date">{view.date ? dayLabel(view.date) : "Not set yet"}</p>
                  <p className="text-sm text-slate-600">
                    {view.date ? SOURCES[view.source] : view.suggestion ? `Suggested: ${dayLabel(view.suggestion.date)}. Nothing is used until you save it.` : ""}
                    {view.archivedOn ? ` Archived on ${dayLabel(view.archivedOn)}.` : ""}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">Attendance cannot be added after this date, and missing days after it are not counted as Leave Days.</p>
                </div>
              </div>
              <Button variant="secondary" icon={Pencil} onClick={open}>{view.date ? "Change date" : "Set date"}</Button>
            </div>
          )}
      {editing && (
        <Modal
          title="Employment end date"
          description="Attendance and payroll records are not changed. The change is recorded with your name."
          busy={busy}
          onClose={() => setEditing(null)}
          footer={(
            <>
              <Button variant="secondary" data-dismiss onClick={() => setEditing(null)} disabled={busy}>Cancel</Button>
              <Button type="submit" form="employment-end-form" loading={busy}>Save date</Button>
            </>
          )}
        >
          <form id="employment-end-form" onSubmit={save} className="space-y-4" noValidate>
            <label className="block text-sm font-semibold text-slate-700">
              End date
              <input type="date" value={editing.date} max={todayIso()} onChange={(event) => setEditing({ ...editing, date: event.target.value })} className={field} />
            </label>
            <label className="block text-sm font-semibold text-slate-700">
              Reason for the change
              <input type="text" value={editing.reason} maxLength={500} placeholder="For example: resignation letter" onChange={(event) => setEditing({ ...editing, reason: event.target.value })} className={field} />
            </label>
            {view.latestAttendanceDate && <p className="text-sm text-slate-500">Latest attendance record: {dayLabel(view.latestAttendanceDate)}.</p>}
            {error && <p role="alert" className="text-sm font-semibold text-red-700">{error}</p>}
          </form>
        </Modal>
      )}
    </section>
  );
}
