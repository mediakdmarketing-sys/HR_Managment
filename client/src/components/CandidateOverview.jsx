// Candidate page: who the candidate is, how to reach them, the status of each application and the
// quick actions, then their details and the HR Review of each application.
import { Link } from "react-router-dom";
import { ClipboardCheck, FileSignature, FileText, Mail, MapPin, MessageSquare, Phone, Sparkles, UserRound } from "lucide-react";
import { candidateDisplayName, nameNeedsReview, nameSourceLabel } from "../utils/candidateName";
import ApplicationStatusChips from "./ApplicationStatusChips";
import CandidateHrReview from "./CandidateHrReview";
import CandidateAssessments from "./CandidateAssessments";
import { formatDate as formatStamp } from "../utils/userTime.js";

const initials = (label) => String(label || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join("") || "?";
const formatDate = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? formatStamp(value, { day: "numeric", month: "short", year: "numeric" }) : "";
};
const panel = "rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70";

const Field = ({ label, value }) => (
  <div className="min-w-0">
    <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</dt>
    <dd className={`mt-0.5 break-words text-sm ${value ? "text-slate-800" : "text-slate-500"}`}>{value || "Not provided"}</dd>
  </div>
);

export default function CandidateOverview({ candidate, applications = [], jobs = [], busy = false, onStatusSaved, onAcknowledge }) {
  const base = `/recruitment/candidates/${encodeURIComponent(candidate.id)}`;
  const name = candidateDisplayName(candidate);

  return (
    <div className="space-y-5">
      <section className={panel} aria-label="Candidate summary">
        <div className="flex flex-wrap items-start gap-4">
          <span aria-hidden="true" className="grid h-16 w-16 shrink-0 place-content-center rounded-2xl bg-linear-to-br from-slate-700 to-teal-600 text-xl font-bold text-white">{initials(name)}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="break-words text-xl font-bold text-slate-800">{name}</h2>
              <ApplicationStatusChips candidate={candidate} applications={applications} jobs={jobs} />
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500" data-testid="name-source">
              Name: {nameSourceLabel(candidate)}
              {nameNeedsReview(candidate) && <Link to="/recruitment/name-review" className="action-btn !px-2 !py-0.5">Review name</Link>}
            </p>
            <p className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-slate-600">
              {candidate.email && <span className="inline-flex items-center gap-1.5"><Mail size={14} aria-hidden="true" />{candidate.email}</span>}
              {candidate.phone && <span className="inline-flex items-center gap-1.5"><Phone size={14} aria-hidden="true" />{candidate.phone}</span>}
              {candidate.location && <span className="inline-flex items-center gap-1.5"><MapPin size={14} aria-hidden="true" />{candidate.location}</span>}
              {!candidate.email && !candidate.phone && <span className="text-slate-500">No contact details</span>}
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
          <Link to={`${base}#hr-review`} className="action-btn action-btn-accent"><ClipboardCheck size={13} aria-hidden="true" />HR Review</Link>
          <Link to={`${base}/profile`} className="action-btn"><UserRound size={13} aria-hidden="true" />View profile</Link>
          <Link to={`${base}/ai-analysis`} className="action-btn"><Sparkles size={13} aria-hidden="true" />AI CV Analysis</Link>
          <Link to={`${base}/chat`} className="action-btn"><MessageSquare size={13} aria-hidden="true" />Open chat</Link>
          <Link to={`${base}/cv-review`} className="action-btn"><FileText size={13} aria-hidden="true" />CV details &amp; jobs</Link>
          <Link to={`/templates?candidate=${encodeURIComponent(candidate.id)}`} className="action-btn"><FileSignature size={13} aria-hidden="true" />Contract form</Link>
        </div>
      </section>

      <section className={panel} aria-label="Candidate details">
        <h3 className="mb-4 text-sm font-bold text-slate-800">Details</h3>
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Role" value={candidate.role} />
          <Field label="Experience" value={candidate.experience} />
          <Field label="Location" value={candidate.location} />
          <Field label="Source" value={candidate.source} />
          <Field label="Added" value={formatDate(candidate.createdAt)} />
        </dl>
      </section>

      <CandidateAssessments applications={applications} />

      <CandidateHrReview candidateId={candidate.id} applications={applications} disabled={busy} onSaved={onStatusSaved} onAcknowledge={onAcknowledge} />
    </div>
  );
}
