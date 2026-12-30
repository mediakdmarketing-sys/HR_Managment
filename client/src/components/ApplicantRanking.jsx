import { Fragment, useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Mail, Trophy } from "lucide-react";
import { getApplicantRanking, getCommunicationStatus, getRecruitmentRows } from "../api/recruitmentApi";
import {
  interviewEmailLabel, selectedLabel, shortlistedIds, toggleId, TOP_OPTIONS, topRankedIds,
} from "../utils/applicantRanking";
import InterviewEmailComposer from "./InterviewEmailComposer";
import Button from "./ui/Button";
import StatusBadge from "./ui/StatusBadge";
import Pagination from "./ui/Pagination";
import { usePagination } from "../utils/usePagination";
import { Loading } from "./ui/Loader";
import { formatDateTime } from "../utils/userTime.js";

const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const EMAIL_TONES = { "Not sent": "slate", Draft: "amber", Sent: "green", Delivered: "green", Replied: "teal", Failed: "red", Simulated: "slate", "Not configured": "slate" };

const sentTime = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : formatDateTime(date, { dateStyle: "medium", timeStyle: "short" });
};

const RankingRow = ({ row, checked, onToggle }) => {
  const label = interviewEmailLabel(row.interviewEmail);
  return (
    <tr data-testid="ranking-row" className={checked ? "bg-teal-50/40" : ""}>
      <td className="px-3 py-2">
        <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Select ${row.name || row.email || "candidate"}`} />
      </td>
      <td className="px-3 py-2 font-semibold text-slate-700">{row.rank ?? "—"}</td>
      <td className="px-3 py-2">
        <Link to={`/recruitment/candidates/${encodeURIComponent(row.candidateId)}`} className="font-semibold text-teal-700 hover:underline">{row.name || "Name not confirmed"}</Link>
      </td>
      <td className="px-3 py-2">{row.score === null ? <span className="text-xs text-slate-500">{row.analysisStatus === "Not analysed" ? "Not analysed" : `Analysis ${row.analysisStatus.toLowerCase()}`}</span> : <span className="font-semibold text-slate-800">{row.score}%</span>}</td>
      <td className="px-3 py-2 text-xs text-slate-600">{row.email || "no email"}{row.email && !row.hasValidEmail && <span className="block text-amber-700">invalid address</span>}</td>
      <td className="px-3 py-2"><StatusBadge tone="slate">{row.applicationStatus}</StatusBadge></td>
      <td className="px-3 py-2"><StatusBadge tone={EMAIL_TONES[label] || "slate"}>{label}</StatusBadge>{row.interviewEmail?.reason && label === "Failed" && <span className="block text-[11px] text-slate-500">{row.interviewEmail.reason}</span>}{row.interviewEmail?.sentAt && <span className="block text-[11px] text-slate-500" data-testid="interview-email-sent-at">Sent {sentTime(row.interviewEmail.sentAt)}</span>}</td>
    </tr>
  );
};

/**
 * Applicants for one job, ranked by their real AI score (PDF §4). Applicants without a
 * completed analysis are listed below the ranked ones without a rank or a score. HR selects
 * candidates (Top N, all shortlisted, or one by one) and sends the interview email.
 */
const ApplicantRanking = () => {
  const [params, setParams] = useSearchParams();
  const jobId = params.get("jobId") || "";
  const [jobs, setJobs] = useState([]);
  const [status, setStatus] = useState(null);
  const [jobsError, setJobsError] = useState("");
  // The ranking result for one job and refresh: { key, data, error }. Loading is derived.
  const [result, setResult] = useState({ key: "", data: null, error: "" });
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState([]);
  const [composer, setComposer] = useState(false);

  useEffect(() => {
    let current = true;
    Promise.all([
      getRecruitmentRows("recruitmentJobs"),
      getCommunicationStatus().catch(() => ({ data: { data: null } })),
    ]).then(([jobRows, communication]) => {
      if (!current) return;
      setJobs(jobRows.data.data || []);
      setStatus(communication.data.data);
    }).catch((error) => { if (current) setJobsError(errorOf(error, "Jobs could not be loaded.")); });
    return () => { current = false; };
  }, []);

  const requestKey = jobId ? `${jobId}:${refresh}` : "";
  useEffect(() => {
    if (!requestKey) return undefined;
    let current = true;
    getApplicantRanking(jobId)
      .then((response) => {
        if (!current) return;
        const data = response.data?.data;
        // An unexpected response is an error, never a crash.
        if (!data?.job || !Array.isArray(data.applicants)) setResult({ key: requestKey, data: null, error: "The ranking could not be loaded." });
        else setResult({ key: requestKey, data, error: "" });
      })
      .catch((error) => { if (current) setResult({ key: requestKey, data: null, error: errorOf(error, "The ranking could not be loaded.") }); });
    return () => { current = false; };
  }, [jobId, requestKey]);
  const reload = useCallback(() => setRefresh((count) => count + 1), []);
  const chooseJob = (value) => { setSelected([]); setParams(value ? { jobId: value } : {}); };

  // Keep showing the previous result for the same job while a refresh loads.
  const sameJob = result.key.split(":")[0] === jobId;
  const state = {
    loading: Boolean(requestKey) && result.key !== requestKey,
    data: jobId && sameJob ? result.data : null,
    error: jobsError || (jobId && sameJob ? result.error : ""),
  };

  const applicants = state.data?.applicants || [];
  const ranked = applicants.filter((row) => row.rank !== null);
  const unranked = applicants.filter((row) => row.rank === null);
  // Ranked first, then the rest. The selection is by candidate, so it spans pages.
  const pagination = usePagination([...ranked, ...unranked], { resetKey: jobId, storageKey: "ranking", defaultSize: 25 });
  const allSelected = applicants.length > 0 && applicants.every((row) => selected.includes(row.candidateId));

  const whatsappReason = status?.whatsapp?.configured
    ? "WhatsApp is only used for interview reminders to candidates who gave consent; bulk WhatsApp messages are not available."
    : "WhatsApp is not configured.";

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block min-w-64"><span className="mb-1 block text-xs font-semibold text-slate-500">Job</span>
            <select value={jobId} onChange={(event) => chooseJob(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
              <option value="">Choose a job</option>
              {jobs.map((job) => <option key={job.id} value={job.id}>{job.title}</option>)}
            </select>
          </label>
          <p className="text-xs text-slate-500">Ranked by the AI score from each applicant's CV analysis. Applicants without a completed analysis are listed separately and have no rank.</p>
        </div>
      </section>

      {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      {state.loading && !state.data && <Loading variant="rows" label="Loading applicants…" />}

      {state.data && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Applicant ranking">
          <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-slate-800"><Trophy size={17} className="text-teal-700" /> {state.data.job.title}: {applicants.length} applicant{applicants.length === 1 ? "" : "s"}</h2>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-500">Select:</span>
            {TOP_OPTIONS.map((count) => (
              <Button key={count} size="sm" variant="secondary" onClick={() => setSelected(topRankedIds(applicants, count))} disabled={!ranked.length}>Top {count}</Button>
            ))}
            <Button size="sm" variant="secondary" onClick={() => setSelected(shortlistedIds(applicants))}>All shortlisted</Button>
            <Button size="sm" variant="secondary" onClick={() => setSelected([])} disabled={!selected.length}>Clear</Button>
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 p-3">
            <strong className="mr-auto text-sm text-slate-800" data-testid="selected-count">{selectedLabel(selected.length)}</strong>
            <span title={whatsappReason}><Button size="sm" variant="secondary" disabled aria-label={`Send WhatsApp (${whatsappReason})`}>Send WhatsApp</Button></span>
            <Button size="sm" icon={Mail} onClick={() => setComposer(true)} disabled={!selected.length}>Send Interview Email</Button>
          </div>
          <p className="mb-3 text-[11px] text-slate-500" data-testid="whatsapp-note">WhatsApp: {whatsappReason}</p>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-2"><input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? [] : applicants.map((row) => row.candidateId))} aria-label="Select all applicants" /></th>
                  <th className="px-3 py-2">Rank</th><th className="px-3 py-2">Candidate</th><th className="px-3 py-2">AI score</th>
                  <th className="px-3 py-2">Email</th><th className="px-3 py-2">Application status</th><th className="px-3 py-2">Interview email</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagination.pageItems.map((row, index) => (
                  <Fragment key={row.candidateId}>
                    {row.rank === null && (index === 0 || pagination.pageItems[index - 1].rank !== null) && (
                      <tr><td colSpan={7} className="bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-500">Not ranked: no completed AI analysis ({unranked.length})</td></tr>
                    )}
                    <RankingRow row={row} checked={selected.includes(row.candidateId)} onToggle={() => setSelected((ids) => toggleId(ids, row.candidateId))} />
                  </Fragment>
                ))}
                {!applicants.length && <tr><td colSpan={7} className="px-3 py-4 text-sm text-slate-500">No applications for this job yet.</td></tr>}
              </tbody>
            </table>
          </div>
          <Pagination pagination={pagination} noun="applicants" className="!px-0 !pb-0" />
        </section>
      )}

      {composer && state.data && (
        <InterviewEmailComposer
          job={state.data.job}
          candidateIds={selected}
          status={status}
          onClose={() => setComposer(false)}
          onSent={() => setTimeout(reload, 1500)}
        />
      )}
    </div>
  );
};

export default ApplicantRanking;
