import { isSunday } from "../utils/attendanceMonth";
import { useEffect, useMemo, useState } from "react";
import { CalendarDays, CheckCircle2, Search, Users, XCircle } from "lucide-react";
import { getAutoScheduleSettings, getEligibleInterviewCandidates, getRecruitmentStatus, getRecruitmentTemplates, scheduleInterviews } from "../api/recruitmentApi";
import {
  browserTimeZone,
  CHOOSE_APPLICATION,
  defaultApplicationFor,
  filterEligibleCandidates,
  INTERVIEW_MODES,
  INTERVIEW_PLATFORMS,
  localDateTimeToIso,
  locationLabelFor,
  meetingLinkMessage,
  platformLinkHint,
} from "../utils/recruitmentNotices";
import { confirmAction } from "../utils/confirm";
import { Loading } from "./ui/Loader";

const inputClass = "w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm";
const labelClass = "mb-1 block text-xs font-semibold text-slate-500";

// Schedules one interview slot for one or more eligible candidates (anyone not Rejected or
// Hired) and, if chosen, emails each of them an invitation.
const InterviewScheduler = ({ onScheduled }) => {
  const [data, setData] = useState({ loaded: false, candidates: [], error: "", status: null });
  const [reloadCount, setReloadCount] = useState(0);
  const [search, setSearch] = useState("");
  const [jobFilter, setJobFilter] = useState("");
  const [selected, setSelected] = useState({}); // candidateId -> applicationId ("" for none)
  const [form, setForm] = useState({
    title: "", date: "", time: "", durationMinutes: "45", mode: "Online", platform: "Zoom", location: "", instructions: "",
    sendInvitation: true, simulateOnly: false,
  });
  const [submitting, setSubmitting] = useState(false);
  const [results, setResults] = useState(null);
  const [formError, setFormError] = useState("");
  const [savedLinks, setSavedLinks] = useState([]);

  // The links saved under Interview Scheduling Settings; the form still works without them.
  useEffect(() => {
    let current = true;
    getAutoScheduleSettings()
      .then((response) => {
        const links = response.data?.data?.links;
        if (current && Array.isArray(links)) setSavedLinks(links.filter((link) => link.enabled && !link.problem));
      })
      .catch(() => {});
    return () => { current = false; };
  }, []);
  const linksFor = savedLinks.filter((link) => link.platform === form.platform);
  // A saved link of one platform is not carried over to another.
  const choosePlatform = (event) => {
    const platform = event.target.value;
    setForm((value) => ({ ...value, platform, location: savedLinks.some((link) => link.url === value.location && link.platform !== platform) ? "" : value.location }));
  };

  // The invitation template's "Invite by default" switch sets the initial checkbox.
  useEffect(() => {
    let current = true;
    getRecruitmentTemplates()
      .then((response) => {
        const invitation = (response.data.data || []).find((template) => template.kind === "interview_invitation");
        if (current && invitation) setForm((value) => ({ ...value, sendInvitation: invitation.enabled }));
      })
      .catch(() => {});
    return () => { current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    Promise.all([getEligibleInterviewCandidates(), getRecruitmentStatus().catch(() => null)])
      .then(([candidatesResponse, statusResponse]) => {
        if (current) {
          setData({ loaded: true, candidates: candidatesResponse.data.data || [], error: "", status: statusResponse?.data?.data || null });
        }
      })
      .catch((error) => {
        if (current) setData({ loaded: true, candidates: [], error: error.response?.data?.message || "Candidates could not be loaded.", status: null });
      });
    return () => { current = false; };
  }, [reloadCount]);

  const jobs = useMemo(() => {
    const map = new Map();
    data.candidates.forEach((candidate) => candidate.applications.forEach((application) => map.set(application.jobId, application.jobTitle)));
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [data.candidates]);
  const visible = filterEligibleCandidates(data.candidates, { search, jobId: jobFilter });
  const selectedIds = Object.keys(selected);
  const set = (key) => (event) => setForm((current) => ({
    ...current,
    [key]: event.target.type === "checkbox" ? event.target.checked : event.target.value,
  }));

  const toggle = (candidate) => setSelected((current) => {
    const next = { ...current };
    if (candidate.candidateId in next) delete next[candidate.candidateId];
    else next[candidate.candidateId] = defaultApplicationFor(candidate, jobFilter);
    return next;
  });
  const allVisibleSelected = visible.length > 0 && visible.every((candidate) => candidate.candidateId in selected);
  const toggleAllVisible = () => setSelected((current) => {
    const next = { ...current };
    visible.forEach((candidate) => {
      if (allVisibleSelected) delete next[candidate.candidateId];
      else if (!(candidate.candidateId in next)) next[candidate.candidateId] = defaultApplicationFor(candidate, jobFilter);
    });
    return next;
  });

  const browserZone = browserTimeZone();
  const serverZone = data.status?.timezone;
  const smtpReady = data.status ? data.status.email : true;

  const nameOf = (candidateId) => data.candidates.find((candidate) => candidate.candidateId === candidateId)?.name || "Candidate";

  const submit = async (event) => {
    event.preventDefault();
    setFormError("");
    const scheduledAt = localDateTimeToIso(form.date, form.time);
    if (!selectedIds.length) return setFormError("Select at least one candidate.");
    const unchosen = selectedIds.filter((candidateId) => selected[candidateId] === CHOOSE_APPLICATION);
    if (unchosen.length) return setFormError(`Choose which application the interview is for: ${unchosen.map(nameOf).join(", ")}.`);
    if (!scheduledAt) return setFormError("Enter the interview date and time.");
    if (Date.parse(scheduledAt) < Date.now()) return setFormError("The interview time is in the past.");
    if (form.sendInvitation && !form.location.trim()) {
      return setFormError(`Enter the ${locationLabelFor(form.mode, form.platform).toLowerCase()}: an invitation is never sent without it.`);
    }
    if (form.mode === "Online" && !INTERVIEW_PLATFORMS.includes(form.platform)) return setFormError("Choose the interview platform.");
    if (form.mode === "Online" && form.location.trim()) {
      const linkProblem = meetingLinkMessage(form.platform, form.location);
      if (linkProblem) return setFormError(linkProblem);
    }
    // Sunday is a holiday for automatic scheduling; a manual booking is still allowed but must be deliberate (QA B-16).
    if (isSunday(form.date) && !(await confirmAction("Sunday is a holiday: automatic scheduling never uses it.", { title: "Book this interview on a Sunday?", confirmLabel: "Book on Sunday" }))) return;
    const sending = form.sendInvitation && !form.simulateOnly;
    if (sending && !(await confirmAction("This emails real people.", { title: `Schedule and email an interview invitation to ${selectedIds.length} candidate(s)?`, confirmLabel: "Schedule and send" }))) return;
    setSubmitting(true);
    try {
      const response = await scheduleInterviews({
        candidates: selectedIds.map((candidateId) => ({ candidateId, applicationId: selected[candidateId] || null })),
        title: form.title.trim() || null,
        scheduledAt,
        durationMinutes: Number(form.durationMinutes) || null,
        mode: form.mode,
        platform: form.mode === "Online" ? form.platform : null,
        location: form.location.trim() || null,
        instructions: form.instructions.trim() || null,
        sendInvitation: form.sendInvitation,
        dryRun: form.sendInvitation && form.simulateOnly,
      });
      setResults(response.data.data);
    } catch (error) {
      if (Array.isArray(error.response?.data?.data)) setResults(error.response.data.data);
      else setFormError(error.response?.data?.message || "The interviews could not be scheduled.");
    } finally {
      setSubmitting(false);
      setSelected({});
      setReloadCount((count) => count + 1);
      onScheduled?.();
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Eligible candidates">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-800"><Users size={18} className="text-teal-700" /> Candidates</h2>
          <span className="text-xs text-slate-500" data-testid="eligible-count">
            {data.loaded ? `${visible.length} of ${data.candidates.length} eligible · ${selectedIds.length} selected` : "Loading…"}
          </span>
        </div>
        {!data.loaded && <Loading variant="rows" label="Loading candidates…" />}
        <div className="mb-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <label className="relative block">
            <span className="sr-only">Search candidates</span>
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, email or job" className={`${inputClass} pl-9`} />
          </label>
          <label>
            <span className="sr-only">Filter by job</span>
            <select value={jobFilter} onChange={(event) => setJobFilter(event.target.value)} className={inputClass}>
              <option value="">All jobs</option>
              {jobs.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
            </select>
          </label>
        </div>
        {data.error && <p role="alert" className="text-sm text-red-700">{data.error}</p>}
        {data.loaded && !data.error && !data.candidates.length && (
          <p className="text-sm text-slate-500">No eligible candidates. Candidates appear here once they apply (those whose applications are all rejected are not listed).</p>
        )}
        {visible.length > 0 && (
          <label className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-600">
            <input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} /> Select all shown
          </label>
        )}
        <ul className="max-h-[480px] space-y-2 overflow-y-auto pr-1">
          {visible.map((candidate) => {
            const checked = candidate.candidateId in selected;
            return (
              <li key={candidate.candidateId} data-testid="eligible-candidate" className={`rounded-xl border p-3 ${checked ? "border-teal-300 bg-teal-50" : "border-slate-200"}`}>
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="checkbox" checked={checked} onChange={() => toggle(candidate)} className="mt-1" aria-label={`Select ${candidate.name}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-slate-800">{candidate.name}</span>
                    <span className="block truncate text-xs text-slate-500">{candidate.email || "No email address"} · {candidate.status}</span>
                    {candidate.upcomingInterviews > 0 && (
                      <span className="mt-1 inline-block rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                        {candidate.upcomingInterviews} upcoming interview{candidate.upcomingInterviews === 1 ? "" : "s"}
                      </span>
                    )}
                  </span>
                </label>
                {checked && (
                  candidate.applications.length ? (
                    <label className="mt-2 block pl-7 text-xs text-slate-600">For application
                      <select
                        value={selected[candidate.candidateId]}
                        onChange={(event) => setSelected((current) => ({ ...current, [candidate.candidateId]: event.target.value }))}
                        className="ml-2 rounded-lg border border-slate-200 px-2 py-1 text-slate-700"
                      >
                        {selected[candidate.candidateId] === CHOOSE_APPLICATION && <option value={CHOOSE_APPLICATION} disabled>Choose the application…</option>}
                        {candidate.applications.map((application) => (
                          <option key={application.applicationId} value={application.applicationId} disabled={application.jobMissing}>{application.jobMissing ? "Deleted job" : application.jobTitle} ({application.status}){application.jobMissing ? " · cannot be used" : ""}</option>
                        ))}
                        <option value="">No specific job</option>
                      </select>
                    </label>
                  ) : <p className="mt-2 pl-7 text-xs text-amber-800">No application on file: the interview can be scheduled, but no invitation is sent because it needs the job title.</p>
                )}
                {!checked && candidate.applications.length > 0 && (
                  <p className="mt-1 pl-7 text-xs text-slate-500">{candidate.applications.map((application) => application.jobTitle).join(", ")}</p>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <form onSubmit={submit} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Interview details">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-800"><CalendarDays size={18} className="text-teal-700" /> Interview details</h2>
        <label className="block"><span className={labelClass}>Title (optional)</span>
          <input value={form.title} onChange={set("title")} placeholder="Defaults to “Interview: name — job”" className={inputClass} />
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block"><span className={labelClass}>Date</span><input type="date" required value={form.date} onChange={set("date")} className={inputClass} />{form.date && isSunday(form.date) && <span role="status" className="mt-1 block text-xs text-amber-800" data-testid="sunday-warning">This is a Sunday, a holiday. Automatic scheduling never books Sundays.</span>}</label>
          <label className="block"><span className={labelClass}>Time</span><input type="time" required value={form.time} onChange={set("time")} className={inputClass} /></label>
          <label className="block"><span className={labelClass}>Duration</span>
            <select value={form.durationMinutes} onChange={set("durationMinutes")} className={inputClass}>
              {[15, 30, 45, 60, 90, 120].map((minutes) => <option key={minutes} value={minutes}>{minutes} minutes</option>)}
            </select>
          </label>
        </div>
        <p className="text-xs text-slate-500">
          Times are entered in your selected time zone ({browserZone}).
          {serverZone && serverZone !== browserZone && ` Invitation emails show the time in ${serverZone}.`}
        </p>
        <div className={`grid gap-3 ${form.mode === "Online" ? "sm:grid-cols-[auto_auto_minmax(0,1fr)]" : "sm:grid-cols-[auto_minmax(0,1fr)]"}`}>
          <label className="block"><span className={labelClass}>Mode</span>
            <select value={form.mode} onChange={set("mode")} className={inputClass}>
              {INTERVIEW_MODES.map((mode) => <option key={mode}>{mode}</option>)}
            </select>
          </label>
          {form.mode === "Online" && (
            <label className="block"><span className={labelClass}>Platform</span>
              <select value={form.platform} onChange={choosePlatform} aria-label="Interview platform" className={inputClass}>
                {INTERVIEW_PLATFORMS.map((platform) => <option key={platform}>{platform}</option>)}
              </select>
            </label>
          )}
          {form.mode === "Online" && linksFor.length > 0 && (
            <label className="block"><span className={labelClass}>Use a saved link</span>
              <select value={linksFor.some((link) => link.url === form.location) ? form.location : ""} onChange={set("location")} className={inputClass}>
                <option value="">Type a link</option>
                {linksFor.map((link) => <option key={link.id} value={link.url}>{link.label || link.url}</option>)}
              </select>
            </label>
          )}
          <label className="block"><span className={labelClass}>{locationLabelFor(form.mode, form.platform)}</span>
            <input value={form.location} onChange={set("location")} maxLength={500} placeholder={form.mode === "Online" ? platformLinkHint(form.platform) : ""} className={inputClass} />
          </label>
        </div>
        <label className="block"><span className={labelClass}>Instructions for the candidate</span>
          <textarea value={form.instructions} onChange={set("instructions")} rows={3} maxLength={2000} placeholder="What to prepare or bring, who they will meet…" className={inputClass} />
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={form.sendInvitation} onChange={set("sendInvitation")} /> Email an invitation to each candidate
        </label>
        {form.sendInvitation && (
          <label className="flex items-center gap-2 pl-6 text-xs text-slate-600">
            <input type="checkbox" checked={form.simulateOnly} onChange={set("simulateOnly")} /> Test only: record invitations as simulated, do not send
          </label>
        )}
        {form.sendInvitation && !form.simulateOnly && !smtpReady && (
          <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">Email delivery is not configured, so invitations cannot be sent. Set up SMTP in Email Settings or turn off the invitation.</p>
        )}
        {formError && <p role="alert" className="text-sm text-red-700">{formError}</p>}
        <button type="submit" disabled={submitting || !selectedIds.length} className="rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
          {submitting ? "Scheduling…" : `Schedule ${selectedIds.length || ""} interview${selectedIds.length === 1 ? "" : "s"}`.replace("  ", " ")}
        </button>

        {results && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3" aria-live="polite" data-testid="schedule-results">
            <p className="mb-2 text-sm font-semibold text-slate-700">Result</p>
            <ul className="space-y-1 text-sm">
              {results.map((result) => (
                <li key={result.candidateId} className="flex items-start gap-2">
                  {result.created ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-700" /> : <XCircle size={16} className="mt-0.5 shrink-0 text-red-700" />}
                  <span>
                    <strong>{nameOf(result.candidateId)}</strong>:{" "}
                    {result.created ? "scheduled" : result.error}
                    {result.invitation && ` · invitation ${result.invitation.status === "Simulated" ? "simulated (not sent)" : result.invitation.status.toLowerCase()}${result.invitation.reason ? ` (${result.invitation.reason})` : ""}`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </form>
    </div>
  );
};

export default InterviewScheduler;
