import { useCallback, useEffect, useRef, useState } from "react";
import PageHeader from "../components/ui/PageHeader";
import UserLayout from "../layouts/UserLayout";
import BackButton from "../components/ui/BackButton";
import { getAttendanceRecords, getCompanyHolidays } from "../api/attendanceApi";
import CompanyHolidays from "../components/attendance/CompanyHolidays";
import { getUsers } from "../api/userApi";
import DailyAttendance from "../components/attendance/DailyAttendance";
import MonthlyAttendance from "../components/attendance/MonthlyAttendance";
import ConflictList from "../components/attendance/ConflictList";
import { useSessionState } from "../utils/useSessionState";
import { Loading } from "../components/ui/Loader";
import { saveUserZone } from "../utils/saveUserZone";
import { DISPLAY_TIME_ZONES, useUserZone } from "../utils/userTime";
import { WORK_RULE_SUMMARY } from "../utils/workRules";
import LoadError from "../components/ui/LoadError";

// HR only: the route and every attendance API require the HR role. There is no employee
// self-service attendance screen.

const SECTIONS = [
  ["daily", "Daily Attendance"],
  ["monthly", "Monthly Attendance"],
];

// Loads what both sections show, so they always work from the same records.
const loadRecords = async () => {
  const response = await getAttendanceRecords();
  if (!Array.isArray(response.data?.data)) throw new Error("The server returned an invalid attendance response.");
  return response.data.data;
};

// Rules HR has not decided. Until then nothing is classified or deducted on their account.
const PENDING_DECISIONS = [
  "Whether a date such as 01-12-26 means 1 December 2026 (it is read day-month-year and checked against the Day column).",
];
const loadMessage = (error) => error.response?.data?.message || error.message || "Saved attendance could not be loaded.";

function Attendance() {
  const [section, setSection] = useSessionState("attendance.section", "daily");
  // This user's own time zone, used across the HRMS. It only changes how times are shown: New York
  // time stays the official zone for working dates, status and pay.
  const zone = useUserZone();
  const [records, setRecords] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [directory, setDirectory] = useState({ employees: [], error: "" });
  const [attempt, setAttempt] = useState(0);
  const [calendar, setCalendar] = useState({ holidays: [], fixed: [] });
  // Holidays are extra information: the page works without them.
  const loadHolidays = useCallback(() => getCompanyHolidays()
    .then((response) => { const data = response.data?.data; if (Array.isArray(data?.holidays)) setCalendar(data); })
    .catch(() => {}), []);
  useEffect(() => { loadHolidays(); }, [loadHolidays, attempt]);
  const retryLoad = () => {
    setIsLoading(true);
    setLoadError("");
    setDirectory((current) => ({ ...current, error: "" }));
    setAttempt((count) => count + 1);
  };

  // Counts edits and deletions, so an earlier import check is thrown away rather than shown as current.
  const [revision, setRevision] = useState(0);
  // Only the newest load is applied: a slower, older answer never replaces it.
  const latestLoad = useRef(0);
  const reload = useCallback(async () => {
    const load = ++latestLoad.current;
    try {
      const loaded = await loadRecords();
      if (load !== latestLoad.current) return;
      setRecords(loaded);
      setLoadError("");
    } catch (error) {
      if (load === latestLoad.current) setLoadError(loadMessage(error));
    }
  }, []);
  const changed = useCallback(async () => {
    await reload();
    setRevision((value) => value + 1);
  }, [reload]);

  useEffect(() => {
    let active = true;
    const first = ++latestLoad.current;
    loadRecords()
      .then((loaded) => { if (active && first === latestLoad.current) setRecords(loaded); })
      .catch((error) => { if (active && first === latestLoad.current) setLoadError(loadMessage(error)); })
      .finally(() => { if (active) setIsLoading(false); });
    getUsers(1, "all", 1000)
      .then((response) => {
        const users = response.data?.data?.users;
        if (active) setDirectory({ employees: Array.isArray(users) ? users : [], error: "" });
      })
      .catch(() => { if (active) setDirectory({ employees: [], error: "The employee list could not be loaded." }); });
    return () => { active = false; };
  }, [attempt]);

  const shared = { records, holidays: calendar.holidays, employees: directory.employees, isLoading, loadError, onImported: reload, onChanged: changed, revision, zone };

  return (
    <UserLayout>
      <div className="space-y-6">
        <BackButton />
        <PageHeader title="Attendance Management" description={WORK_RULE_SUMMARY} />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Attendance section">
            {SECTIONS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={section === id}
                onClick={() => setSection(id)}
                className={`rounded-xl px-4 py-2.5 text-sm font-semibold ${section === id ? "bg-teal-700 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="text-xs font-semibold text-slate-600">
            Show times in
            <select
              value={zone}
              onChange={(event) => saveUserZone(event.target.value)}
              aria-label="Show times in"
              title="Your time zone for the whole HRMS. Only changes how times are shown. Saved times, status, pay calculations and each day's working date stay in New York time."
              className="ml-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700"
              data-testid="display-time-zone"
            >
              {DISPLAY_TIME_ZONES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
        </div>

        {isLoading && <p className="text-xs text-slate-400"><Loading variant="centre" label="Loading saved records..." /></p>}
        {(loadError || directory.error) && <LoadError message={loadError || directory.error} onRetry={retryLoad} />}

        <ConflictList records={records} zone={zone} onChanged={changed} />

        {section === "monthly" ? (
          <MonthlyAttendance {...shared} employeesError={directory.error} />
        ) : (
          <DailyAttendance {...shared} />
        )}

        <CompanyHolidays holidays={calendar.holidays} fixed={calendar.fixed} onChanged={loadHolidays} />

        <details className="rounded-2xl bg-white p-4 text-sm shadow-sm ring-1 ring-slate-200/70" data-testid="pending-decisions">
          <summary className="cursor-pointer font-semibold text-slate-700">Rules waiting for HR confirmation ({PENDING_DECISIONS.length})</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-600">
            {PENDING_DECISIONS.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </details>
      </div>
    </UserLayout>
  );
}

export default Attendance;
