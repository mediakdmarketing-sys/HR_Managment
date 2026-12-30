import { useEffect, useState } from "react";
import { NoResultsArt } from "./ui/Art";
import { Link, useSearchParams } from "react-router-dom";
import { Search } from "lucide-react";
import { listUnassignedCandidates } from "../api/recruitmentApi";
import { EXTRACTION_LABELS } from "../utils/cvUpload";
import StatusBadge from "./ui/StatusBadge";
import Pagination from "./ui/Pagination";
import { usePagination } from "../utils/usePagination";
import { Loading } from "./ui/Loader";
import { formatDate } from "../utils/userTime.js";

const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const inputClass = "w-full rounded-xl border border-slate-200 px-3 py-2 text-sm";
const UNASSIGNED_STATUSES = ["Pending Review", "Ready for Review", "CV Processing", "Job Suggested", "Reviewed", "Archived", "Rejected"];
const TONES = { "Pending Review": "amber", "Ready for Review": "amber", "CV Processing": "slate", "Job Suggested": "teal", Reviewed: "slate", Archived: "slate", Rejected: "red" };
const FILTER_KEYS = ["q", "status", "source", "from", "to"];

/**
 * Candidates with no job application: received by email with a CV that named no open job,
 * added without a job, or uploaded as a CV only. Filters live in the URL so Back keeps them.
 */
const UnassignedCandidates = () => {
  const [params, setParams] = useSearchParams();
  const filters = Object.fromEntries(FILTER_KEYS.map((key) => [key, params.get(key) || ""]));
  const [search, setSearch] = useState(filters.q);
  const [result, setResult] = useState({ key: null, rows: [], error: "" });
  const key = FILTER_KEYS.map((name) => filters[name]).join("|");

  useEffect(() => {
    let current = true;
    const query = Object.fromEntries(Object.entries(filters).filter(([, value]) => value));
    listUnassignedCandidates(query)
      .then((response) => { if (current) setResult({ key, rows: response.data.data || [], error: "" }); })
      .catch((error) => { if (current) setResult({ key, rows: [], error: errorOf(error, "Unassigned candidates could not be loaded.") }); });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` covers every filter value
  }, [key]);

  const setFilter = (name, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value); else next.delete(name);
    setParams(next, { replace: true });
  };
  const loading = result.key !== key;
  const pagination = usePagination(result.rows, { resetKey: key, storageKey: "unassigned" });
  const back = `/recruitment/unassigned${params.toString() ? `?${params.toString()}` : ""}`;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Unassigned candidates">
      <h2 className="sr-only">Unassigned candidates</h2>
      <p className="mb-4 text-xs text-slate-500">Candidates without a job application. Review their CV details, then assign a job, keep them unassigned, archive or reject them. AI job matches are suggestions only; nothing is assigned automatically.</p>
      <form className="mb-4 grid gap-2 md:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))]" onSubmit={(event) => { event.preventDefault(); setFilter("q", search.trim()); }}>
        <label className="relative block"><span className="sr-only">Search unassigned candidates</span>
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} onBlur={() => setFilter("q", search.trim())} placeholder="Name, email, phone, skills or CV text" className={`${inputClass} pl-9`} />
        </label>
        <select value={filters.status} onChange={(event) => setFilter("status", event.target.value)} aria-label="Review status" className={inputClass}>
          <option value="">Open (not archived or rejected)</option>
          {UNASSIGNED_STATUSES.map((status) => <option key={status} value={status}>{status}</option>)}
        </select>
        <select value={filters.source} onChange={(event) => setFilter("source", event.target.value)} aria-label="Source" className={inputClass}>
          <option value="">Any source</option>
          <option value="Email">Email</option>
          <option value="Manual">Added by HR</option>
        </select>
        <input type="date" value={filters.from} onChange={(event) => setFilter("from", event.target.value)} aria-label="Received from" className={inputClass} />
        <input type="date" value={filters.to} onChange={(event) => setFilter("to", event.target.value)} aria-label="Received to" className={inputClass} />
      </form>
      {loading && <Loading variant="rows" label="Loading unassigned candidates…" />}
      {result.error && <p role="alert" className="text-sm text-red-700">{result.error}</p>}
      {!loading && !result.error && !result.rows.length && <div className="flex flex-col items-center gap-2 py-6 text-sm text-slate-500" data-testid="unassigned-empty"><NoResultsArt />No unassigned candidates match.</div>}
      {!loading && result.rows.length > 0 && (
        <div className="relative overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-2">Candidate</th><th className="px-3 py-2">Received</th><th className="px-3 py-2">CV</th><th className="px-3 py-2">AI suggestions</th><th className="px-3 py-2">Status</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {pagination.pageItems.map((row) => (
                <tr key={row.candidateId} data-testid="unassigned-row">
                  <td className="px-3 py-2">
                    <Link to={`/recruitment/candidates/${encodeURIComponent(row.candidateId)}/cv-review`} state={{ from: back }} className="font-semibold text-teal-700 hover:underline">{row.name || "Name not confirmed"}</Link>
                    <span className="block text-xs text-slate-500">{[row.email, row.phone].filter(Boolean).join(" · ") || "No contact details"}</span>
                    {row.skills.length > 0 && <span className="block text-[11px] text-slate-400">{row.skills.join(", ")}</span>}
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-600">{row.receivedAt ? formatDate(row.receivedAt) : "—"}<span className="block text-slate-400">{row.source}</span></td>
                  <td className="px-3 py-2 text-xs text-slate-600">{row.hasCv ? EXTRACTION_LABELS[row.cvExtraction] || "Stored" : "No CV"}</td>
                  <td className="px-3 py-2 text-xs text-slate-600">{row.suggestedJobs.length ? row.suggestedJobs.map((job) => `${job.jobTitle}${job.matchScore === null ? "" : ` (${job.matchScore}%)`}`).join(", ") : row.aiStatus || "—"}</td>
                  <td className="px-3 py-2"><StatusBadge tone={TONES[row.status] || "slate"}>{row.status}</StatusBadge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!loading && <Pagination pagination={pagination} noun="candidates" className="!px-0 !pb-0" />}
    </section>
  );
};

export default UnassignedCandidates;
