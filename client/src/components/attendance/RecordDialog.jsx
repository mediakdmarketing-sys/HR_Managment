// One saved attendance record: what is stored, its history, editing and deleting. The server
// checks the same rules again and refuses anyone who is not HR.
import { useEffect, useState } from "react";
import Modal from "../ui/Modal";
import EmployeeAvatar from "../EmployeeAvatar";
import { toast } from "../../utils/toast";
import { applyAttendanceToDates, getAttendanceRecord, previewAttendanceApply, updateAttendanceRecord } from "../../api/attendanceApi";
import DeleteDialog from "./DeleteDialog";
import { ApplyReview, DatePicker } from "./ApplyToDates";
import { HR_COLUMNS, shortDay, validateAttendanceRow } from "../../utils/hrDailyAttendance";
import { normalizeCsvHeader } from "../../utils/csvImport";
import { displayClockTimes, OFFICIAL_TIME_ZONE, SRI_LANKA_TIME_ZONE, timeZoneLabel } from "../../utils/officialTime";
import { DateField, StatusField, TimeField } from "./fields";
import ConflictReview from "./ConflictReview";
import DateQuestion from "./DateQuestion";
import { isOpenConflict } from "../../utils/attendanceConflict";
import { CalculatedResult, payrollMessage, ReviewStatus, showDuration, sourceValues } from "./shared";
import { formatDateTime } from "../../utils/userTime.js";
import WorkbuddyOriginal from "./WorkbuddyInfo";

// The stored field behind each of HR's nine columns.
const FIELD = { Date: "date", Day: "day", "Clock In": "clockIn", "Clock Out": "clockOut", Status: "attendanceStatus", Leave: "leave", Hours: "hoursSource", Break: "breakSource", Productivity: "productiveSource" };
const textInput = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

const savedValues = (record) => {
  const source = sourceValues(record);
  const values = { ...record, hoursSource: source.hours, breakSource: source.breakTime };
  return Object.fromEntries(HR_COLUMNS.map((column) => [FIELD[column], values[FIELD[column]] || ""]));
};
// Older records keep hours as "8h"; editing works with the number.
const editable = (record) => {
  const values = savedValues(record);
  if (record.recordType !== "dailyDetailed") {
    values.hoursSource = record.workingHours === undefined ? "" : String(record.workingHours);
    values.breakSource = record.totalBreakTime === undefined ? "" : String(record.totalBreakTime);
    values.day = shortDay(record.date);
  }
  return values;
};
const problemsOf = (values) =>
  validateAttendanceRow(Object.fromEntries(HR_COLUMNS.map((column) => [normalizeCsvHeader(column), values[FIELD[column]]])), { requireClocks: true });
const message = (error, fallback) => error.response?.data?.message || fallback;

function Values({ values, testId }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid={testId}>
      {HR_COLUMNS.map((column) => (
        <div key={column} className="rounded-lg bg-slate-50 px-3 py-2">
          <dt className="text-[11px] text-slate-500">{column}</dt>
          <dd className="text-sm font-semibold text-slate-800">{values?.[FIELD[column]] || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

const ACTIONS = { created: "Added", updated: "Edited", deleted: "Deleted", confirmed_absent: "Confirmed Absent", confirmed_worked: "Confirmed Worked", confirmed_date: "Confirmed the date" };

// Where this record's times stand: placed in New York time (the official zone), flagged because
// the zone was never confirmed, or saved before time zones were recorded.
function TimeZoneInfo({ record, zone }) {
  const shown = displayClockTimes(record, zone);
  if (shown.status === "placed") {
    const sheet = record.source;
    return (
      <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600" data-testid="time-zone-info">
        <p>Saved in {timeZoneLabel(OFFICIAL_TIME_ZONE)}, the official time zone. In {timeZoneLabel(zone)}: Clock In {shown.clockIn.text}{shown.clockIn.note ? ` (${shown.clockIn.note})` : ""}, Clock Out {shown.clockOut.text}{shown.clockOut.note ? ` (${shown.clockOut.note})` : ""}.</p>
        {sheet && sheet.timeZone !== OFFICIAL_TIME_ZONE && (
          <p className="mt-1">Original sheet ({timeZoneLabel(sheet.timeZone)}): {sheet.date} {[sheet.clockIn, sheet.clockOut].filter(Boolean).join(" to ")}.</p>
        )}
        {record.clockOutDate && record.clockOutDate !== record.date && <p className="mt-1">Clock Out is on {record.clockOutDate}; the working day is {record.date}.</p>}
      </div>
    );
  }
  if (shown.status === "unconfirmed") {
    return (
      <div role="note" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800" data-testid="time-zone-info">
        <p>Time zone not confirmed. The date and times are shown as saved and are not calculated.</p>
        {(record.timeZoneReview || []).map((reason) => <p key={reason} className="mt-1 font-normal">{reason}</p>)}
      </div>
    );
  }
  return <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600" data-testid="time-zone-info">The time zone was not recorded when this was saved, so its times are shown as saved and cannot be converted.</p>;
}

export function HistoryList({ entries }) {
  if (!entries.length) return <p className="text-sm text-slate-500">No history is recorded for this record.</p>;
  return (
    <ul className="space-y-2" data-testid="record-history">
      {entries.map((entry) => {
        const changes = ["updated", "confirmed_worked", "confirmed_date"].includes(entry.action)
          ? [
              ...HR_COLUMNS.filter((column) => (entry.before?.[FIELD[column]] || "") !== (entry.after?.[FIELD[column]] || ""))
                .map((column) => `${column}: ${entry.before?.[FIELD[column]] || "blank"} → ${entry.after?.[FIELD[column]] || "blank"}`),
              ...(entry.before?.timeZone && entry.after?.timeZone && entry.before.timeZone !== entry.after.timeZone
                ? [`Time zone: ${entry.before.timeZone} → ${entry.after.timeZone}`]
                : []),
            ]
          : [];
        return (
          <li key={entry.id} className="rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600">
            <p><strong className="text-slate-800">{ACTIONS[entry.action] || entry.action}</strong> {entry.date} by {entry.by?.name || entry.by?.id} on {new Date(entry.at).toLocaleString()}</p>
            {changes.length > 0 && <p className="mt-1">{changes.join("; ")}</p>}
            {entry.reason && <p className="mt-1">Reason: {entry.reason}</p>}
          </li>
        );
      })}
    </ul>
  );
}

function RecordDialog({ recordId, records = [], zone = OFFICIAL_TIME_ZONE, onClose, onChanged }) {
  const [loaded, setLoaded] = useState(null);
  const [values, setValues] = useState(null);
  // Only for a record with no confirmed time zone: the zone HR says its times are in.
  const [confirmZone, setConfirmZone] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Applying the edit to other dates is HR's choice each time: off until ticked.
  const [applying, setApplying] = useState(false);
  const [dates, setDates] = useState([]);
  const [plan, setPlan] = useState(null); // the reviewed preview, or null while choosing
  const [reason, setReason] = useState("");
  const [overwrite, setOverwrite] = useState(false);

  useEffect(() => {
    let active = true;
    getAttendanceRecord(recordId)
      .then((response) => {
        if (!active) return;
        setLoaded(response.data.data);
        setValues(editable(response.data.data.record));
      })
      .catch((problem) => { if (active) setError(message(problem, "The record could not be loaded.")); });
    return () => { active = false; };
  }, [recordId]);

  const record = loaded?.record;
  const set = (field) => (next) => setValues((current) => ({ ...current, [field]: next }));

  const run = async (action, fallback, success) => {
    setBusy(true);
    setError("");
    try {
      await action();
      toast.success(success);
      await onChanged();
      onClose();
    } catch (problem) {
      setError(message(problem, fallback));
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    const problems = problemsOf(values);
    if (problems.length) {
      setError(problems.join(" "));
      return;
    }
    run(async () => {
      const response = await updateAttendanceRecord(recordId, edited(), record.version);
      const payroll = response.data?.data?.payroll;
      if (payroll?.length) toast.warn(payroll.map(payrollMessage).join(" "));
    }, "The changes could not be saved. The record is unchanged.", "Attendance record updated.");
  };

  const edited = () => ({ ...values, ...(record.timeZoneStatus !== "official" && confirmZone ? { confirmTimeZone: confirmZone } : {}) });

  const review = async () => {
    const problems = problemsOf(values);
    if (problems.length || !dates.length) {
      setError(problems.length ? problems.join(" ") : "Choose at least one other date.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await previewAttendanceApply(recordId, { values: edited(), version: record.version ?? 0, dates });
      setOverwrite(false);
      setPlan(response.data.data);
    } catch (problem) {
      setError(message(problem, "The chosen dates could not be checked. Nothing was saved."));
    } finally {
      setBusy(false);
    }
  };

  const apply = () => run(async () => {
    const response = await applyAttendanceToDates(recordId, {
      values: edited(), version: record.version ?? 0, dates, reason: reason.trim(), overwrite,
      reviewed: plan.targets.map(({ date, version }) => ({ date, version })),
    });
    const { payroll } = response.data.data;
    if (payroll?.length) toast.warn(payroll.map(payrollMessage).join(" "));
  }, "The changes could not be applied. No record was changed.", `Changes saved to ${1 + plan.targets.filter((target) => target.action !== "unchanged").length} date(s).`);

  const updates = plan?.targets.filter((target) => target.action === "update").length || 0;
  const canApply = plan && !plan.targets.some((target) => target.action === "blocked") && reason.trim().length >= 10 && (!updates || overwrite);

  const field = (column) => {
    const label = `Edit ${column}`;
    const name = FIELD[column];
    if (column === "Date") return <DateField value={values.date} label={label} disabled={busy} onChange={(next) => setValues((current) => ({ ...current, date: next, day: shortDay(next) }))} />;
    if (column === "Day") return <input value={values.day} readOnly aria-label={label} className={`${textInput} !bg-slate-50`} />;
    if (column === "Clock In" || column === "Clock Out") return <TimeField value={values[name]} label={label} disabled={busy} onChange={set(name)} />;
    if (column === "Status") return <StatusField value={values[name]} label={label} disabled={busy} onChange={set(name)} />;
    return <input value={values[name]} disabled={busy} aria-label={label} onChange={(event) => set(name)(event.target.value)} className={textInput} />;
  };

  return (
    <>
    <Modal
      title="Edit Attendance"
      description={record ? `${record.employeeName} · ${record.employeeId}` : "Loading..."}
      size="lg"
      busy={busy}
      onClose={onClose}
      footer={record && !isOpenConflict(record) && (plan ? (
        <>
          <button type="button" onClick={() => setPlan(null)} disabled={busy} className="mr-auto rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600">Back to editing</button>
          <button type="button" data-dismiss onClick={onClose} disabled={busy} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600">Cancel</button>
          <button type="button" onClick={apply} disabled={busy || !canApply} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">{busy ? "Saving…" : "Apply Changes to Other Dates"}</button>
        </>
      ) : (
        <>
          <button type="button" onClick={() => setDeleting(true)} disabled={busy} className="mr-auto rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40">Delete record</button>
          <button type="button" data-dismiss onClick={onClose} disabled={busy} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600">Cancel</button>
          {applying
            ? <button type="button" onClick={review} disabled={busy || !dates.length} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">{busy ? "Checking…" : "Review changes"}</button>
            : <button type="button" onClick={save} disabled={busy} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">{busy ? "Saving…" : "Save changes"}</button>}
        </>
      ))}
    >
      {error && <p role="alert" className="alert alert-error mb-3 text-sm">{error}</p>}
      {record && values && plan && <ApplyReview plan={plan} reason={reason} onReason={setReason} overwrite={overwrite} onOverwrite={setOverwrite} disabled={busy} />}
      {record && values && !plan && (
        <div className="space-y-5">
          {loaded.dateQuestion && !isOpenConflict(record) && (
            <DateQuestion recordId={recordId} record={record} question={loaded.dateQuestion} onConfirmed={async () => { await onChanged(); onClose(); }} />
          )}
          {isOpenConflict(record) && <ConflictReview recordId={recordId} record={record} onResolved={async () => { await onChanged(); onClose(); }} />}
          {record.conflictReview && !isOpenConflict(record) && (
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700" data-testid="conflict-decision">
              Attendance conflict resolved: <strong>{record.conflictReview.decision === "absent" ? "Confirmed Absent" : "Confirmed Worked"}</strong> by {record.conflictReview.by?.name || record.conflictReview.by?.id} on {formatDateTime(record.conflictReview.at)}. Reason: {record.conflictReview.reason}
            </p>
          )}
          <section>
            <h3 className="mb-2 flex items-center gap-2 font-semibold text-slate-800"><EmployeeAvatar id={record.employeeId} name={record.employeeName} /><span>Saved values</span></h3>
            <Values values={savedValues(record)} testId="saved-values" />
            <div className="mt-2 flex flex-wrap items-start gap-x-4 text-xs text-slate-600">
              <span>Productive hours: {showDuration(record.calculation?.productiveSeconds, record.calculation?.actualHours)}</span>
              <span>Shortfall: {showDuration(record.calculation?.shortfallSeconds, record.calculation?.shortfallHours)}</span>
              <CalculatedResult calculation={record.calculation} />
              <ReviewStatus calculation={record.calculation} />
            </div>
            <TimeZoneInfo record={record} zone={zone} />
          </section>
          <WorkbuddyOriginal record={record} />
          {record.original && (
            <section>
              <h3 className="mb-2 font-semibold text-slate-800">As first saved</h3>
              <Values values={record.original} testId="original-values" />
            </section>
          )}
          {!isOpenConflict(record) && <section>
            <h3 className="mb-2 font-semibold text-slate-800">Edit</h3>
            <p className="mb-3 text-xs text-slate-500">If you change a time or the break, update or clear Hours and Productivity too. Values that disagree with the clock times are flagged for review.</p>
            {record.timeZoneStatus === "official" ? (
              <p className="mb-3 text-xs font-semibold text-slate-600">Edit the date and times in New York time, the official time zone, whichever zone is shown above.</p>
            ) : (
              <label className="mb-3 block text-xs font-semibold text-slate-600">
                Time zone of the date and times below (optional)
                <select
                  value={confirmZone}
                  onChange={(event) => setConfirmZone(event.target.value)}
                  disabled={busy}
                  className={`${textInput} mt-1 max-w-sm`}
                  data-testid="confirm-time-zone"
                >
                  <option value="">Leave as it is</option>
                  <option value={OFFICIAL_TIME_ZONE}>{timeZoneLabel(OFFICIAL_TIME_ZONE)}</option>
                  <option value={SRI_LANKA_TIME_ZONE}>{timeZoneLabel(SRI_LANKA_TIME_ZONE)}</option>
                </select>
                <span className="mt-1 block font-normal text-slate-500">Choosing a zone places this day in New York time and calculates it. The change is recorded in the history. Nothing is guessed.</span>
              </label>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {HR_COLUMNS.map((column) => (
                <div key={column}>
                  <p className="mb-1 text-xs font-semibold text-slate-600">{column}</p>
                  {field(column)}
                </div>
              ))}
            </div>
            <label className="mt-4 flex items-center gap-2 text-sm font-semibold text-slate-700">
              <input type="checkbox" checked={applying} disabled={busy} onChange={(event) => setApplying(event.target.checked)} />
              Apply this change to other dates too
            </label>
            {applying && (
              <div className="mt-2 space-y-2">
                <p className="text-xs text-slate-500">1. Change the value above. 2. Tap the other dates. 3. Check the list, then save. Only what you changed is copied to them.</p>
                <DatePicker recordDate={record.date} records={records} employeeId={record.employeeId} chosen={dates} onChange={setDates} disabled={busy} />
              </div>
            )}
          </section>}
          <details>
            <summary className="mb-2 cursor-pointer font-semibold text-slate-800">History ({loaded.history.length})</summary>
            <HistoryList entries={[...loaded.history].reverse()} />
          </details>
        </div>
      )}
    </Modal>
    {deleting && (
      <DeleteDialog
        initial={{ type: "records", ids: [recordId] }}
        onClose={() => setDeleting(false)}
        onDeleted={async () => { await onChanged(); onClose(); }}
      />
    )}
    </>
  );
}

export default RecordDialog;
