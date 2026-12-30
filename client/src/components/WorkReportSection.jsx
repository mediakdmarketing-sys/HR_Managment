/**
 * WorkReportSection — Monthly Work Reports on an employee profile (HR and management).
 * Employees send theirs through a private upload link; here reports are reviewed, and management
 * can add one to the profile directly.
 */
import { userNow } from "../utils/userTime";
import { useState, useEffect, useCallback } from "react";
import { FileText, Link2, Plus, RefreshCw } from "lucide-react";
import { toast } from "../utils/toast";
import PagedList from "./ui/PagedList";
import { getWorkReports, createWorkReport, submitWorkReport } from "../api/workReportApi";
import { Loading } from "./ui/Loader";
import { MONTHS } from "../utils/workReports";
import ReportUploadLinks from "./ReportUploadLinks";
import ManagedReport from "./ManagedReport";
import WorkReportForm from "./WorkReportForm";

// The last five years on the signed-in user's calendar.
const recentYears = () => Array.from({ length: 5 }, (_, i) => userNow().getFullYear() - i);
const failed = (err, fallback) => toast.error(err.response?.data?.message || fallback, { theme: "dark" });

export default function WorkReportSection({ employeeId, employeeName }) {
  // The reports loaded for one month/year choice; while the choice differs, it is loading.
  const [result, setResult] = useState({ key: null, reports: [] });
  const [filterMonth, setFilterMonth] = useState("");
  const [filterYear, setFilterYear] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [showLinks, setShowLinks] = useState(false);

  const queryKey = `${employeeId}:${filterMonth}:${filterYear}`;
  const load = useCallback(() => getWorkReports({ employeeId, month: filterMonth || undefined, year: filterYear || undefined })
    .then((response) => setResult({ key: queryKey, reports: response.data?.data || [] }))
    .catch(() => {
      setResult({ key: queryKey, reports: [] });
      toast.error("Failed to load work reports.", { theme: "dark" });
    }), [employeeId, filterMonth, filterYear, queryKey]);

  useEffect(() => { load(); }, [load]);
  const loading = result.key !== queryKey;
  const reports = result.reports;

  return (
    <section className="space-y-6 rounded-3xl bg-white p-8 shadow-sm ring-1 ring-slate-200/70" data-testid="work-reports">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="text-teal-600" size={22} />
            <h2 className="text-2xl font-bold text-slate-800">Monthly Work Reports</h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">Reports the employee sent in, and reports added by management.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setShowLinks((x) => !x)} aria-expanded={showLinks} className="inline-flex items-center gap-2 rounded-xl border border-teal-700 px-4 py-2.5 text-sm font-semibold text-teal-700 transition hover:bg-teal-50">
            <Link2 size={16} /> Upload link
          </button>
          <button type="button" onClick={() => setShowCreate((x) => !x)} className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800">
            <Plus size={16} /> New Report
          </button>
        </div>
      </div>

      {showLinks && <ReportUploadLinks key={employeeId} employeeId={employeeId} />}

      {showCreate && (
        <WorkReportForm
          saveLabel="Save Draft"
          submitLabel="Save and submit"
          onCancel={() => setShowCreate(false)}
          onSave={async (payload, submit) => {
            const { data } = await createWorkReport({ ...payload, employeeId, employeeName });
            setShowCreate(false);
            try {
              if (submit) await submitWorkReport(data.data.id);
              toast.success(submit ? "Work report submitted." : "Work report created.", { theme: "dark" });
            } catch (err) {
              failed(err, "Saved as a draft, but it could not be submitted.");
            }
            load();
          }}
        />
      )}

      <div className="flex flex-wrap items-center gap-3">
        <select aria-label="Filter by month" value={filterMonth} onChange={(e) => setFilterMonth(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-teal-500">
          <option value="">All Months</option>
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <select aria-label="Filter by year" value={filterYear} onChange={(e) => setFilterYear(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-teal-500">
          <option value="">All Years</option>
          {recentYears().map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <button type="button" onClick={load} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-600 transition hover:bg-slate-50">
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {loading ? (
        <Loading variant="rows" rows={2} label="Loading reports..." />
      ) : reports.length === 0 ? (
        <div className="rounded-2xl bg-slate-50 py-10 text-center">
          <FileText className="mx-auto mb-3 text-slate-300" size={40} />
          <p className="text-sm text-slate-500">No work reports found for this employee.</p>
          <button type="button" onClick={() => setShowCreate(true)} className="mt-3 text-sm font-semibold text-teal-700 hover:underline">
            Create the first report
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <PagedList items={reports} noun="reports" resetKey={queryKey}>{(shown) => shown.map((r) => (
            <ManagedReport key={r.id} report={r} onRefresh={load} />
          ))}</PagedList>
        </div>
      )}
    </section>
  );
}
