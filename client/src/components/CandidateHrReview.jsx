// HR Review, on the candidate's own page: for each job application, the CV, what the AI review
// says, HR's status (the decision, saved with a button) and whether it can be booked for an
// interview. AI results are shown for reference and never change the status.
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { BriefcaseBusiness, CalendarCheck2, CalendarDays, CheckCircle2, ClipboardCheck, Download, Eye, Save, Sparkles, XCircle } from "lucide-react";
import { getCandidateHrReview, getRecruitmentAttachmentUrl, releaseForScheduling, requestCandidateAnalysis } from "../api/recruitmentApi";
import { decideApplication } from "../utils/applicationDecision";
import { statusConsequence, statusOptions } from "../utils/applicationStatus";
import { errorMessage } from "../utils/friendlyMessage";
import { noticeStatusLabel } from "../utils/recruitmentNotices";
import { statusChip } from "../utils/statusStyles";
import { toast } from "../utils/toast";
import Button from "./ui/Button";
import AckResponsePanel from "./AckResponsePanel";
import { Loading } from "./ui/Loader";
import { formatDate, formatDateTime } from "../utils/userTime.js";

const day = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? formatDate(value, { day: "numeric", month: "short", year: "numeric" }) : "";
};
const moment = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? formatDateTime(date, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";
};
const heading = "mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500";

const lastDecision = (row) => {
  if (row.statusUpdatedAt) return `Last updated ${moment(row.statusUpdatedAt)} by ${row.statusUpdatedBy || "HR"}`;
  return row.status === "Pending" ? "Not decided yet" : "Set before changes were recorded";
};

const CvBlock = ({ row, candidateId }) => {
  const [downloading, setDownloading] = useState(false);
  const download = async () => {
    setDownloading(true);
    // Opened before waiting for the link, so the browser does not block it.
    const opened = window.open("", "_blank");
    if (opened) opened.opener = null;
    try {
      const response = await getRecruitmentAttachmentUrl(row.cv.attachmentId, "download");
      if (opened) opened.location.href = response.data.data.url;
      else window.location.assign(response.data.data.url);
    } catch (error) {
      opened?.close();
      toast.error(errorMessage(error, "The CV could not be downloaded. Please try again."));
    } finally { setDownloading(false); }
  };
  return (
    <div>
      <h5 className={heading}>CV / resume</h5>
      {row.cv ? (
        <>
          <div className="flex flex-wrap gap-2">
            <Link to={`/recruitment/resumes/${encodeURIComponent(row.cv.attachmentId)}`} className="action-btn"><Eye size={13} aria-hidden="true" />Preview CV</Link>
            <button type="button" className="action-btn" onClick={download} disabled={downloading}><Download size={13} aria-hidden="true" />{downloading ? "Preparing…" : "Download CV"}</button>
          </div>
          {!row.cv.forThisApplication && <p className="mt-1 text-xs text-slate-500">This is the newest CV on file; none was sent for this job in particular.</p>}
        </>
      ) : (
        <p className="text-sm text-slate-500">No CV on file. <Link to={`/recruitment/candidates/${encodeURIComponent(candidateId)}/cv-review`} className="font-semibold text-teal-700 hover:underline">Add one</Link></p>
      )}
    </div>
  );
};

const AiBlock = ({ row, candidateId, busy, onRun }) => (
  <div>
    <h5 className={heading}>AI CV review</h5>
    <p className="flex flex-wrap items-center gap-2 text-sm text-slate-700" data-testid="hr-ai-status">
      <Sparkles size={14} className="text-purple-700" aria-hidden="true" />
      <span className="font-semibold">{row.ai ? row.ai.status : "Not run yet"}</span>
      {typeof row.ai?.score === "number" && <span>{row.ai.score}/100 for this job</span>}
      {row.ai?.recommendation && <span className="rounded-full px-2 py-0.5 text-xs font-semibold chip-slate">AI suggests: {row.ai.recommendation}</span>}
    </p>
    {row.ai?.summary && <p className="mt-1.5 text-sm leading-6 text-slate-600">{row.ai.summary}</p>}
    <div className="mt-2 flex flex-wrap gap-2">
      <Link to={`/recruitment/candidates/${encodeURIComponent(candidateId)}/ai-analysis`} className="action-btn">Full AI analysis</Link>
      {row.ai?.status !== "Completed" && <Button size="sm" variant="secondary" loading={busy} onClick={() => onRun(row)}>Run AI review for this job</Button>}
    </div>
    <p className="mt-1.5 text-xs text-slate-500">For reference only: AI results never change the status.</p>
  </div>
);

const Scheduling = ({ row, busy, onRelease }) => (
  <div data-testid="hr-scheduling">
    <h5 className={heading}>Automatic interview scheduling</h5>
    {row.scheduling.eligible ? (
      <p className="flex items-start gap-2 text-sm font-semibold text-emerald-700"><CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" />Eligible: this application can be booked.</p>
    ) : (
      <>
      <p className="mb-1.5 text-sm text-slate-700">{row.scheduling.reasons.some((reason) => reason.code === "waiting_hr")
        ? "This candidate is not eligible for automatic interview scheduling because the HR review is incomplete."
        : "This candidate is not eligible for automatic interview scheduling yet:"}</p>
      <ul className="space-y-1.5">
        {row.scheduling.reasons.map((reason) => (
          <li key={reason.code} data-testid="hr-reason" className="flex flex-wrap items-start justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
            <span className="flex min-w-0 flex-1 items-start gap-2">
              <XCircle size={15} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
              <span className="min-w-0"><span className="block text-sm font-semibold text-slate-800">{reason.label}</span><span className="block text-xs text-slate-600">{reason.detail}</span></span>
            </span>
            {reason.code === "has_interview" && <Link to="/recruitment/schedule-manage/all-interviews" className="action-btn">All interviews</Link>}
            {reason.code === "needs_hr" && <button type="button" className="action-btn" disabled={busy} onClick={() => onRelease(row)}>Schedule again</button>}
            {reason.code === "no_email" && <Link to={`/recruitment/candidates/${encodeURIComponent(row.candidateId)}/profile`} className="action-btn">Edit profile</Link>}
          </li>
        ))}
      </ul>
      </>
    )}
  </div>
);

const Application = ({ row, candidate, record, disabled, onChanged, onAcknowledge }) => {
  const [choice, setChoice] = useState(row.status);
  const [busy, setBusy] = useState("");
  const changed = choice !== row.status;
  const name = candidate.name || candidate.email || "Candidate";
  const title = row.jobTitle || "Deleted job";
  const acknowledgement = record ? noticeStatusLabel(record.acknowledgement) : null;

  const act = async (kind, work) => {
    if (busy) return;
    setBusy(kind);
    try { await work(); } finally { setBusy(""); }
  };
  const save = () => act("save", async () => {
    const outcome = await decideApplication({ application: { id: row.applicationId, status: row.status }, status: choice, who: name, confirm: false });
    if (outcome !== "cancelled") await onChanged();
  });
  const runAi = () => act("ai", async () => {
    try {
      const result = (await requestCandidateAnalysis(candidate.id, row.applicationId)).data.data;
      if (result?.status === "Completed") toast.success("The AI review is complete. The status was not changed.");
      else toast.warn(result?.errorMessage || "The AI review is not finished yet.");
    } catch (error) {
      toast.error(errorMessage(error, "The AI review could not be run. Please try again."));
    }
    await onChanged();
  });
  const release = () => act("release", async () => {
    try { await releaseForScheduling(row.applicationId); toast.success("Back in the scheduling queue."); }
    catch (error) { toast.error(errorMessage(error, "That could not be done. Please try again.")); }
    await onChanged();
  });

  return (
    <article className="rounded-2xl border border-slate-200 p-4" data-testid="hr-review-application" aria-label={`HR review for ${title}`}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="flex items-center gap-1.5 font-bold text-slate-800">
            <BriefcaseBusiness size={15} className="shrink-0 text-slate-400" aria-hidden="true" />
            {row.jobId ? <Link to={`/recruitment/jobs/${encodeURIComponent(row.jobId)}`} className="break-words hover:text-teal-700">{title}</Link> : title}
          </h4>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-slate-500">
            {day(row.appliedAt) && <span className="inline-flex items-center gap-1"><CalendarDays size={12} aria-hidden="true" />Applied {day(row.appliedAt)}</span>}
            {row.source && <span>Source: {row.source}</span>}
          </p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${statusChip(row.status)}`} data-testid="hr-status">{row.status}</span>
      </header>

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <CvBlock row={row} candidateId={candidate.id} />
        <AiBlock row={row} candidateId={candidate.id} busy={busy === "ai"} onRun={runAi} />
      </div>

      <div className="mt-4 rounded-xl border border-teal-200 p-3">
        <h5 className={heading}>HR decision</h5>
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-xs font-semibold text-slate-600">Application status
            <select value={choice} onChange={(event) => setChoice(event.target.value)} disabled={disabled || busy === "save"} className="mt-1 block min-w-44 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800">
              {statusOptions(row.status).map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <Button icon={Save} onClick={save} loading={busy === "save"} disabled={!changed || disabled}>Save HR review</Button>
          <p className="text-xs text-slate-500" data-testid="hr-updated">{lastDecision(row)}</p>
        </div>
        {changed && <p className="mt-2 text-xs text-amber-800" role="status">Not saved yet. {statusConsequence(choice)}</p>}
        {row.statusHistory.length > 0 && (
          <details className="mt-2 text-xs text-slate-600">
            <summary className="cursor-pointer font-semibold">Status history ({row.statusHistory.length})</summary>
            <ul className="mt-1 space-y-1 pl-4">
              {row.statusHistory.map((entry) => <li key={entry.at}>{moment(entry.at)}: {entry.from} → {entry.to} by {entry.byName || "HR"}</li>)}
            </ul>
          </details>
        )}
      </div>

      <div className="mt-4"><Scheduling row={{ ...row, candidateId: candidate.id }} busy={Boolean(busy)} onRelease={release} /></div>

      {record?.acknowledgement?.status === "Needs configuration" && (
        <p className="mt-3 text-xs text-amber-800" role="status">
          <Link to="/recruitment/conversations/email-templates" className="font-semibold underline">Complete the department questions</Link>, then send the acknowledgement.
        </p>
      )}
      {record?.acknowledgement?.mode === "department_questions" && ["Sent", "Simulated"].includes(record.acknowledgement.status) && (
        <AckResponsePanel applicationId={row.applicationId} disabled={disabled} />
      )}

      {acknowledgement && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600" data-testid="acknowledgement-status">
          <span>Acknowledgement email: <strong>{acknowledgement.label}</strong>{acknowledgement.detail && ` · ${acknowledgement.detail}`}</span>
          {acknowledgement.canSend && <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onAcknowledge(record)}>{record.acknowledgement ? "Send now" : "Send acknowledgement"}</Button>}
        </div>
      )}
    </article>
  );
};

/** `applications` are the page's own records: when one changes, the review is read again. */
export default function CandidateHrReview({ candidateId, applications = [], disabled = false, onSaved, onAcknowledge }) {
  const [state, setState] = useState({ key: "", data: null, error: "" });
  const [refresh, setRefresh] = useState(0);
  const section = useRef(null);
  const { hash } = useLocation();
  const signature = applications.map((row) => `${row.id}:${row.status}:${row.updatedAt || ""}`).sort().join("|");
  const key = `${candidateId}|${signature}|${refresh}`;

  useEffect(() => {
    let current = true;
    getCandidateHrReview(candidateId)
      .then((response) => {
        const data = response.data?.data;
        if (!Array.isArray(data?.applications)) throw new Error("");
        if (current) setState({ key, data, error: "" });
      })
      .catch((error) => { if (current) setState((previous) => ({ key, data: previous.data, error: errorMessage(error, "The HR review could not be loaded. Please try again.") })); });
    return () => { current = false; };
  }, [candidateId, key]);

  const loaded = Boolean(state.data);
  useEffect(() => { if (loaded && hash === "#hr-review") section.current?.scrollIntoView({ block: "start" }); }, [loaded, hash]);

  const changed = useCallback(async () => {
    setRefresh((count) => count + 1);
    await onSaved?.();
  }, [onSaved]);

  const data = state.data;
  return (
    <section ref={section} id="hr-review" aria-label="HR Review" className="scroll-mt-24 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-base font-bold text-slate-800"><ClipboardCheck size={18} className="text-teal-700" aria-hidden="true" />HR Review</h3>
          <p className="mt-0.5 text-xs text-slate-500">Check the CV, then choose and save the status of each application. Your choice is the decision.</p>
        </div>
        <Link to="/recruitment/schedule-manage/schedule-interview" className="action-btn"><CalendarCheck2 size={13} aria-hidden="true" />Interview scheduling</Link>
      </div>
      {state.error && <p role="alert" className="alert alert-error mb-3 flex flex-wrap items-center justify-between gap-2">{state.error}<Button size="sm" variant="secondary" onClick={() => setRefresh((count) => count + 1)}>Try again</Button></p>}
      {!data && !state.error && <Loading variant="rows" label="Loading the HR review…" />}
      {data && (
        <div className="space-y-4">
          {data.applications.map((row) => (
            <Application key={`${row.applicationId}:${row.status}`} row={row} candidate={data.candidate} record={applications.find((item) => item.id === row.applicationId)} disabled={disabled} onChanged={changed} onAcknowledge={onAcknowledge} />
          ))}
          {!data.applications.length && (
            <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">This candidate has no job application yet, so there is no status to set. <Link to={`/recruitment/candidates/${encodeURIComponent(candidateId)}/cv-review`} className="font-semibold text-teal-700 hover:underline">Assign a job</Link></p>
          )}
        </div>
      )}
    </section>
  );
}
