import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarX, Plus, Download } from "lucide-react";
import EmployeeAvatar from "../EmployeeAvatar";
import { getAttendanceHistory } from "../../api/attendanceApi";
import { getLeaveRequests } from "../../api/leaveApi";
import { useSessionState } from "../../utils/useSessionState";
import { buildMonth, dayRanges, holidayName, holidaysOfMonth, isSunday, leaveDayDates, paidCulturalDates, summariseDays } from "../../utils/attendanceMonth";
import AttendanceImport from "./AttendanceImport";
import ImportNotice from "./ImportNotice";
import RecordDialog, { HistoryList } from "./RecordDialog";
import AttendanceActions from "./AttendanceActions";
import DeleteDialog from "./DeleteDialog";
import { scrollToSection } from "../../utils/scrollToSection";
import { timeZoneLabel } from "../../utils/officialTime";
import { ActionCell, personLabel, selectablePeople, ShowArchived, monthName, peopleOf, SelectBox, CalculatedResult, cardClassName, ClockTime, CompactResult, fieldClassName, formatHours, ProductiveHours, ReviewStatus, showDuration, sourceValues, Status, TableHeader, todayIso } from "./shared";
import { userToday } from "../../utils/userTime.js";
import { Loading } from "../ui/Loader";

const COLUMNS = ["Date", "Clock In", "Clock Out", "HR Status", "Hours", "Break", "Productive Hours", "Result", "Shortfall", "Review Status", "Actions"];

// Edits and deletions for the month, including records that no longer exist.
function ChangeHistory({ employeeId, month, records }) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    getAttendanceHistory(employeeId, month)
      .then((response) => { if (active) { setEntries(Array.isArray(response.data?.data) ? response.data.data : []); setFailed(false); } })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [open, employeeId, month, records]);

  return (
    <details className={`${cardClassName} p-4`} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-semibold text-slate-700">Change history for this month</summary>
      <div className="mt-3">
        {failed ? <p role="alert" className="text-sm text-red-700">The history could not be loaded.</p> : entries ? <HistoryList entries={entries} /> : <Loading label="Loading history..." />}
      </div>
    </details>
  );
}

// "Sunday (holiday)", "Friday (Christmas Day)".
const dayLabel = (date, day) => {
  const notes = [isSunday(date) && "holiday", holidayName(date)].filter(Boolean);
  return notes.length ? `${day} (${notes.join(", ")})` : day;
};

// One employee, one month: the recorded days and their totals. `zone` only changes how times are shown.
function MonthlyAttendance({ records, employees, employeesError, isLoading, loadError, onImported, onChanged, revision, zone }) {
  const [search, setSearch] = useState("");
  const [employeeId, setEmployeeId] = useSessionState("attendance.employee", "");
  const [chosenMonth, setMonth] = useSessionState("attendance.month", "");
  const latest = useMemo(() => records.map((record) => String(record.date || "").slice(0, 7)).filter(Boolean).sort().at(-1), [records]);
  const month = chosenMonth || latest || userToday().slice(0, 7);

  const [showArchived, setShowArchived] = useSessionState("attendance.showArchived", false);
  const people = useMemo(() => peopleOf(employees, records), [employees, records]);
  const employee = useMemo(() => people.find((person) => person.id === employeeId) || null, [people, employeeId]);
  const wanted = search.trim().toLowerCase();
  const offered = selectablePeople(people, records, { showArchived, keep: employeeId });
  const options = offered.filter((person) => person.id === employeeId || !wanted || `${person.name} ${person.id} ${person.email}`.toLowerCase().includes(wanted));

  const days = useMemo(() => (employee ? buildMonth(records, employee.id, month, todayIso()) : []), [records, employee, month]);
  const summary = useMemo(() => summariseDays(days), [days]);
  const recorded = days.filter((day) => day.record);
  // An approved cultural holiday is paid, so it must not be counted as an unpaid Leave Day.
  const [leaveRequests, setLeaveRequests] = useState([]);
  useEffect(() => {
    let active = true;
    getLeaveRequests()
      .then((response) => { if (active && Array.isArray(response.data?.data)) setLeaveRequests(response.data.data); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  const missing = leaveDayDates(days, { today: todayIso(), joiningDate: employee?.joiningDate, lastWorkingDate: employee?.lastWorkingDate, paidDates: paidCulturalDates(leaveRequests, employee?.id) });
  const holidays = holidaysOfMonth(days, { joiningDate: employee?.joiningDate, lastWorkingDate: employee?.lastWorkingDate });
  const holidayLine = holidays.length > 0 && (
    <p data-testid="month-holidays">Public holidays: {holidays.map((holiday) => `${Number(holiday.date.slice(-2))}: ${holiday.name} (${holiday.note})`).join("; ")}</p>
  );
  const selection = `${employee?.id}-${month}`;
  // Which empty-state button opened the import, for which employee and month.
  const [adding, setAdding] = useState(null);
  const method = adding?.selection === selection ? adding.method : "";
  const [openRecord, setOpenRecord] = useState("");
  const [deleting, setDeleting] = useState(null);
  // Selected rows belong to one employee and month.
  const [chosen, setChosen] = useState({ selection: "", ids: [] });
  const selected = chosen.selection === selection ? recorded.map((day) => day.record.id).filter((id) => chosen.ids.includes(id)) : [];
  const select = (ids) => setChosen({ selection, ids });
  const importSection = useRef(null);
  const [scrollRequest, setScrollRequest] = useState(0);
  useEffect(() => { if (scrollRequest) scrollToSection(importSection.current); }, [scrollRequest]);
  // After an import HR is taken back to the table, with a short message above it.
  const [notice, setNotice] = useState(null);
  const shownNotice = notice?.selection === selection && notice.revision === revision ? notice.result : null;
  const results = useRef(null);
  useEffect(() => { if (notice) scrollToSection(results.current); }, [notice]);
  const imported = (result) => {
    setMonth(month);
    setAdding(null);
    setNotice({ selection, revision, result });
  };
  const openImport = (chosenMethod) => {
    setNotice(null);
    setAdding({ selection, method: chosenMethod });
    setScrollRequest((value) => value + 1);
  };

  const totals = [
    ["Recorded working days", summary.workingDays],
    ["Full Days", summary.fullDays],
    ["Short Days", summary.shortDays],
    ["Productive hours", showDuration(summary.productiveSeconds, summary.productiveHours)],
    ["Break hours", formatHours(summary.breakHours)],
    ["Shortfall hours", showDuration(summary.shortfallSeconds, summary.shortfallHours)],
    ["Absent Days", summary.absentDays],
    // Recorded as Leave, plus past working days with no record; each date once.
    ["Leave Days", summary.leaveDays + missing.length],
    ["No Clock Out Days", summary.noClockOutDays],
    ["Needs HR review", summary.reviewDays],
  ];

  return (
    <div className="space-y-6" data-testid="monthly-attendance">
      <section className={`${cardClassName} grid gap-4 p-5 sm:grid-cols-3`}>
        <label className="block text-sm font-semibold text-slate-700">
          Search employee
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, ID or email" className={fieldClassName} />
        </label>
        <label className="block text-sm font-semibold text-slate-700">
          Employee
          <select aria-label="Employee" value={employee?.id || ""} onChange={(event) => { setMonth(month); setEmployeeId(event.target.value); }} className={fieldClassName}>
            <option value="">Choose an employee</option>
            {options.map((person) => <option key={person.id} value={person.id}>{personLabel(person)}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold text-slate-700">
          Month
          <input type="month" value={month} onChange={(event) => setMonth(event.target.value)} className={fieldClassName} />
        </label>
        <div className="sm:col-span-3"><ShowArchived checked={showArchived} onChange={setShowArchived} /></div>
        {employeesError && <p role="alert" className="text-sm text-red-700 sm:col-span-3">{employeesError}</p>}
      </section>

      <AttendanceActions
        // An empty month already offers Import Attendance in its own panel.
        onImport={employee && !isLoading && recorded.length === 0 ? undefined : () => openImport(method || "file")}
        importDisabled={!employee || isLoading}
        importHint="Choose an employee first."
        onDeleteDate={() => setDeleting({ type: "date", employeeId: employee?.id || "", date: "" })}
        onDeleteMonth={() => setDeleting({ type: "month", employeeId: employee?.id || "", month })}
        selected={selected.length}
        onDeleteSelected={() => setDeleting({ type: "records", ids: selected })}
        onClearSelection={() => select([])}
      />
      {!employee && <p className="text-xs text-slate-500">Choose an employee to import their sheet. The daily view imports a sheet for one date.</p>}

      {!employee ? (
        <p className={`${cardClassName} px-6 py-10 text-center text-sm text-slate-500`}>Choose an employee to see their month, day by day.</p>
      ) : isLoading || (loadError && !records.length) ? null : (
        <>
          <div ref={results} className="scroll-mt-20" data-testid="attendance-table">
          {shownNotice && <div className="mb-4"><ImportNotice result={shownNotice} onClose={() => setNotice(null)} /></div>}
          <div className="space-y-6">
          {recorded.length === 0 ? (
            <section className={`${cardClassName} px-6 py-10 text-center`} data-testid="month-empty">
              <CalendarX className="mx-auto h-10 w-10 text-slate-400" aria-hidden="true" />
              <h2 className="mt-3 text-lg font-bold text-slate-800">No Attendance Records Found</h2>
              <p className="mt-2 flex items-center justify-center gap-2 text-sm font-semibold text-slate-700">
                <EmployeeAvatar id={employee.id} name={employee.name} />
                <span>{employee.name} · {employee.id} · {monthName(month)}</span>
              </p>
              {missing.length > 0 && <p className="mt-2 text-sm font-semibold text-amber-700" data-testid="empty-leave-days">{missing.length} past working day(s) count as unpaid Leave Days.</p>}
              {holidayLine && <div className="mt-2 text-sm text-slate-600">{holidayLine}</div>}
              <p className="mx-auto mt-3 max-w-xl text-sm text-slate-500">
                No attendance records are available for the selected employee in the selected month. You can import this employee&apos;s attendance sheet or add attendance records manually.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                <button type="button" onClick={() => openImport("file")} className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800">
                  <Download size={16} aria-hidden="true" /> Import Attendance
                </button>
                <button type="button" onClick={() => openImport("manual")} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                  <Plus size={16} aria-hidden="true" /> Add Attendance Manually
                </button>
              </div>
            </section>
          ) : (
            <>
              <section className={`${cardClassName} p-5`} data-testid="month-summary">
                <h2 className="flex items-center gap-2 text-lg font-bold text-slate-800">
                  <EmployeeAvatar id={employee.id} name={employee.name} />
                  <span>{employee.name} · {employee.id} · {monthName(month)}</span>
                </h2>
                <dl className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
                  {totals.map(([label, value]) => (
                    <div key={label} className="rounded-lg bg-slate-50 p-3">
                      <dt className="text-xs text-slate-500">{label}</dt>
                      <dd className="mt-1 text-lg font-bold text-slate-800">{value}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-3 space-y-1 text-sm text-slate-600">
                  {summary.conflictDays > 0 && <p className="font-semibold text-red-700" data-testid="month-conflicts">{summary.conflictDays} day(s) have an unresolved attendance conflict. They are counted neither as Absent nor as worked until HR decides.</p>}
                  {missing.length > 0 && <p data-testid="missing-dates">{missing.length} working date(s) have No record and count as unpaid Leave Days (not Absent; no attendance is created): {dayRanges(missing)}</p>}
                  {holidayLine}
                  {summary.halfDays > 0 && <p>HR marked {summary.halfDays} day(s) as Half day. That Status is kept; Full Day or Short comes from the hours.</p>}
                  {summary.sundayHours !== null && <p>Productive hours include {showDuration(summary.sundaySeconds, summary.sundayHours)} worked on Sunday, which has no shortfall.</p>}
                  {summary.uncalculatedDays > 0 && <p>{summary.uncalculatedDays} working day(s) have no result and are not in the shortfall total.</p>}
                </div>
              </section>

              <section className={`${cardClassName} overflow-hidden`}>
                <p className="border-b border-slate-100 px-4 py-2 text-xs text-slate-500" data-testid="time-zone-note">Dates are New York working days. Times are shown in {timeZoneLabel(zone)}.</p>
                <div className="relative max-h-[34rem] overflow-auto">
                  <table className="w-full min-w-[900px] text-left text-sm">
                    <TableHeader
                      columns={COLUMNS}
                      select={{
                        all: selected.length === recorded.length,
                        toggle: () => select(selected.length === recorded.length ? [] : recorded.map((item) => item.record.id)),
                        label: `Select all ${recorded.length} shown records`,
                      }}
                    />
                    <tbody className="divide-y divide-slate-100">
                      {recorded.map(({ date, day, record }) => {
                        const source = sourceValues(record);
                        return (
                          <tr key={date} data-testid={`month-day-${date}`} className="hover:bg-slate-50">
                            <td className="whitespace-nowrap px-2 py-2 font-medium text-slate-800"><SelectBox checked={selected.includes(record.id)} onChange={() => select(selected.includes(record.id) ? selected.filter((id) => id !== record.id) : [...selected, record.id])} label={`Select ${date}`} />{date}<span className="block text-xs font-normal text-slate-500">{dayLabel(date, day)}</span><CompactResult calculation={record.calculation} /></td>
                            <td className="whitespace-nowrap px-2 py-2 font-mono text-xs text-slate-600"><ClockTime record={record} field="clockIn" zone={zone} /></td>
                            <td className="whitespace-nowrap px-2 py-2 font-mono text-xs text-slate-600"><ClockTime record={record} field="clockOut" zone={zone} /></td>
                            <td className="px-2 py-2"><Status value={record.attendanceStatus} />{record.leave && <span className="mt-1 block text-xs text-slate-500">{record.leave}</span>}</td>
                            <td className="px-2 py-2 font-mono text-slate-600">{source.hours || "—"}</td>
                            <td className="px-2 py-2 font-mono text-slate-600">{source.breakTime || "—"}</td>
                            <td className="whitespace-nowrap px-2 py-2 font-mono text-slate-600"><ProductiveHours record={record} /></td>
                            <td className="px-2 py-2"><CalculatedResult calculation={record.calculation} /></td>
                            <td className="whitespace-nowrap px-2 py-2 font-mono text-slate-600">{showDuration(record.calculation?.shortfallSeconds, record.calculation?.shortfallHours)}</td>
                            <td className="px-2 py-2"><ReviewStatus calculation={record.calculation} /></td>
                            <ActionCell label={`View or edit ${date}`} onClick={() => setOpenRecord(record.id)} />
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          </div>
          </div>

          {/* Stays in this place while a month goes from empty to recorded. */}
          {(recorded.length > 0 || method) && (
            <div ref={importSection} className="scroll-mt-20" data-testid="import-section">
              <AttendanceImport key={`${selection}-${method || "file"}`} mode="monthly" month={month} employee={employee} initialMethod={method || "file"} onImported={onImported} onFinished={imported} revision={revision} />
            </div>
          )}
          <ChangeHistory key={selection} employeeId={employee.id} month={month} records={records} />
        </>
      )}

      {openRecord && <RecordDialog recordId={openRecord} records={records} zone={zone} onClose={() => setOpenRecord("")} onChanged={onChanged} />}
      {deleting && <DeleteDialog initial={deleting} people={people} records={records} onClose={() => setDeleting(null)} onDeleted={async () => { setMonth(month); select([]); await onChanged(); }} />}
    </div>
  );
}

export default MonthlyAttendance;
