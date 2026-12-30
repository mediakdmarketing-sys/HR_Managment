// Candidate Profile: a summary header, the profile summary, Contact / Professional / Record details
// and the CVs. "Edit profile" opens the candidate edit popup.
import { Link } from "react-router-dom";
import { ArrowUpRight, ClipboardCheck, Mail, MapPin, Pencil, Phone, Sparkles } from "lucide-react";
import Button from "./ui/Button";
import { candidateDisplayName } from "../utils/candidateName";
import { PROFILE_GROUPS } from "../utils/candidateProfile";
import ApplicationStatusChips from "./ApplicationStatusChips";

const panel = "rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70";
const initials = (label) => String(label || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join("") || "?";

export default function CandidateProfile({ candidate, applications = [], jobs = [], onEdit, children }) {
  const name = candidateDisplayName(candidate);
  const base = `/recruitment/candidates/${encodeURIComponent(candidate.id)}`;
  const summary = candidate.summary || candidate.ai_summary || "";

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
            <p className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-slate-600">
              {candidate.email && <span className="inline-flex items-center gap-1.5"><Mail size={14} aria-hidden="true" />{candidate.email}</span>}
              {candidate.phone && <span className="inline-flex items-center gap-1.5"><Phone size={14} aria-hidden="true" />{candidate.phone}</span>}
              {candidate.location && <span className="inline-flex items-center gap-1.5"><MapPin size={14} aria-hidden="true" />{candidate.location}</span>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to={base} className="action-btn"><ArrowUpRight size={13} aria-hidden="true" />Candidate details</Link>
            <Link to={`${base}/ai-analysis`} className="action-btn action-btn-accent"><Sparkles size={13} aria-hidden="true" />AI CV Analysis</Link>
            <Link to={`${base}#hr-review`} className="action-btn"><ClipboardCheck size={13} aria-hidden="true" />HR Review</Link>
            <Button size="sm" icon={Pencil} onClick={onEdit}>Edit profile</Button>
          </div>
        </div>
      </section>

      <section className={panel} aria-label="Profile summary">
        <h3 className="mb-2 text-sm font-bold text-slate-800">Summary</h3>
        <p className={`text-sm leading-6 ${summary ? "text-slate-700" : "text-slate-500"}`}>{summary || "No profile summary is available."}</p>
      </section>

      <section className={panel} aria-label="Profile details">
        <h3 className="mb-4 text-sm font-bold text-slate-800">Profile details</h3>
        <div className="grid gap-6 lg:grid-cols-3">
          {PROFILE_GROUPS.map((group) => (
            <div key={group.title}>
              <p className="mb-3 text-[11px] font-bold uppercase tracking-wider text-slate-500">{group.title}</p>
              <dl className="space-y-3">
                {group.fields.map(([key, label]) => (
                  <div key={key}>
                    <dt className="text-xs font-semibold text-slate-500">{label}</dt>
                    <dd className={`mt-0.5 break-words text-sm ${candidate[key] ? "text-slate-800" : "text-slate-500"}`}>{candidate[key] || "Not provided"}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </section>

      <section className={panel} aria-label="CVs">
        <h3 className="mb-3 text-sm font-bold text-slate-800">CVs</h3>
        {children}
      </section>
    </div>
  );
}
