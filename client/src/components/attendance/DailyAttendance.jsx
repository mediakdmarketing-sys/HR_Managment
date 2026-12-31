import { useEffect, useMemo, useRef, useState } from "react";
import { NoResultsArt } from "../ui/Art";
import EmployeeAvatar from "../EmployeeAvatar";
import Pagination from "../ui/Pagination";
import { usePagination } from "../../utils/usePagination";
import { useSessionState } from "../../utils/useSessionState";
import { ATTENDANCE_STATUSES, weekdayName } from "../../utils/hrDailyAttendance";
import AttendanceImport from "./AttendanceImport";
import ImportNotice from "./ImportNotice";
import RecordDialog from "./RecordDialog";
import AttendanceActions from "./AttendanceActions";
import DeleteDialog from "./DeleteDialog";
import { scrollToSection } from "../../utils/scrollToSection";
import { timeZoneLabel } from "../../utils/officialTime";
import { isOpenConflict } from "../../utils/attendanceConflict";
import { toast } from "../../utils/toast";
import { ActionCell, ArchivedTag, isArchived, peopleOf, SelectBox, CalculatedResult, cardClassName, ClockTime, CompactResult, fieldClassName, ProductiveHours, ReviewStatus, showDuration, sourceValues, Status, TableHeader } from "./shared";
import { userToday } from "../../utils/userTime.js";
import { Loading } from "../ui/Loader";
import { WorkbuddyTag } from "./WorkbuddyInfo";

const MAX_SELECTED = 200;
const COLUMNS = ["Employee", "Date", "Clock In", "Clock Out", "HR Status", "Hours", "Break", "Productive Hours", "Result", "Shortfall", "Review Status", "Actions"];

// One day, every employee. `zone` only changes how times are shown.
function DailyAttendance({ records, holidays = [], employees, isLoading, loadError, onImported, onChanged, revision, zone }) {
  const [openRecord, setOpenRecord] = useState("");
  const [deleting, setDeleting] = useState(null);
  const [selection, setSelection] = useState([]);
  const importSection = useRef(null);
  const [scrollRequest, setScrollRequest] = useState(0);
  useEffect(() => { if (scrollRequest) scrollToSection(importSection.current); }, [scrollRequest]);
  const [chosenDate, setDate] = useSessionState("attendance.date", "");
  const [department, setDepartment] = useSessionState("attendance.department", "All departments");
  const [status, setStatus] = useSessionState("attendance.status", "All statuses");
  const latest = useMemo(() => records.map((record) => record.date).filter(Boolean).sort().at(-1), [records]);
  const date = chosenDate || latest || userToday();

  const ofDay = useMemo(
    () => records.filter((record) => record.date === date).sort((a, b) => String(a.employeeName).localeCompare(String(b.employeeName))),
    [records, date],
  );
  const holiday = holidays.find((item) => item.date === date);
  const departments = [...new Set(ofDay.map((record) => record.department).filter(Boolean))].sort();
  const shown = useMemo(
    () => ofDay.filter((record) => (department === "All departments" || record.department === department) && (status === "All statuses" || record.attendanceStatus === status)),
    [ofDay, department, status],
  );
  const statuses = [...new Set([...ATTENDANCE_STATUSES, ...ofDay.map((record) => record.attendanceStatus).filter(Boolean)])];
  const pages = usePagination(shown, { resetKey: JSON.stringify([date, department, status]), storageKey: "attendance.daily" });

  // Only rows that are on screen under the current date and filters can be selected.
  const selected = shown.filter((record) => selection.includes(record.id)).map((record) => record.id);
  // After an import HR is taken back to the table, with a short message above it.
  const [notice, setNotice] = useState(null);
  const shownNotice = notice?.date === date && notice.revision === revision ? notice.result : null;
  const results = useRef(null);
  useEffect(() => { if (notice) scrollToSection(results.current); }, [notice]);
  const imported = (result) => {
    setDate(date);
    setNotice({ date, revision, result });
  };
  // One delete takes at most MAX_SELECTED records, so no more can be chosen.
  const selectable = Math.min(shown.length, MAX_SELECTED);
  const toggle = (id) => {
    if (selected.includes(id)) return setSelection(selected.filter((item) => item !== id));
    if (selected.length >= MAX_SELECTED) return toast.warn(`Choose at most ${MAX_SELECTED} records at a time.`);
    return setSelection([...selected, id]);
  };
  const people = useMemo(() => peopleOf(employees, records), [employees, records]);
  const archivedIds = new Set(people.filter(isArchived).map((person) => person.id));

  return (
    <div className="space-y-6" data-testid="daily-attendance">
      <AttendanceActions
        onImport={() => { setNotice(null); setScrollRequest((value) => value + 1); }}
        importDisabled={isLoading}
        onDeleteDate={() => setDeleting({ type: "date", date })}
        onDeleteMonth={() => setDeleting({ type: "month", month: date.slice(0, 7) })}
        selected={selected.length}
        onDeleteSelected={() => setDeleting({ type: "records", ids: selected })}
        onClearSelection={() => setSelection([])}
      />
      <section className={`${cardClassName} p-5`}>
        <label className="block max-w-xs text-sm font-semibold text-slate-700">
          Attendance date
          <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={fieldClassName} />
        </label>
        {date && <p className="mt-2 text-sm text-slate-500">{weekdayName(date)}, {date} · {ofDay.length} record(s)</p>}
        {holiday && <p className="mt-2 rounded-lg bg-teal-50 px-3 py-2 text-sm font-semibold text-teal-800" data-testid="holiday-note">Company holiday: {holiday.name}. Paid after 3 completed months. No attendance is expected.</p>}
        <p className="mt-1 text-xs text-slate-500" data-testid="time-zone-note">Dates are New York working days. Times are shown in {timeZoneLabel(zone)}.</p>
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Records by status">
          {ATTENDANCE_STATUSES.map((name) => (
            <li key={name} className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
              {name}: <strong className="text-slate-800">{ofDay.filter((record) => record.attendanceStatus === name && !isOpenConflict(record)).length}</strong>
            </li>
          ))}
          {ofDay.some(isOpenConflict) && <li className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">Unresolved conflict: <strong>{ofDay.filter(isOpenConflict).length}</strong></li>}
        </ul>
      </section>

      {!isLoading && (
        <div ref={importSection} className="scroll-mt-20" data-testid="import-section">
          <AttendanceImport key={date} mode="daily" date={date} employees={employees} onImported={onImported} onFinished={imported} revision={revision} />
        </div>
      )}

      <div ref={results} className="scroll-mt-20" data-testid="attendance-table">
      {shownNotice && <div className="mb-4"><ImportNotice result={shownNotice} onClose={() => setNotice(null)} /></div>}
      <section className={`${cardClassName} overflow-hidden`}>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row">
          <select value={department} onChange={(event) => setDepartment(event.target.value)} className={`${fieldClassName} !mt-0 sm:w-56`} aria-label="Filter attendance by department">
            <option>All departments</option>
            {departments.map((name) => <option key={name}>{name}</option>)}
          </select>
          <select value={status} onChange={(event) => setStatus(event.target.value)} className={`${fieldClassName} !mt-0 sm:w-48`} aria-label="Filter attendance by status">
            <option>All statuses</option>
            {statuses.map((name) => <option key={name}>{name}</option>)}
          </select>
        </div>
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[960px] text-left text-sm">
            <TableHeader
              columns={COLUMNS}
              select={{
                all: shown.length > 0 && selected.length === selectable,
                disabled: !shown.length,
                toggle: () => setSelection(selected.length === selectable ? [] : shown.slice(0, MAX_SELECTED).map((record) => record.id)),
                label: shown.length > MAX_SELECTED ? `Select the first ${MAX_SELECTED} of ${shown.length} shown records` : `Select all ${shown.length} shown records`,
              }}
            />
            <tbody className="divide-y divide-slate-100">
              {shown.length ? pages.pageItems.map((record) => {
                const source = sourceValues(record);
                return (
                  <tr key={record.id} className="hover:bg-slate-50" data-testid={`daily-row-${record.employeeId}`}>
                    <td className="px-2 py-2">
                      <span className="flex items-center gap-2">
                        <SelectBox checked={selected.includes(record.id)} onChange={() => toggle(record.id)} label={`Select ${record.employeeName || record.employeeId}, ${record.date}`} />
                        <EmployeeAvatar id={record.employeeId} name={record.employeeName || record.name} />
                        <span>
                          <span className="block font-semibold text-slate-800">{record.employeeName || record.name || "—"}{archivedIds.has(record.employeeId) && <ArchivedTag />}<WorkbuddyTag record={record} /></span>
                          <span className="block text-xs text-slate-500">{record.employeeId}</span>
                          <span className="block text-xs text-slate-500">{record.department || "—"}</span>
                          <CompactResult calculation={record.calculation} />
                        </span>
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-xs text-slate-600">{record.date}<span className="block text-xs text-slate-500">{record.day || weekdayName(record.date)}</span></td>
                    <td className="whitespace-nowrap px-2 py-2 font-mono text-xs text-slate-600"><ClockTime record={record} field="clockIn" zone={zone} /></td>
                    <td className="whitespace-nowrap px-2 py-2 font-mono text-xs text-slate-600"><ClockTime record={record} field="clockOut" zone={zone} /></td>
                    <td className="px-2 py-2"><Status value={record.attendanceStatus} />{record.leave && <span className="mt-1 block text-xs text-slate-500">{record.leave}</span>}</td>
                    <td className="px-2 py-2 font-mono text-slate-600">{source.hours || "—"}</td>
                    <td className="px-2 py-2 font-mono text-slate-600">{source.breakTime || "—"}</td>
                    <td className="whitespace-nowrap px-2 py-2 font-mono text-slate-600"><ProductiveHours record={record} /></td>
                    <td className="px-2 py-2"><CalculatedResult calculation={record.calculation} /></td>
                    <td className="whitespace-nowrap px-2 py-2 font-mono text-slate-600">{showDuration(record.calculation?.shortfallSeconds, record.calculation?.shortfallHours)}</td>
                    <td className="px-2 py-2"><ReviewStatus calculation={record.calculation} /></td>
                    <ActionCell label={`View or edit ${record.employeeName || record.employeeId}`} onClick={() => { setDate(date); setOpenRecord(record.id); }} />
                  </tr>
                );
              }) : (
                <tr><td colSpan={COLUMNS.length} className="px-6 py-12 text-center text-sm text-slate-500"><div className="table-state">
                  {!isLoading && !loadError && ofDay.length > 0 && <NoResultsArt />}
                  {isLoading ? <Loading variant="rows" label="Loading attendance records..." /> : loadError ? "Attendance records could not be loaded." : ofDay.length ? "No attendance records match your filters." : "No attendance has been imported for this date."}</div>
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
        {shown.length > MAX_SELECTED && selected.length === MAX_SELECTED && (
          <p className="border-t border-slate-100 px-6 py-2 text-xs font-semibold text-amber-700" role="status">
            {MAX_SELECTED} of {shown.length} records are selected, the most one delete allows. Delete them, then select the next ones.
          </p>
        )}
        <Pagination pagination={pages} noun="records" always className="border-t border-slate-100 !px-6" />
      </section>
      </div>
      {openRecord && <RecordDialog recordId={openRecord} records={records} zone={zone} onClose={() => setOpenRecord("")} onChanged={onChanged} />}
      {deleting && <DeleteDialog initial={deleting} people={people} records={records} onClose={() => setDeleting(null)} onDeleted={async () => { setDate(date); setSelection([]); await onChanged(); }} />}
    </div>
  );
}

export default DailyAttendance;
