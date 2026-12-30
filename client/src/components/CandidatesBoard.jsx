// Candidates page: statistics, search, status and job filters, sorting and clean card-based
// layout per candidate with CV availability, applied jobs with individual status dropdowns,
// AI score badge, and consistent action buttons. All existing functionality preserved.
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { BriefcaseBusiness, CalendarDays, ClipboardCheck, ClipboardPlus, FileText, FileX2, Mail, MessageSquare, Pencil, Phone, Sparkles, UserPlus, UserRound, UserX, Download } from "lucide-react";
import StatusBadge from "./ui/StatusBadge";
import Button from "./ui/Button";
import StatusSelect from "./ui/StatusSelect";
import { NO_APPLICATION, statusFilters, statusOptions } from "../utils/applicationStatus";
import { EmptyState, PageIntro, SearchBox, SelectBox, StatCard, StatGrid } from "./ui/Kit";
import {
  CANDIDATE_SORTS, buildCandidateRows, candidateStatusCounts, filterCandidateRows, sortCandidateRows,
} from "../utils/candidateList";
import Pagination from "./ui/Pagination";
import { usePagination } from "../utils/usePagination";
import { candidateDisplayName, nameNeedsReview } from "../utils/candidateName";
import { Loading } from "./ui/Loader";
import { formatDate as formatStamp } from "../utils/userTime.js";

const formatDate = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? formatStamp(value, { day: "numeric", month: "short", year: "numeric" }) : "";
};

const initials = (label) =>
  String(label || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join("") || "?";

const ScorePill = ({ score }) =>
  score === null ? (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600 ring-1 ring-inset ring-slate-300"
      title="No completed AI analysis for this candidate's jobs"
    >
      Not Analyzed
    </span>
  ) : (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ring-1 ring-inset ${
        score >= 75 ? "bg-green-50 text-green-700 ring-green-200" : score >= 50 ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-slate-100 text-slate-700 ring-slate-300"
      }`}
      title="AI match score (decision support only; HR decides)"
    >
      <Sparkles size={12} aria-hidden="true" /> {score}<span className="font-medium opacity-70"> / 100</span>
    </span>
  );


const CandidateCard = ({ row, busy, onStatusChange, onEdit }) => {
  const { candidate } = row;
  const name = candidateDisplayName(candidate);
  const base = `/recruitment/candidates/${encodeURIComponent(candidate.id)}`;
  const showName = name !== candidate.email;
  const positions = row.positions.filter((position) => position.title || position.missing);
  const general = row.positions.some((position) => !position.jobId);
  const applied = formatDate(row.appliedAt);
  const hasCV = Boolean(candidate.resumeAttachmentId);

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md" data-testid="candidate-card">
      {/* Candidate Header */}
      <div className="flex items-start gap-4">
        <Link
          to={`${base}/profile`}
          className="group shrink-0"
          title="View Profile"
          aria-label={`View ${name}'s profile`}
        >
          <span
            aria-hidden="true"
            className="grid h-14 w-14 place-content-center rounded-full bg-gradient-to-br from-slate-700 to-teal-600 text-sm font-bold text-white transition-transform group-hover:scale-105"
          >
            {initials(name)}
          </span>
        </Link>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <Link
                to={`${base}/profile`}
                className="block text-lg font-bold text-slate-800 hover:text-teal-700"
                title="View Profile"
              >
                {name}
              </Link>
              {showName && candidate.email && (
                <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-600">
                  <Mail size={13} aria-hidden="true" className="shrink-0 text-slate-400" />
                  <span className="truncate">{candidate.email}</span>
                </p>
              )}
              {candidate.phone && (
                <p className="mt-0.5 flex items-center gap-1.5 text-sm text-slate-600">
                  <Phone size={13} aria-hidden="true" className="shrink-0 text-slate-400" />
                  {candidate.phone}
                </p>
              )}
              {!candidate.email && !candidate.phone && (
                <p className="mt-1 text-sm text-slate-500">No contact information</p>
              )}
            </div>

            <ScorePill score={row.aiScore} />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3">
            {/* CV Availability */}
            {hasCV ? (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-700 ring-1 ring-inset ring-teal-200">
                <FileText size={12} aria-hidden="true" />
                CV Available
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600 ring-1 ring-inset ring-slate-300">
                <FileX2 size={12} aria-hidden="true" />
                No CV
              </span>
            )}

            {/* Application Date */}
            {applied && (
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                <CalendarDays size={12} aria-hidden="true" />
                Applied {applied}
              </span>
            )}
            {!applied && candidate.createdAt && (
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                <CalendarDays size={12} aria-hidden="true" />
                Added {formatDate(candidate.createdAt)}
              </span>
            )}

            {nameNeedsReview(candidate) && <StatusBadge tone="amber">Name to review</StatusBadge>}
          </div>
        </div>
      </div>

      {/* Applied Jobs and Status Dropdowns */}
      {(positions.length > 0 || general) && (
        <div className="mt-5 border-t border-slate-100 pt-4">
          <h3 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
            <BriefcaseBusiness size={13} aria-hidden="true" />
            Applied Jobs
          </h3>
          <div className="space-y-2.5">
            {positions.map((position) => (
              <div key={position.applicationId} className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  {position.missing ? (
                    <span className="text-sm font-medium text-red-700">Job no longer exists</span>
                  ) : (
                    <Link
                      to={`/recruitment/jobs/${encodeURIComponent(position.jobId)}`}
                      className="text-sm font-medium text-slate-700 hover:text-teal-700"
                    >
                      {position.title}
                    </Link>
                  )}
                </div>
                <StatusSelect
                  label={`Status of ${name} for ${position.title || "job"}`}
                  value={position.status}
                  options={statusOptions(position.status)}
                  disabled={busy}
                  onChange={(value) => onStatusChange(position.application, value, name, position.title)}
                />
              </div>
            ))}
            {general && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm text-slate-500">General application</span>
              </div>
            )}
          </div>
        </div>
      )}

      {!positions.length && !general && (
        <div className="mt-5 border-t border-slate-100 pt-4">
          <StatusBadge tone={candidate.status === "Rejected" ? "red" : "slate"}>
            {candidate.status === "Rejected" ? "Rejected (no application)" : "No application"}
          </StatusBadge>
        </div>
      )}

      {/* Action Buttons */}
      <div className="mt-5 border-t border-slate-100 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`${base}/ai-analysis`} className="action-btn action-btn-accent">
            <Sparkles size={13} aria-hidden="true" />
            AI Analysis
          </Link>
          <Link to={`${base}#hr-review`} className="action-btn">
            <ClipboardCheck size={13} aria-hidden="true" />
            HR Review
          </Link>
          <Link to={`${base}/chat`} className="action-btn">
            <MessageSquare size={13} aria-hidden="true" />
            Chat History
          </Link>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {hasCV && (
            <Link
              to={`/recruitment/resumes/${encodeURIComponent(candidate.resumeAttachmentId)}`}
              className="action-btn"
            >
              <FileText size={13} aria-hidden="true" />
              View CV
            </Link>
          )}
          <button
            type="button"
            onClick={() => onEdit(candidate)}
            aria-label={`Edit ${name}`}
            className="action-btn"
          >
            <Pencil size={13} aria-hidden="true" />
            Edit
          </button>
          <Link to={`${base}/profile`} className="action-btn">
            <UserRound size={13} aria-hidden="true" />
            Profile
          </Link>
        </div>
      </div>
    </article>
  );
};

export default function CandidatesBoard({
  candidates = [], applications = [], jobs = [], aiResults = [], busy = false,
  query, onQuery, status, onStatus, jobId, onJobId, sort, onSort, onStatusChange, loading = false,
  onAddCandidate, onImport, onCreateApplication, onEdit,
}) {
  const allRows = useMemo(() => buildCandidateRows({ candidates, applications, jobs, aiResults }), [candidates, applications, jobs, aiResults]);
  const counts = useMemo(() => candidateStatusCounts(allRows), [allRows]);
  const rows = useMemo(() => sortCandidateRows(filterCandidateRows(allRows, { query, status, jobId }), sort), [allRows, query, status, jobId, sort]);
  const pagination = usePagination(rows, { resetKey: JSON.stringify([query.trim(), status, jobId, sort]), storageKey: "candidates" });
  const sortedJobs = useMemo(() => [...jobs].sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""))), [jobs]);
  const unassigned = allRows.filter((row) => !row.positions.length).length;
  const toReview = candidates.filter(nameNeedsReview).length;
  const filtered = Boolean(query.trim()) || status !== "all" || jobId !== "all";
  const clear = () => { onQuery(""); onStatus("all"); onJobId("all"); };


  return (
    <div className="min-w-0 space-y-5">
      <PageIntro
        title="Candidate pipeline"
        description="Everyone who has applied or been added, with their position, status and AI review."
        actions={
          <>
            <Button icon={UserPlus} onClick={onAddCandidate}>Add candidate</Button>
            <Button icon={Download} variant="secondary" onClick={onImport}>Import candidates</Button>
            <Button icon={ClipboardPlus} variant="secondary" onClick={onCreateApplication}>Create application</Button>
            <Link to="/recruitment/unassigned" className="action-btn !rounded-xl !px-3 !py-2 !text-sm">
              <UserX size={15} aria-hidden="true" />Unassigned ({unassigned})
            </Link>
            {toReview > 0 && (
              <Link to="/recruitment/name-review" className="action-btn chip-amber !rounded-xl !px-3 !py-2 !text-sm">
                Review names ({toReview})
              </Link>
            )}
          </>
        }
      />

      <StatGrid label="Candidate statistics" columns={5}>
        <StatCard label="Total candidates" value={candidates.length} hint="People, not applications" />
        <StatCard label="To review" value={counts.Pending || 0} tone="amber" hint="Candidates with a Pending application" />
        <StatCard label="Shortlisted" value={counts.Shortlisted || 0} tone="indigo" hint={counts.Interview ? `${counts.Interview} at interview` : undefined} />
        <StatCard label="Rejected" value={counts.Rejected || 0} tone="slate" hint="Candidates" />
        <StatCard label="Hired" value={counts.Hired || 0} tone="green" hint="Candidates (earlier records)" />
      </StatGrid>

      <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70" aria-label="Candidate list">
        <div className="mb-5 space-y-3 border-b border-slate-100 pb-5">
          <div className="flex flex-wrap items-center gap-3">
            <SearchBox value={query} onChange={onQuery} placeholder="Search candidates" />
            <SelectBox label="Status" value={status} onChange={onStatus}>
              <option value="all">All statuses ({counts.all})</option>
              {[...statusFilters(counts), NO_APPLICATION].map((value) => <option key={value} value={value}>{value} ({counts[value] || 0})</option>)}
            </SelectBox>
            <SelectBox label="Job" value={jobId} onChange={onJobId}>
              <option value="all">All jobs</option>
              <option value="none">No application</option>
              {sortedJobs.map((job) => <option key={job.id} value={job.id}>{job.title}</option>)}
            </SelectBox>
            <div className="ml-auto">
              <SelectBox label="Sort" value={sort} onChange={onSort}>
                {Object.entries(CANDIDATE_SORTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </SelectBox>
            </div>
          </div>
        </div>

        {loading ? (
          <Loading variant="rows" label="Loading candidates…" />
        ) : rows.length ? (
          <>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {pagination.pageItems.map((row) => <CandidateCard key={row.id} row={row} busy={busy} onStatusChange={onStatusChange} onEdit={onEdit} />)}
            </div>
            <div className="mt-5 border-t border-slate-100 pt-5">
              <Pagination pagination={pagination} noun="candidates" />
            </div>
            <p className="mt-4 border-t border-slate-100 pt-4 text-xs text-slate-500">
              {rows.length === candidates.length ? `${candidates.length} candidates.` : `${rows.length} of ${candidates.length} candidates match.`} AI scores are decision support only; HR makes the final decision.
            </p>
          </>
        ) : (
          <EmptyState icon={UserRound} title={candidates.length ? "No candidates match" : "No candidates yet"} onClear={filtered ? clear : undefined}>
            {candidates.length ? "No candidates match the current search and status filter." : "Add a candidate, or wait for applications to arrive by email."}
          </EmptyState>
        )}
      </section>
    </div>
  );
}
