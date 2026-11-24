import { userNow } from "../utils/userTime";
import { NoResultsArt } from "../components/ui/Art";
import BackButton from "../components/ui/BackButton";
/**
 * Monthly Work Reports — every employee's reports in one place, opening on those waiting for
 * review. Upload links and HR's own uploads are made on the employee's profile.
 */
import PageHeader from "../components/ui/PageHeader";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FileText, RefreshCw } from "lucide-react";
import UserLayout from "../layouts/UserLayout";
import { getWorkReports } from "../api/workReportApi";
import ManagedReport from "../components/ManagedReport";
import { Loading } from "../components/ui/Loader";
import PagedList from "../components/ui/PagedList";
import { MONTHS, statusLabel } from "../utils/workReports";

const VIEWS = ["pending", "Needs Revision", "Approved", "Rejected", ""];
const viewLabel = (view) => (view === "pending" ? "Waiting for review" : view ? statusLabel(view) : "All reports");
// The last five years on the signed-in user's calendar.
const recentYears = () => Array.from({ length: 5 }, (_, i) => userNow().getFullYear() - i);
const fieldClass = "rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-teal-500";

export default function MonthlyReports() {
  const [status, setStatus] = useState("pending");
  const [month, setMonth] = useState("");
  const [year, setYear] = useState("");
  const [result, setResult] = useState({ key: null, reports: [], error: "" });
  const key = `${status}:${month}:${year}`;

  const load = useCallback(() => getWorkReports({ status: status || undefined, month: month || undefined, year: year || undefined })
    .then((response) => setResult({ key, reports: response.data?.data || [], error: "" }))
    .catch(() => setResult({ key, reports: [], error: "The reports could not be loaded. Press Refresh to try again." })),
  [status, month, year, key]);

  useEffect(() => { load(); }, [load]);
  const loading = result.key !== key;

  return (
    <UserLayout>
      <main className="space-y-6" data-testid="monthly-reports">
        <BackButton />
        <PageHeader title="Monthly Work Reports" description="Open an employee's profile to send an upload link or add a report." />
        <div className="flex flex-wrap items-center gap-3">
          <select aria-label="Show" value={status} onChange={(e) => setStatus(e.target.value)} className={fieldClass}>
            {VIEWS.map((view) => <option key={view || "all"} value={view}>{viewLabel(view)}</option>)}
          </select>
          <select aria-label="Filter by month" value={month} onChange={(e) => setMonth(e.target.value)} className={fieldClass}>
            <option value="">All Months</option>
            {MONTHS.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
          </select>
          <select aria-label="Filter by year" value={year} onChange={(e) => setYear(e.target.value)} className={fieldClass}>
            <option value="">All Years</option>
            {recentYears().map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <button type="button" onClick={load} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 transition hover:bg-slate-50">
            <RefreshCw size={14} /> Refresh
          </button>
        </div>

        {result.error && !loading && <p role="alert" className="text-sm text-red-600">{result.error}</p>}
        {loading ? (
          <Loading variant="centre" label="Loading reports..." />
        ) : result.reports.length === 0 && !result.error ? (
          <div className="rounded-2xl bg-white py-12 text-center ring-1 ring-slate-200/70">
            {status === "pending" ? <FileText className="mx-auto mb-3 text-slate-300" size={40} /> : <NoResultsArt />}
            <p className="text-sm text-slate-500">{status === "pending" ? "No reports are waiting for review." : "No reports match these choices."}</p>
          </div>
        ) : (
          <div className="space-y-3">
            <PagedList items={result.reports} noun="reports" resetKey={key}>{(shown) => shown.map((report) => (
              <ManagedReport key={report.id} report={report} onRefresh={load} title={report.employeeName || report.employeeId}>
                <Link to={`/employees/${encodeURIComponent(report.employeeId)}`} className="text-xs font-semibold text-teal-700 hover:underline">Open employee profile</Link>
              </ManagedReport>
            ))}</PagedList>
          </div>
        )}
      </main>
    </UserLayout>
  );
}
