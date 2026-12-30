// The automatic scheduling dashboard. HR does not pick candidates, times or meeting links:
// eligible shortlisted candidates appear here with the proposed (or already booked) slots.
// In review mode HR approves the proposals; in automatic mode the server books them itself.
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CalendarCheck2, CalendarClock, CalendarOff, CheckCircle2, PlayCircle, RefreshCw, Users, XCircle } from "lucide-react";
import { toast } from "../utils/toast";
import {
  approveAutoSchedule, autoRescheduleInterview, getAutoScheduleOverview, releaseForScheduling,
  retryAutoInvitation, runAutoSchedule, updateRecruitmentRow,
} from "../api/recruitmentApi";
import { dayLabel } from "../utils/dayLabel";
import Button from "./ui/Button";
import StatusBadge from "./ui/StatusBadge";
import PagedList from "./ui/PagedList";
import { LoadingRows, StatCard, StatGrid } from "./ui/Kit";
import { confirmAction } from "../utils/confirm";
import { formatDateTime, formatTime, getUserZone } from "../utils/userTime.js";

const inputClass = "rounded-lg border border-slate-200 px-2 py-1.5 text-sm";
const errorOf = (error, fallback) => error?.response?.data?.message || fallback;
const STATE_TONES = { not_shortlisted: "slate", has_interview: "amber", needs_hr: "amber", waiting_ai: "amber", waiting_hr: "amber", no_email: "red", no_job: "red" };
const candidatePage = (row) => `/recruitment/candidates/${encodeURIComponent(row.candidateId)}`;
const clock = (text) => {
  const [hours, minutes] = String(text || "").split(":").map(Number);
  return Number.isFinite(hours) ? `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}` : text;
};
const zoneName = (zone) => (zone === "Asia/Colombo" ? "Sri Lanka time" : zone);
const INVITE_TONES = { Sent: "green", Simulated: "slate", Failed: "red", "Not sent": "amber", "Not sent yet": "amber", Outdated: "amber", Sending: "amber" };

const Panel = ({ title, icon: Icon, description, action, children, label }) => (
  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label={label || title}>
    <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-800">{Icon && <Icon size={18} className="text-teal-700" aria-hidden="true" />}{title}</h2>
        {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
      </div>
      {action}
    </div>
    {children}
  </section>
);
const Empty = ({ children }) => <p className="text-sm text-slate-500">{children}</p>;

// Where HR can act on a reason. Nothing is changed from here without HR doing it.
const ReasonAction = ({ code, row, reason, busy, onRelease }) => {
  if (code === "waiting_hr" || code === "not_shortlisted" || code === "waiting_ai") return <Link to={`${candidatePage(row)}#hr-review`} className="action-btn">HR Review</Link>;
  if (code === "no_email") return <Link to={`${candidatePage(row)}/profile`} className="action-btn">Edit profile</Link>;
  if (code === "no_job") return <Link to="/recruitment/applications" className="action-btn">Applications</Link>;
  if (code === "has_interview" && reason.pastOpen) return <Link to="/recruitment/schedule-manage/all-interviews" className="action-btn">Record the outcome</Link>;
  if (code === "needs_hr") return <button type="button" className="action-btn" disabled={busy} onClick={() => onRelease(row)} aria-label={`Schedule ${row.name} again`}>Schedule again</button>;
  return null;
};

const CandidateState = ({ row, onRelease, busy }) => (
  <li data-testid="eligibility-row" className="py-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="min-w-0">
        <Link to={`${candidatePage(row)}#hr-review`} className="block truncate text-sm font-semibold text-slate-800 hover:text-teal-700">{row.name}</Link>
        <span className="block truncate text-xs text-slate-500">{row.jobTitle || "Deleted job"}</span>
      </span>
      <span className="text-xs text-slate-500">{row.reasons.length === 1 ? "1 thing to resolve" : `${row.reasons.length} things to resolve`}</span>
    </div>
    <ul className="mt-2 space-y-2">
      {row.reasons.map((reason) => (
        <li key={reason.code} data-testid="waiting-reason" className="flex flex-wrap items-start justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
          <span className="min-w-0 flex-1">
            <StatusBadge tone={STATE_TONES[reason.code] || "slate"}>{reason.label}</StatusBadge>
            <span className="mt-1 block text-xs text-slate-600">{reason.detail}</span>
          </span>
          <ReasonAction code={reason.code} reason={reason} row={row} busy={busy} onRelease={onRelease} />
        </li>
      ))}
    </ul>
  </li>
);

// Proposed slots. Editing is only offered in review mode, where HR approves them.
// Slots follow the scheduling time zone; this adds the same moment on the user's own clock.
const YourTime = ({ at, zone }) => {
  const mine = getUserZone();
  if (!at || !mine || mine === zone) return null;
  return <span className="block text-xs text-slate-500" data-testid="your-time">Your time: {formatDateTime(at, { dateStyle: "medium", timeStyle: "short" })}</span>;
};

const Proposals = ({ proposals, review, busy, onApprove, emptyText, zone }) => {
  const [edits, setEdits] = useState({});
  const [skipped, setSkipped] = useState({});
  // One proposal for each application: a candidate may be shortlisted for more than one job.
  const rows = proposals.map((row) => ({ ...row, ...edits[row.applicationId] }));
  const chosen = rows.filter((row) => !skipped[row.applicationId]);
  const edit = (row, changes) => setEdits((current) => ({ ...current, [row.applicationId]: { ...current[row.applicationId], ...changes } }));
  const approve = () => onApprove(chosen.map((row) => (edits[row.applicationId]
    ? { applicationId: row.applicationId, date: row.date, time: row.time }
    : { applicationId: row.applicationId, scheduledAt: row.scheduledAt })));
  if (!rows.length) return <Empty>{emptyText}</Empty>;
  return (
    <>
      <PagedList items={rows} noun="proposals">{(shown) => (
        <ul className="divide-y divide-slate-100">
          {shown.map((row) => (
            <li key={row.applicationId} data-testid="proposed-slot" className="grid items-center gap-2 py-2.5 md:grid-cols-[auto_minmax(0,1.4fr)_minmax(0,1.6fr)_minmax(0,1fr)]">
              {review ? <input type="checkbox" checked={!skipped[row.applicationId]} onChange={() => setSkipped((current) => ({ ...current, [row.applicationId]: !current[row.applicationId] }))} aria-label={`Include ${row.name}`} /> : <span aria-hidden="true" />}
              <span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-800">{row.name}</span><span className="block truncate text-xs text-slate-500">{row.jobTitle}</span></span>
              {review ? (
                <span className="flex flex-wrap items-center gap-2">
                  <input type="date" value={row.date} onChange={(event) => edit(row, { date: event.target.value })} aria-label={`Date for ${row.name}`} className={inputClass} />
                  <input type="time" value={row.time} onChange={(event) => edit(row, { time: event.target.value })} aria-label={`Time for ${row.name}`} className={inputClass} />
                  <span className="text-xs text-slate-500">{row.durationMinutes} min</span>
                </span>
              ) : <span className="text-sm text-slate-700">{dayLabel(row.date)} · {row.timeLabel} · {row.durationMinutes} min<YourTime at={row.scheduledAt} zone={zone} /></span>}
              <span className="min-w-0 text-xs text-slate-500"><span className="font-semibold text-slate-700">Link {row.meetingLinkNumber}{row.meetingPlatform ? ` · ${row.meetingPlatform}` : ""}{row.meetingLinkLabel ? ` · ${row.meetingLinkLabel}` : ""}</span><span className="block truncate" title={row.meetingLink}>{row.meetingLink}</span></span>
            </li>
          ))}
        </ul>
      )}</PagedList>
      {review && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">Nothing is saved or sent until you approve. Meeting links are assigned in order.</p>
          <Button icon={CheckCircle2} onClick={approve} loading={busy} disabled={!chosen.length}>Approve {chosen.length} interview{chosen.length === 1 ? "" : "s"}</Button>
        </div>
      )}
    </>
  );
};

const Upcoming = ({ interviews, busy, onReschedule, onCancel, onSend, zone }) => (
  <PagedList items={interviews} noun="upcoming interviews" storageKey="scheduling.upcoming">{(shown) => (
    <ul className="divide-y divide-slate-100">
      {shown.map((row) => (
        <li key={row.id} data-testid="upcoming-interview" className="py-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-slate-800">{row.name}</span>
              <span className="block text-xs text-slate-500">{row.jobTitle || "No job"} · {dayLabel(row.date)} · {row.timeLabel}{row.durationMinutes ? ` · ${row.durationMinutes} min` : ""}{row.meetingLinkNumber ? ` · Link ${row.meetingLinkNumber}` : ""}{row.platform ? ` · ${row.platform}` : ""}<YourTime at={row.scheduledAt} zone={zone} /></span>
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <StatusBadge tone="teal">{row.status}</StatusBadge>
              <StatusBadge tone={INVITE_TONES[row.invitationStatus] || "slate"}>Invitation: {row.invitationStatus}</StatusBadge>
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" className="action-btn" disabled={busy} onClick={() => onReschedule(row)} aria-label={`Reschedule ${row.name}`}>Reschedule automatically</button>
            {!["Sent", "Simulated"].includes(row.invitationStatus) && <button type="button" className="action-btn" disabled={busy} onClick={() => onSend(row.id, row.name)} aria-label={`Send invitation to ${row.name}`}>Send invitation</button>}
            <button type="button" className="action-btn" disabled={busy} onClick={() => onCancel(row)} aria-label={`Cancel interview of ${row.name}`}>Cancel interview</button>
          </div>
          {row.history.length > 0 && (
            <details className="mt-2 text-xs text-slate-600">
              <summary className="cursor-pointer font-semibold">Earlier schedule ({row.history.length})</summary>
              <ul className="mt-1 space-y-1 pl-4">
                {row.history.map((entry) => <li key={entry.at}>{entry.change} {formatDateTime(entry.at)}: was {entry.scheduledAt ? formatDateTime(entry.scheduledAt) : "not set"}</li>)}
              </ul>
            </details>
          )}
        </li>
      ))}
    </ul>
  )}</PagedList>
);

export default function AutoInterviewScheduler({ onScheduled }) {
  const [state, setState] = useState({ loaded: false, data: null, error: "" });
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [results, setResults] = useState(null);
  // One request at a time: a second Refresh while one is running joins it.
  const pending = useRef(null);

  // Reading only. A failed refresh keeps what is on screen and says so.
  const load = useCallback(() => {
    if (pending.current) return pending.current;
    const failed = (message) => setState((current) => ({ loaded: true, data: current.data, error: message }));
    pending.current = getAutoScheduleOverview()
      .then((response) => {
        const data = response.data?.data;
        if (!data?.settings) return failed("The scheduling information could not be loaded.");
        setUpdatedAt(new Date());
        return setState({ loaded: true, data, error: "" });
      })
      .catch((error) => failed(errorOf(error, "The scheduling information could not be loaded. Check your connection and try again.")))
      .finally(() => { pending.current = null; });
    return pending.current;
  }, []);
  useEffect(() => { load(); }, [load]);
  // Coming back to this tab after changing a candidate elsewhere shows the new position.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);
  const refresh = async () => {
    setRefreshing(true);
    try { await load(); } finally { setRefreshing(false); }
  };

  const act = async (work, success) => {
    if (busy) return undefined;
    setBusy(true);
    try {
      const response = await work();
      const data = response?.data?.data;
      if (success) toast.success(success(data), { theme: "dark" });
      onScheduled?.();
      return data;
    } catch (error) {
      toast.error(errorOf(error, "That could not be done."), { theme: "dark" });
      return undefined;
    } finally {
      await load();
      setBusy(false);
    }
  };

  if (!state.loaded) return <LoadingRows rows={3} />;
  if (!state.data) return <div role="alert" className="alert alert-error flex flex-wrap items-center justify-between gap-2"><span>{state.error}</span><Button size="sm" variant="secondary" onClick={refresh} loading={refreshing}>Try again</Button></div>;
  const { settings, candidates, proposals, upcoming, failures, availability, blockedDates, counts } = state.data;
  const review = settings.mode === "review";
  const waiting = candidates.filter((row) => row.state !== "ready");
  const nobodyEligible = waiting.length
    ? `No one can be booked yet. ${waiting.length} shortlisted application${waiting.length === 1 ? " is" : "s are"} waiting: see why below.`
    : "No application is waiting for a slot. Applications appear here once HR sets them to Shortlisted.";
  const emailNote = settings.testMode ? "Test mode: invitations are recorded as Simulated and no email is sent." : "Invitation emails are sent to candidates.";

  const runNow = async () => {
    if (!(await confirmAction(emailNote, { title: `Schedule ${counts.eligible} eligible application${counts.eligible === 1 ? "" : "s"} now?`, confirmLabel: "Schedule now" }))) return;
    const data = await act(runAutoSchedule, (value) => `${value.created} interview${value.created === 1 ? "" : "s"} scheduled`);
    if (data) setResults(data.results);
  };
  const approve = async (slots) => {
    if (!(await confirmAction(emailNote, { title: `Create ${slots.length} interview${slots.length === 1 ? "" : "s"} and invite the candidate${slots.length === 1 ? "" : "s"}?`, confirmLabel: "Approve" }))) return;
    const data = await act(() => approveAutoSchedule({ slots }), (value) => `${value.filter((item) => item.created).length} interviews created`);
    if (data) setResults(data);
  };
  const reschedule = async (row) => {
    if (!(await confirmAction(emailNote, { title: `Move ${row.name}'s interview to the next free slot and send the new details?`, confirmLabel: "Reschedule" }))) return;
    act(() => autoRescheduleInterview(row.id, {}), (value) => `Rescheduled; invitation ${String(value.invitation.status).toLowerCase()}`);
  };
  const cancel = async (row) => {
    if (!(await confirmAction("The slot is released and its reminders are cancelled. The candidate is not emailed automatically.", { title: `Cancel ${row.name}'s interview?`, confirmLabel: "Cancel interview", cancelLabel: "Keep it", tone: "danger" }))) return;
    act(() => updateRecruitmentRow("recruitmentInterviews", row.id, { status: "Cancelled" }), () => "Interview cancelled");
  };
  const send = async (interviewId, name) => {
    if (!(await confirmAction(emailNote, { title: `Send the interview invitation to ${name || "this candidate"}?`, confirmLabel: "Send invitation" }))) return;
    act(() => retryAutoInvitation(interviewId), (value) => `Invitation ${String(value.status).toLowerCase()}${value.reason ? `: ${value.reason}` : ""}`);
  };
  const release = async (row) => {
    if (!(await confirmAction("The application can be booked again if it is still Shortlisted. Its status is not changed.", { title: `Put ${row.name} back into automatic scheduling?`, confirmLabel: "Schedule again" }))) return;
    act(() => releaseForScheduling(row.applicationId), () => "Back in the scheduling queue");
  };

  return (
    <div className="space-y-5" data-testid="auto-scheduler">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-white p-4 text-sm shadow-sm ring-1 ring-slate-200/70" data-testid="schedule-mode">
        <StatusBadge tone={review ? "amber" : "green"}>{review ? "Review mode" : "Automatic mode"}</StatusBadge>
        <span className="text-slate-600">{clock(settings.windowStart)} – {clock(settings.windowEnd)}, {zoneName(settings.timeZone)} · {settings.durationMinutes} minute interviews, {settings.gapMinutes} minutes apart · up to {settings.dailyCapacity} a day</span>
        <span className="ml-auto flex items-center gap-2">
          {updatedAt && <span className="text-xs text-slate-500" data-testid="updated-at">Updated {formatTime(updatedAt)}</span>}
          <Button size="sm" variant="secondary" icon={RefreshCw} onClick={refresh} loading={refreshing}>{refreshing ? "Refreshing…" : "Refresh"}</Button>
        </span>
      </div>
      {state.error && <p role="alert" className="alert alert-error">{state.error} The figures below are from the last successful update.</p>}
      {!settings.configured && (
        <p role="alert" className="alert alert-warning flex flex-wrap items-center gap-2"><AlertTriangle size={16} aria-hidden="true" />Nothing is scheduled yet: add an enabled {settings.autoPlatform || "meeting"} link in Interview Scheduling Settings.</p>
      )}
      {settings.configured && settings.testMode && <p className="alert alert-info" data-testid="test-mode">{emailNote}</p>}
      {settings.configured && !review && !settings.automationRunsHere && <p className="alert alert-info">On this computer, interviews are not booked by themselves: press “Run scheduling now”.</p>}

      <StatGrid label="Scheduling summary">
        <StatCard label="Eligible now" value={counts.eligible} tone="teal" hint="Ready to be booked" />
        <StatCard label="Waiting" value={counts.waiting} tone={counts.waiting ? "amber" : "slate"} hint="Shortlisted, not eligible yet" />
        <StatCard label="Upcoming" value={counts.scheduled} tone="green" hint="Interviews already booked" />
        <StatCard label="Failed" value={counts.failed} tone={counts.failed ? "red" : "slate"} hint="Needs your attention" />
      </StatGrid>

      {failures.length > 0 && (
        <Panel title="Failed scheduling and invitations" icon={XCircle}>
          <PagedList items={failures} noun="failures">{(shown) => (
            <ul className="divide-y divide-slate-100">
              {shown.map((issue) => (
                <li key={issue.key} data-testid="failure-row" className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span className="min-w-0 break-words"><span className="font-semibold text-slate-800">{issue.name || "Scheduling set-up"}</span><span className="block text-xs text-red-700">{issue.reason}</span></span>
                  {issue.kind === "invitation" && <button type="button" className="action-btn" disabled={busy} onClick={() => send(issue.interviewId, issue.name)} aria-label={`Retry invitation for ${issue.name}`}>Retry invitation</button>}
                </li>
              ))}
            </ul>
          )}</PagedList>
        </Panel>
      )}

      <Panel
        title="Pending schedules" icon={CalendarClock}
        description={review ? "Eligible candidates and their proposed slots. Review, adjust and approve." : "Eligible candidates and the slots they will be booked into."}
        action={!review && <Button icon={PlayCircle} onClick={runNow} loading={busy} disabled={!settings.configured || !counts.eligible}>Run scheduling now</Button>}
      >
        {settings.configured ? <Proposals key={proposals.map((row) => `${row.applicationId}${row.scheduledAt}`).join()} proposals={proposals} review={review} busy={busy} onApprove={approve} emptyText={nobodyEligible} zone={settings.timeZone} /> : <Empty>Slots are proposed once the meeting links are saved.</Empty>}
      </Panel>

      {results && results.length > 0 && (
        <Panel title="Last result">
          <ul className="space-y-1 text-sm" data-testid="auto-results" aria-live="polite">
            {results.map((result) => (
              <li key={result.applicationId} className="flex items-start gap-2">
                {result.created ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-700" aria-hidden="true" /> : <XCircle size={16} className="mt-0.5 shrink-0 text-red-700" aria-hidden="true" />}
                <span><strong>{result.name}</strong>{result.jobTitle ? ` (${result.jobTitle})` : ""}: {result.created ? `scheduled ${formatDateTime(result.scheduledAt)} · Link ${result.meetingLinkNumber} · invitation ${String(result.invitation?.status || "").toLowerCase()}` : result.error}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Waiting: not eligible yet" label="Shortlisted candidates" icon={Users} description="Each shortlisted application that cannot be booked, and why.">
          {waiting.length ? (
            <PagedList items={waiting} noun="candidates" storageKey="scheduling.candidates">{(shown) => <ul className="divide-y divide-slate-100">{shown.map((row) => <CandidateState key={row.applicationId} row={row} busy={busy} onRelease={release} />)}</ul>}</PagedList>
          ) : <Empty>{counts.eligible ? "Every shortlisted application is eligible." : "No application is Shortlisted at the moment."}</Empty>}
        </Panel>
        <Panel title="Upcoming interviews" icon={CalendarCheck2} action={<Link to="/recruitment/schedule-manage/all-interviews" className="action-btn">All interviews</Link>}>
          {upcoming.length ? <Upcoming interviews={upcoming} busy={busy} onReschedule={reschedule} onCancel={cancel} onSend={send} zone={settings.timeZone} /> : <Empty>No interview is booked for a future date.</Empty>}
        </Panel>
        <Panel title="Available slots" icon={CalendarClock} description={`The next seven days with room, in ${zoneName(settings.timeZone)}. Booking starts from tomorrow.`}>
          {availability.length ? <ul className="space-y-2 text-sm" data-testid="availability">{availability.map((day) => <li key={day.date}><span className="font-semibold text-slate-800">{dayLabel(day.date)}</span><span className="block text-xs text-slate-500">{day.times.join(" · ")}</span></li>)}</ul> : <Empty>No free slot in the coming weeks.</Empty>}
        </Panel>
        <Panel title="Unavailable dates" icon={CalendarOff} description="Sundays are always skipped.">
          {blockedDates.length ? <ul className="space-y-1 text-sm text-slate-700" data-testid="blocked-dates">{blockedDates.map((item) => <li key={item.date}><span className="font-semibold">{dayLabel(item.date)}</span>{item.reason ? ` · ${item.reason}` : ""}</li>)}</ul> : <Empty>No dates are marked unavailable.</Empty>}
        </Panel>
      </div>
    </div>
  );
}
