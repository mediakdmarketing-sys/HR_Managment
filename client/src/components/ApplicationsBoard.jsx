// Applicants page: every application with its candidate, job, CV and AI score; search,
// status / job filters and sorting. Status changes go through onStatusChange (the same
// recruitmentApplications update the page used before).
import { NoResultsArt } from "./ui/Art";
import { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BriefcaseBusiness, CalendarDays, FileText, Mail, Phone, Search, Sparkles, UserRound, X } from "lucide-react";
import { statusFilters, statusOptions } from "../utils/applicationStatus";
import StatusSelect from "./ui/StatusSelect";
import {
  SORTS, buildApplicationRows, filterApplicationRows, sortApplicationRows, statusCounts,
} from "../utils/applicationList";
import Pagination from "./ui/Pagination";
import { usePagination } from "../utils/usePagination";
import { useSessionState } from "../utils/useSessionState";
import { formatDate as formatStamp } from "../utils/userTime.js";

const initials = (row) =>
  (row.name || row.email || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join("");

const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : formatStamp(value, { day: "numeric", month: "short", year: "numeric" });
};

const candidatePath = (row) => `/recruitment/candidates/${encodeURIComponent(row.candidate.id)}`;


const ScorePill = ({ score }) =>
  score === null ? (
    <span className="text-xs text-slate-500" title="No completed AI analysis for this job">Not analysed</span>
  ) : (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${score >= 75 ? "chip-green" : score >= 50 ? "chip-amber" : "chip-slate"}`}
      title="AI match score for this job (decision support only)"
    >
      <Sparkles size={12} aria-hidden="true" /> {score}<span className="font-medium opacity-70">/100</span>
    </span>
  );

const RowStatus = ({ row, disabled, onChange }) => (
  <StatusSelect
    label={`Application status for ${row.name || row.email || "applicant"}`}
    value={row.status}
    options={statusOptions(row.status)}
    disabled={disabled}
    onChange={(value) => onChange(row.application, value, row.name || row.email || "Applicant", row.jobTitle)}
    className="max-w-full"
  />
);

const Actions = ({ row }) => (
  <div className="flex flex-wrap items-center gap-1.5">
    {row.candidate && (
      <Link to={candidatePath(row)} className="action-btn"><UserRound size={13} aria-hidden="true" /> Profile</Link>
    )}
    {row.cvAttachmentId ? (
      <Link to={`/recruitment/resumes/${encodeURIComponent(row.cvAttachmentId)}`} className="action-btn"><FileText size={13} aria-hidden="true" /> CV</Link>
    ) : (
      <span className="action-btn action-btn-muted" title="No CV on file for this candidate"><FileText size={13} aria-hidden="true" /> No CV</span>
    )}
    {row.candidate && (
      <Link to={`${candidatePath(row)}/ai-analysis`} className="action-btn action-btn-accent"><Sparkles size={13} aria-hidden="true" /> AI review</Link>
    )}
  </div>
);

const Applicant = ({ row }) => (
  <div className="flex min-w-0 items-center gap-3">
    <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-content-center rounded-full bg-linear-to-br from-slate-700 to-teal-600 text-xs font-bold text-white">
      {initials(row)}
    </span>
    <div className="min-w-0">
      {row.candidate ? (
        <Link to={candidatePath(row)} className="block break-words font-semibold text-slate-800 transition-colors hover:text-teal-700">
          {row.name || row.email || "Name not recorded"}
        </Link>
      ) : (
        <span className="block font-semibold text-slate-500">Candidate record not found</span>
      )}
      {row.name && row.email && <p className="flex items-start gap-1 text-xs text-slate-500"><Mail size={11} className="mt-0.5 shrink-0" aria-hidden="true" /><span className="min-w-0 break-all">{row.email}</span></p>}
      {!row.name && row.candidate && <p className="text-xs text-amber-700">Name not recorded</p>}
    </div>
  </div>
);

const JobCell = ({ row }) =>
  row.job ? (
    <Link to={`/recruitment/jobs/${encodeURIComponent(row.job.id)}`} className="flex min-w-0 max-w-full items-start gap-1.5 font-medium text-slate-700 transition-colors hover:text-teal-700">
      <BriefcaseBusiness size={14} className="mt-0.5 shrink-0 text-slate-400" aria-hidden="true" />
      <span className="min-w-0 break-words">
        {row.job.title}
        {row.job.status === "Closed" && <span className="ml-1.5 inline-block rounded bg-slate-100 px-1.5 text-[10px] font-semibold text-slate-600">Closed</span>}
      </span>
    </Link>
  ) : row.jobMissing ? (
    <span className="text-xs font-medium text-red-700">Job no longer exists</span>
  ) : (
    <span className="text-xs text-slate-500">General application (no job)</span>
  );

export default function ApplicationsBoard({ applications = [], candidates = [], jobs = [], aiResults = [], busy = false, onStatusChange }) {
  // The Jobs page links here with ?job=<id>. Search and filters are remembered for this tab, so
  // they are still there after opening a candidate and coming Back.
  const [params] = useSearchParams();
  const linkedJob = params.get("job") || "";
  const [view, setView] = useSessionState(`applications.${linkedJob}`, { query: "", status: "all", jobId: linkedJob || "all", sort: "newest" });
  const { query, status, jobId, sort } = view;
  const change = (changes) => setView((current) => ({ ...current, ...changes }));
  const setQuery = (value) => change({ query: value });
  const setStatus = (value) => change({ status: value });
  const setJobId = (value) => change({ jobId: value });
  const setSort = (value) => change({ sort: value });

  const allRows = useMemo(() => buildApplicationRows({ applications, candidates, jobs, aiResults }), [applications, candidates, jobs, aiResults]);
  const counts = useMemo(() => statusCounts(allRows), [allRows]);
  const rows = useMemo(() => sortApplicationRows(filterApplicationRows(allRows, { query, status, jobId }), sort), [allRows, query, status, jobId, sort]);
  const filtered = query.trim() || status !== "all" || jobId !== "all";
  const clear = () => change({ query: "", status: "all", jobId: "all" });
  const pagination = usePagination(rows, { resetKey: JSON.stringify([query.trim(), status, jobId, sort]), storageKey: "applications" });
  const sortedJobs = useMemo(() => [...jobs].sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""))), [jobs]);

  return (
    <section className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70" aria-labelledby="applicants-heading">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
        {/* The page title already says "Applications"; this is the one-line explanation. */}
        <h2 id="applicants-heading" className="sr-only">Applicants</h2>
        <p className="max-w-2xl text-sm text-slate-600">Everyone who applied: the job, their CV and the AI review. The status is HR's decision; AI results never change it.</p>
        <Link to="/recruitment/applicant-ranking" className="action-btn !rounded-xl !px-3 !py-2 !text-sm">
          <Sparkles size={15} aria-hidden="true" /> Applicant ranking
        </Link>
      </header>

      {/* Status filters with counts */}
      <div className="flex gap-2 overflow-x-auto border-b border-slate-100 px-5 py-3" role="group" aria-label="Filter by status">
        {["all", ...statusFilters(counts)].map((value) => {
          const selected = status === value;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={selected}
              onClick={() => setStatus(value)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                selected ? "bg-teal-700 text-white shadow-sm" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {value === "all" ? "All" : value}
              <span className={`rounded-full px-1.5 text-[11px] ${selected ? "bg-white/20" : "bg-white text-slate-600"}`}>{counts[value] || 0}</span>
            </button>
          );
        })}
      </div>

      {/* Search, job filter and sort */}
      <div className="grid gap-3 px-5 py-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <label className="relative block sm:col-span-2 lg:col-span-1">
          <span className="sr-only">Search applicants</span>
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by name, email, phone or job"
            className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-teal-500"
          />
        </label>
        <label className="block">
          <span className="sr-only">Filter by job</span>
          <select value={jobId} onChange={(event) => setJobId(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-teal-500">
            <option value="all">All jobs</option>
            {sortedJobs.map((job) => <option key={job.id} value={job.id}>{job.title}{job.status === "Closed" ? " (closed)" : ""}</option>)}
            <option value="none">No job (general)</option>
          </select>
        </label>
        <label className="block">
          <span className="sr-only">Sort applicants</span>
          <select value={sort} onChange={(event) => setSort(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-teal-500">
            {Object.entries(SORTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pb-3 text-xs text-slate-500">
        <span role="status" data-testid="applicants-count">
          {rows.length} of {allRows.length} application{allRows.length === 1 ? "" : "s"}{filtered ? " match" : ""}
        </span>
        {filtered && (
          <button type="button" onClick={clear} className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline">
            <X size={13} aria-hidden="true" /> Clear filters
          </button>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="mx-5 mb-5 rounded-2xl border border-dashed border-slate-300 p-10 text-center">
          {allRows.length > 0 && <NoResultsArt />}
          <p className="font-semibold text-slate-700">{allRows.length === 0 ? "No applications received yet." : "No applications match these filters."}</p>
          <p className="mt-1 text-sm text-slate-500">
            {allRows.length === 0 ? "Applications appear here when candidates apply or HR adds one." : "Try a different search, status or job."}
          </p>
        </div>
      ) : (
        <>
          {/* Desktop / tablet table */}
          <div className="hidden overflow-x-auto xl:block">
            <table className="w-full min-w-[56rem] table-fixed text-left text-sm [&_td]:break-words [&_td]:align-middle">
              <colgroup>
                <col className="w-[22%]" /><col className="w-[19%]" /><col className="w-[11%]" /><col className="w-[10%]" /><col className="w-[18%]" /><col className="w-[20%]" />
              </colgroup>
              <thead>
                <tr className="border-y border-slate-100 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th scope="col" className="px-5 py-2.5">Applicant</th>
                  <th scope="col" className="px-3 py-2.5">Job applied</th>
                  <th scope="col" className="px-3 py-2.5">Applied on</th>
                  <th scope="col" className="px-3 py-2.5">AI score</th>
                  <th scope="col" className="px-3 py-2.5">Status</th>
                  <th scope="col" className="px-5 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagination.pageItems.map((row) => (
                  <tr key={row.id} data-testid="applicant-row" className="hover-row row-in">
                    <td className="min-w-0 px-5 py-3"><Applicant row={row} /></td>
                    <td className="min-w-0 px-3 py-3"><JobCell row={row} /></td>
                    <td className="px-3 py-3 text-xs leading-5 text-slate-600">{formatDate(row.appliedAt)}</td>
                    <td className="px-3 py-3"><ScorePill score={row.aiScore} /></td>
                    <td className="px-3 py-3"><RowStatus row={row} disabled={busy} onChange={onStatusChange} /></td>
                    <td className="px-5 py-3"><Actions row={row} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Phone cards */}
          <ul className="grid gap-3 px-4 pb-4 lg:grid-cols-2 xl:hidden">
            {pagination.pageItems.map((row) => (
              <li key={row.id} data-testid="applicant-card" className="hover-card row-in rounded-2xl border border-slate-200 p-4">
                <Applicant row={row} />
                <dl className="mt-3 grid gap-2 text-xs">
                  <div className="flex items-center gap-2"><dt className="sr-only">Job</dt><dd className="min-w-0"><JobCell row={row} /></dd></div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600">
                    <span className="inline-flex items-center gap-1"><CalendarDays size={12} aria-hidden="true" /> {formatDate(row.appliedAt)}</span>
                    {row.phone && <span className="inline-flex items-center gap-1"><Phone size={12} aria-hidden="true" /> {row.phone}</span>}
                    <ScorePill score={row.aiScore} />
                  </div>
                </dl>
                <div className="mt-3 space-y-3 border-t border-slate-100 pt-3">
                  <RowStatus row={row} disabled={busy} onChange={onStatusChange} />
                  <Actions row={row} />
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <Pagination pagination={pagination} noun="applications" className="border-t border-slate-100" />

      <p className="border-t border-slate-100 px-5 py-3 text-[11px] text-slate-500">
        AI scores are decision support only and can be wrong or incomplete. HR reviews each CV and makes the final decision.
      </p>
    </section>
  );
}
