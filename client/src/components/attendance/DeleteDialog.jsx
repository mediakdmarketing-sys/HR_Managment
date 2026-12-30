// Deleting attendance: the records HR selected, one employee's date, or one employee's month. The list
// shown is read from the database, and the server deletes exactly that list or nothing.
import { useEffect, useState } from "react";
import { DeleteLabel } from "../ui/Art";
import { deletePause } from "../ui/deleteAnimation";
import Modal from "../ui/Modal";
import { deleteAttendanceRecords, previewAttendanceDelete } from "../../api/attendanceApi";
import { toast } from "../../utils/toast";
import { personLabel, selectablePeople, ShowArchived, fieldClassName, monthName, PayrollWarning } from "./shared";
import { Loading } from "../ui/Loader";

const TITLES = { records: "Delete Selected Records", date: "Delete Selected Date", month: "Delete Entire Month" };
const plural = (count) => `${count} attendance record${count === 1 ? "" : "s"}`;
const messageOf = (error, fallback) => error.response?.data?.message || fallback;

/** `initial`: { type: "records", ids } or { type: "date" | "month", employeeId, date, month }. */
export default function DeleteDialog({ initial, people = [], records = [], onClose, onDeleted }) {
  const [showArchived, setShowArchived] = useState(false);
  const { type } = initial;
  const [employeeId, setEmployeeId] = useState(initial.employeeId || "");
  const [date, setDate] = useState(initial.date || "");
  const [month, setMonth] = useState(initial.month || "");
  const [loaded, setLoaded] = useState(null); // { key, preview } or { key, error }
  const [reason, setReason] = useState("");
  const [sure, setSure] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  const complete = type === "records" || Boolean(employeeId && (type === "date" ? date : month));
  const scope = type === "records" ? { type } : type === "date" ? { type, employeeId, date } : { type, employeeId, month };
  const request = JSON.stringify([scope, initial.ids || [], attempt]);

  useEffect(() => {
    if (!complete) return undefined;
    let active = true;
    const [wanted, ids] = JSON.parse(request);
    previewAttendanceDelete({ scope: wanted, ids })
      .then((response) => { if (active) setLoaded({ key: request, preview: response.data.data }); })
      .catch((problem) => { if (active) setLoaded({ key: request, error: messageOf(problem, "What would be deleted could not be checked.") }); });
    return () => { active = false; };
  }, [complete, request]);

  // An answer for an earlier choice is never shown as the answer for this one.
  const current = complete && loaded?.key === request ? loaded : null;
  const preview = current?.preview;
  const count = preview?.count || 0;
  const who = people.find((person) => person.id === employeeId)?.name || employeeId;
  const names = new Set((preview?.records || []).map((record) => record.employeeId));
  const ready = count > 0 && reason.trim().length >= 10 && sure === request && !busy;

  const remove = async () => {
    setBusy(true);
    setError("");
    try {
      const [response] = await Promise.all([deleteAttendanceRecords({ scope, records: preview.records.map(({ id, version }) => ({ id, version })), reason: reason.trim() }), deletePause()]);
      toast.success(`${plural(response.data.data.deleted)} deleted. The corrected attendance can now be imported or added again.`);
      await onDeleted();
      onClose();
    } catch (problem) {
      setError(messageOf(problem, "The records could not be deleted. None were deleted."));
      // The list may be out of date: read it again and ask HR to confirm again.
      if (problem.response?.status === 409 || problem.response?.status === 404) {
        setSure("");
        setAttempt((value) => value + 1);
        await onDeleted();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={TITLES[type]}
      description="Only attendance is deleted. Payroll records are not changed."
      size="lg"
      busy={busy}
      onClose={onClose}
      footer={(
        <>
          <button type="button" data-dismiss onClick={onClose} disabled={busy} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600">Cancel</button>
          <button type="button" onClick={remove} disabled={!ready} className={`btn-delete rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50`}>
            <DeleteLabel text={count ? `Delete ${plural(count)}` : "Delete"} playing={busy} busyText="Deleting…" />
          </button>
        </>
      )}
    >
      <div className="space-y-4" data-testid="delete-attendance">
        {type !== "records" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><ShowArchived checked={showArchived} onChange={setShowArchived} disabled={busy} /></div>
            <label className="block text-sm font-semibold text-slate-700">
              Employee
              <select value={employeeId} disabled={busy} onChange={(event) => setEmployeeId(event.target.value)} className={fieldClassName}>
                <option value="">Choose an employee</option>
                {selectablePeople(people, records, { showArchived, keep: employeeId }).map((person) => <option key={person.id} value={person.id}>{personLabel(person)}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold text-slate-700">
              {type === "date" ? "Date" : "Month and year"}
              {type === "date"
                ? <input type="date" value={date} disabled={busy} onChange={(event) => setDate(event.target.value)} className={fieldClassName} />
                : <input type="month" value={month} disabled={busy} onChange={(event) => setMonth(event.target.value)} className={fieldClassName} />}
            </label>
          </div>
        )}
        {error && <p role="alert" className="alert alert-error text-sm">{error}</p>}
        {!complete && <p className="text-sm text-slate-500">Choose the employee and the {type === "date" ? "date" : "month"} to see what would be deleted.</p>}
        {complete && !current && <Loading label="Checking saved records…" />}
        {current?.error && <p role="alert" className="alert alert-error text-sm">{current.error}</p>}
        {preview && count === 0 && <p className="rounded-lg bg-slate-50 px-3 py-3 text-sm text-slate-700" data-testid="delete-none">There are no saved attendance records to delete.</p>}
        {count > 0 && (
          <>
            <p className="text-sm font-semibold text-slate-800" data-testid="delete-scope">
              {type === "month" && `${who} · ${employeeId} · ${monthName(month)}: ${plural(count)} will be deleted.`}
              {type === "date" && `${who} · ${employeeId} · ${date}: ${plural(count)} will be deleted.`}
              {type === "records" && `${plural(count)} of ${names.size} employee${names.size === 1 ? "" : "s"} will be deleted.`}
            </p>
            <div className="max-h-56 overflow-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 text-slate-600">
                  <tr><th className="px-3 py-2">Employee</th><th className="px-3 py-2">Date</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Clock In / Out</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100" data-testid="delete-list">
                  {preview.records.map((record) => (
                    <tr key={record.id}>
                      <td className="px-3 py-1.5">{record.employeeName} · {record.employeeId}</td>
                      <td className="whitespace-nowrap px-3 py-1.5">{record.date}</td>
                      <td className="px-3 py-1.5">{record.attendanceStatus}{record.conflict && <span className="block font-semibold text-red-700">Unresolved conflict</span>}</td>
                      <td className="px-3 py-1.5 font-mono">{record.clockIn || "—"} / {record.clockOut || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PayrollWarning payroll={preview.payroll} />
            <label className="block text-xs font-semibold text-slate-600">
              Reason for deleting (at least 10 characters)
              <textarea value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={2} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100" />
            </label>
            <label className="flex items-start gap-2 text-sm text-slate-800">
              <input type="checkbox" className="mt-1" checked={sure === request} disabled={busy} onChange={(event) => setSure(event.target.checked ? request : "")} />
              <span>I have checked this list. Delete {count === 1 ? "this record" : `these ${count} records`}. The change history is kept.</span>
            </label>
          </>
        )}
      </div>
    </Modal>
  );
}
