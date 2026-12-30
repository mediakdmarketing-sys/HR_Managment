import { Fragment, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, BellRing, CalendarClock, CalendarPlus, Check, ChevronDown, ChevronUp, MapPin, MoreHorizontal, Phone, Repeat, Search, Video, X } from "lucide-react";
import { statusChip } from "../utils/statusStyles";
import { toast } from "../utils/toast";
import { updateRecruitmentRow } from "../api/recruitmentApi";
import {
  allowedActions, INTERVIEW_FILTERS, INTERVIEW_SORTS, INTERVIEW_STATUSES, interviewStatus, invitationOutdated, invitationProblem, matchesFilter, needsOutcome, sortInterviews,
} from "../utils/interviewList";
import { INTERVIEW_MODES, INTERVIEW_PLATFORMS, locationLabelFor, meetingLinkMessage, noticeStatusLabel, platformLinkHint, platformOf, safeLink } from "../utils/recruitmentNotices";
import InterviewReminders from "./InterviewReminders";
import Button from "./ui/Button";
import Modal from "./ui/Modal";
import StatusSelect from "./ui/StatusSelect";
import ScheduleInterviews from "./ScheduleInterviews";
import StatusBadge from "./ui/StatusBadge";
import { EmptyState, LoadingRows, PageIntro, SelectBox } from "./ui/Kit";
import Pagination from "./ui/Pagination";
import { usePagination } from "../utils/usePagination";
import { confirmAction } from "../utils/confirm";
import { userDateOf, formatDateTime, fromInputValue, getUserZone, timeZoneLabel, toInputValue } from "../utils/userTime.js";

// The clock is read when HR clicks, not while the page renders.
const currentTime = () => Date.now();
const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const inputClass = "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm";
const MODE_ICONS = { Online: Video, Phone, "In person": MapPin };
// "Today", "Tomorrow", "In 3 days", "2 days ago": how far the interview is from now.
const relativeDay = (value, now) => {
  const time = Date.parse(value || "");
  if (!Number.isFinite(time)) return "";
  // Whole days between the two dates on this user's own calendar.
  const days = Math.round((Date.parse(userDateOf(time)) - Date.parse(userDateOf(now))) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  return days > 0 ? `In ${days} days` : `${-days} days ago`;
};
const initialsOf = (label) => String(label || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join("") || "?";
const datePart = (value, options) => {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? formatDateTime(date, options) : "—";
};

const EditForm = ({ interview, onCancel, onSaved }) => {
  const [draft, setDraft] = useState({
    title: interview.title || "", when: toInputValue(interview.scheduledAt), durationMinutes: interview.durationMinutes || "",
    mode: interview.mode || "Online", platform: platformOf(interview) || "Custom Call Link", location: interview.location || "", instructions: interview.instructions || "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (key) => (event) => setDraft((value) => ({ ...value, [key]: event.target.value }));
  const save = async () => {
    const time = Date.parse(fromInputValue(draft.when) || "");
    if (!draft.title.trim() || !Number.isFinite(time)) return setError("Enter a title and a valid date and time.");
    if (draft.mode === "Online" && draft.location.trim()) {
      const linkProblem = meetingLinkMessage(draft.platform, draft.location);
      if (linkProblem) return setError(linkProblem);
    }
    const rescheduled = new Date(time).toISOString() !== interview.scheduledAt;
    if (rescheduled && time < Date.now()) return setError("The new interview time is in the past.");
    if (rescheduled && !(await confirmAction("Its reminders are replaced for the new time. A sent invitation becomes outdated: resend it afterwards.", { title: "Reschedule this interview?", confirmLabel: "Reschedule" }))) return undefined;
    setSaving(true); setError("");
    try {
      await updateRecruitmentRow("recruitmentInterviews", interview.id, {
        title: draft.title.trim(), scheduledAt: new Date(time).toISOString(), interview_date: new Date(time).toISOString(),
        durationMinutes: draft.durationMinutes ? Number(draft.durationMinutes) : null, mode: draft.mode,
        platform: draft.mode === "Online" ? draft.platform : null,
        location: draft.location.trim() || null, instructions: draft.instructions.trim() || null,
      });
      toast.success(rescheduled ? "Interview rescheduled" : "Interview updated", { theme: "dark" });
      onSaved();
    } catch (saveError) {
      setError(errorOf(saveError, "The interview could not be saved."));
    } finally { setSaving(false); }
    return undefined;
  };
  return (
    <Modal title="Edit or reschedule interview" description={interview.title || undefined} size="lg" busy={saving} onClose={onCancel}>
    <div className="grid gap-3 sm:grid-cols-2" data-testid="interview-edit">
      <label className="block sm:col-span-2 text-xs font-semibold text-slate-500">Title<input value={draft.title} onChange={set("title")} aria-label="Interview title" className={inputClass} /></label>
      <label className="block text-xs font-semibold text-slate-500">Date and time ({timeZoneLabel(getUserZone())})<input type="datetime-local" value={draft.when} onChange={set("when")} aria-label="Interview date and time" className={inputClass} /></label>
      <label className="block text-xs font-semibold text-slate-500">Duration (minutes)<input type="number" min={5} max={480} value={draft.durationMinutes} onChange={set("durationMinutes")} aria-label="Duration in minutes" className={inputClass} /></label>
      <label className="block text-xs font-semibold text-slate-500">Mode<select value={draft.mode} onChange={set("mode")} aria-label="Interview mode" className={inputClass}>{INTERVIEW_MODES.map((mode) => <option key={mode}>{mode}</option>)}</select></label>
      {draft.mode === "Online" && (
        <label className="block text-xs font-semibold text-slate-500">Platform<select value={draft.platform} onChange={set("platform")} aria-label="Interview platform" className={inputClass}>{INTERVIEW_PLATFORMS.map((platform) => <option key={platform}>{platform}</option>)}</select></label>
      )}
      <label className="block text-xs font-semibold text-slate-500">{locationLabelFor(draft.mode, draft.platform)}<input value={draft.location} onChange={set("location")} aria-label={locationLabelFor(draft.mode, draft.platform)} placeholder={draft.mode === "Online" ? platformLinkHint(draft.platform) : ""} className={inputClass} /></label>
      <label className="block sm:col-span-2 text-xs font-semibold text-slate-500">Instructions<textarea value={draft.instructions} onChange={set("instructions")} rows={2} aria-label="Instructions" className={inputClass} /></label>
      {error && <p role="alert" className="sm:col-span-2 text-xs text-red-700">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-slate-100 pt-3 sm:col-span-2"><Button variant="secondary" data-dismiss onClick={onCancel} disabled={saving}>Cancel editing</Button><Button onClick={save} loading={saving}>Save changes</Button></div>
    </div>
    </Modal>
  );
};

// Compact dropdown menu for "More actions"
const MoreActionsMenu = ({ interview, actions, invitation, outdated, busy, onEdit, onInvite, onStatus, onRemindersToggle, remindersOpen }) => {
  const [open, setOpen] = useState(false);
  
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        aria-label="More actions"
      >
        <MoreHorizontal size={14} aria-hidden="true" />
        <span>More</span>
      </button>
      
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="absolute right-0 top-full z-20 mt-1 w-48 rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
            {actions.edit && (
              <button
                type="button"
                onClick={() => { setOpen(false); onEdit(); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
              >
                Edit / Reschedule
              </button>
            )}
            {actions.invite && (invitation.canSend || invitation.canResend) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => { setOpen(false); onInvite(interview, !invitation.canSend); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Repeat size={14} aria-hidden="true" />
                {invitation.canSend ? "Send invitation" : outdated ? "Resend updated invitation" : "Resend invitation"}
              </button>
            )}
            <button
              type="button"
              onClick={() => { setOpen(false); onRemindersToggle(); }}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
            >
              <BellRing size={14} aria-hidden="true" />
              {remindersOpen ? "Hide reminders" : "Reminders"}
            </button>
            {actions.complete && (
              <>
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  onClick={() => { setOpen(false); onStatus(interview, "Completed"); }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
                >
                  <Check size={14} aria-hidden="true" />
                  Mark completed
                </button>
              </>
            )}
            {actions.noShow && (
              <button
                type="button"
                onClick={() => { setOpen(false); onStatus(interview, "No-show"); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
              >
                <X size={14} aria-hidden="true" />
                Mark no-show
              </button>
            )}
            {actions.cancel && (
              <button
                type="button"
                onClick={() => { setOpen(false); onStatus(interview, "Cancelled"); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-700 hover:bg-red-50"
              >
                <X size={14} aria-hidden="true" />
                Cancel interview
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
};

/**
 * All Interviews: search, filters (kept in the address), clear status and invitation state,
 * and only the actions that are valid for each interview. Highly compact card-based layout.
 */
const AllInterviews = ({ interviews = [], candidates = [], jobs = [], loading = false, error = "", onChanged, onInvite, busy = false }) => {
  // The time the list was opened: filters and allowed actions are based on it.
  const [now] = useState(() => Date.now());
  const [params, setParams] = useSearchParams();
  const filter = params.get("filter") || "all";
  const query = params.get("q") || "";
  const [search, setSearch] = useState(query);
  const [expanded, setExpanded] = useState(null);
  const [editing, setEditing] = useState(null);
  const [scheduling, setScheduling] = useState(false);
  const [scheduled, setScheduled] = useState(0);
  const [remindersOpen, setRemindersOpen] = useState({});
  const sort = INTERVIEW_SORTS[params.get("sort")] ? params.get("sort") : "upcoming";
  const candidateName = useMemo(() => new Map(candidates.map((row) => [row.id, row.name || row.email || "Candidate"])), [candidates]);
  const jobTitle = useMemo(() => new Map(jobs.map((row) => [row.id, row.title])), [jobs]);
  const setParam = (name, value) => {
    const next = new URLSearchParams(params);
    if (value && value !== "all" && !(name === "sort" && value === "upcoming")) next.set(name, value); else next.delete(name);
    setParams(next, { replace: true });
  };


  const counts = Object.fromEntries(INTERVIEW_FILTERS.map(({ id }) => [id, interviews.filter((row) => matchesFilter(row, id, now)).length]));
  const term = query.trim().toLowerCase();
  const visible = sortInterviews(interviews.filter((row) => matchesFilter(row, filter, now)), now, sort).filter((row) => !term ||
    [row.title, candidateName.get(row.candidateId), jobTitle.get(row.jobId)].some((value) => String(value || "").toLowerCase().includes(term)));

  const setStatus = async (interview, status) => {
    const future = Date.parse(interview.scheduledAt) > currentTime();
    const ending = ["Completed", "No-show", "Cancelled"].includes(status);
    const text = `${ending ? " Its pending reminders will be cancelled." : ""}${future && ["Completed", "No-show"].includes(status) ? " Note: it is scheduled for a future time." : ""}${status === "Cancelled" ? " The candidate is not emailed automatically." : ""}`;
    if (!(await confirmAction(text.trim() || "The interview status is updated.", { title: `Mark this interview ${status}?`, confirmLabel: `Mark ${status}`, tone: status === "Cancelled" ? "danger" : "primary" }))) return;
    try {
      await updateRecruitmentRow("recruitmentInterviews", interview.id, { status });
      toast.success(`Interview marked ${status}`, { theme: "dark" });
      onChanged?.();
    } catch (updateError) {
      toast.error(errorOf(updateError, "The interview status could not be changed."), { theme: "dark" });
    }
  };

  const upcomingCount = visible.filter((row) => Date.parse(row.scheduledAt || row.interview_date || "") >= now).length;
  const pagination = usePagination(visible, { resetKey: JSON.stringify([filter, term, sort]), storageKey: "interviews" });
  const shown = pagination.pageItems;
  const filtered = Boolean(term) || filter !== "all";
  const clear = () => { setSearch(""); const next = new URLSearchParams(params); next.delete("q"); next.delete("filter"); setParams(next, { replace: true }); };

  return (
    <div className="space-y-5">
      <PageIntro
        title="All interviews"
        description="Every scheduled interview, its invitation state and the actions that are valid right now."
        actions={<Button icon={CalendarPlus} onClick={() => setScheduling(true)}>Schedule interview</Button>}
      />

      {scheduling && (
        <Modal title="Schedule interview" description="Choose candidates, a time and how they will meet." size="xl" savedKey={scheduled} onClose={() => { setScheduling(false); onChanged?.(); }}>
          <ScheduleInterviews onScheduled={() => { setScheduled((count) => count + 1); onChanged?.(); }} />
        </Modal>
      )}

      <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70" aria-label="All interviews">
        <div className="mb-5 space-y-3 border-b border-slate-100 pb-5">
          <div className="flex flex-wrap items-center gap-3">
          <form className="min-w-52 flex-1 sm:max-w-sm" onSubmit={(event) => { event.preventDefault(); setParam("q", search.trim()); }}>
            <label className="relative block"><span className="sr-only">Search interviews</span>
              <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} onBlur={() => setParam("q", search.trim())} placeholder="Search candidate, job or title" className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100" />
            </label>
          </form>
          <SelectBox label="Show" value={INTERVIEW_FILTERS.some(({ id }) => id === filter) ? filter : "all"} onChange={(id) => setParam("filter", id)}>
            {INTERVIEW_FILTERS.map(({ id, label }) => <option key={id} value={id}>{label} ({counts[id]})</option>)}
          </SelectBox>
          <div className="sm:ml-auto">
            <SelectBox label="Sort" value={sort} onChange={(value) => setParam("sort", value)}>
              {Object.entries(INTERVIEW_SORTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </SelectBox>
          </div>
          </div>
          {!loading && !error && (
            <p className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
              <span data-testid="interviews-count">{visible.length} of {interviews.length} interview{interviews.length === 1 ? "" : "s"}{filtered ? " match" : ""}</span>
              {filtered && <button type="button" onClick={clear} className="font-semibold text-teal-700 hover:underline">Clear filters</button>}
            </p>
          )}
        </div>
        {loading && <LoadingRows rows={3} />}
        {error && <p role="alert" className="p-4 text-sm text-red-700">{error}</p>}
        {!loading && !error && !visible.length && (
          <EmptyState icon={CalendarClock} testId="interviews-empty" title={interviews.length ? "No interviews match" : "No interviews scheduled yet"} onClear={filtered ? clear : undefined}>
            {interviews.length ? "No interviews match this filter or search." : "Use \"Schedule interview\" to invite a candidate."}
          </EmptyState>
        )}
        <div className="space-y-3">
          {shown.map((interview, index) => {
            const status = interviewStatus(interview);
            const startTime = Date.parse(interview.scheduledAt || interview.interview_date || "");
            const future = Number.isFinite(startTime) && startTime >= now;
            const previous = index ? shown[index - 1] : null;
            const previousFuture = previous ? Date.parse(previous.scheduledAt || previous.interview_date || "") >= now : null;
            const newSection = sort === "upcoming" && (index === 0 || future !== previousFuture);
            const ModeIcon = MODE_ICONS[interview.mode] || CalendarClock;
            const who = interview.candidateId ? candidateName.get(interview.candidateId) || "Candidate" : "No candidate";
            const relative = relativeDay(interview.scheduledAt, now);
            const actions = allowedActions(interview, now);
            const invitation = noticeStatusLabel(interview.invitation);
            const outdated = invitationOutdated(interview);
            const open = expanded === interview.id;
            const stamp = interview.scheduledAt ? new Date(interview.scheduledAt) : null;
            const validStamp = stamp && Number.isFinite(stamp.getTime());
            const dayKey = validStamp ? userDateOf(stamp) : "unknown";
            const previousDay = previous && Number.isFinite(Date.parse(previous.scheduledAt || "")) ? userDateOf(previous.scheduledAt) : "unknown";
            const newDay = index === 0 || newSection || dayKey !== previousDay;
            return (
              <Fragment key={interview.id}>
              {newSection && (
                <div className="flex items-center gap-2 border-y border-slate-200 bg-slate-50 px-4 py-2 text-xs font-bold uppercase tracking-wider text-slate-600">
                  {future ? "Upcoming" : "Past"}
                  <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold normal-case tracking-normal text-slate-500 ring-1 ring-slate-200">{future ? upcomingCount : visible.length - upcomingCount}</span>
                </div>
              )}
              {newDay && (
                <div className="flex flex-wrap items-center gap-2 px-1 pb-2 pt-3 text-sm font-semibold text-slate-800">
                  {datePart(interview.scheduledAt, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
                  {relative && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">{relative}</span>}
                </div>
              )}
              <article className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 transition-shadow hover:shadow-sm" data-testid="interview-card">
                {/* Warning Message - Top */}
                {(actions.invite && (invitationProblem(interview) || outdated)) && (
                  <div className="alert alert-warning mb-3 flex items-start gap-1.5 !px-3 !py-2 text-xs" data-testid="interview-warning">
                    <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{outdated ? "The interview changed after the invitation was sent; the candidate has the old details." : `Invitation ${String(interview.invitation.status).toLowerCase()}${interview.invitation.reason ? `: ${interview.invitation.reason}` : ""}`}</span>
                  </div>
                )}

                {/* Compact Main Row */}
                <div className="flex items-start justify-between gap-4">
                  {/* Left: Time + Candidate Info */}
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    {/* Time */}
                    <p className="shrink-0 text-xl font-bold tabular-nums text-slate-800">{datePart(interview.scheduledAt, { hour: "2-digit", minute: "2-digit" })}</p>
                    
                    {/* Avatar + Candidate */}
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-content-center rounded-full bg-gradient-to-br from-slate-700 to-teal-600 text-[11px] font-bold text-white">{initialsOf(who)}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-800">{who}</p>
                        <p className="truncate text-xs text-slate-500">
                          {interview.jobId ? jobTitle.get(interview.jobId) || "Deleted job" : "No job linked"} · {interview.title || "Interview"}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
                          <ModeIcon size={12} className="shrink-0" aria-hidden="true" />
                          <span className="truncate">{interview.durationMinutes ? `${interview.durationMinutes} min` : "Duration not set"} · {interview.mode || "Mode not set"}{platformOf(interview) ? ` · ${platformOf(interview)}` : ""}</span>
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Right: Status Badges + Actions */}
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    {/* Status Badges */}
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusChip(status)}`}>{status}</span>
                      {needsOutcome(interview) && <span data-testid="needs-outcome"><StatusBadge tone="amber">Needs an outcome</StatusBadge></span>}
                      {interview.candidateId && <StatusBadge tone={invitation.tone}>{invitation.label}</StatusBadge>}
                    </div>
                    
                    {/* Compact Actions */}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setExpanded(open ? null : interview.id)}
                        className="flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        aria-expanded={open}
                      >
                        {open ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
                        <span>{open ? "Hide" : "View"}</span>
                      </button>
                      
                      <div className="flex items-center gap-1 text-xs font-medium text-slate-500">
                        <span className="hidden sm:inline">Status</span>
                        <StatusSelect 
                          label={`Status of ${interview.title || "interview"}`} 
                          value={status} 
                          options={INTERVIEW_STATUSES} 
                          onChange={(value) => setStatus(interview, value)}
                          className="!min-w-32"
                        />
                      </div>
                      
                      <MoreActionsMenu
                        interview={interview}
                        actions={actions}
                        invitation={invitation}
                        outdated={outdated}
                        busy={busy}
                        onEdit={() => setEditing(editing === interview.id ? null : interview.id)}
                        onInvite={onInvite}
                        onStatus={setStatus}
                        onRemindersToggle={() => setRemindersOpen((prev) => ({ ...prev, [interview.id]: !prev[interview.id] }))}
                        remindersOpen={remindersOpen[interview.id]}
                      />
                    </div>
                  </div>
                </div>

                {/* Edit Modal */}
                {editing === interview.id && <EditForm interview={interview} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged?.(); }} />}

                {/* Expanded Details */}
                {open && (
                  <div className="mt-3 space-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700" data-testid="interview-details">
                    {platformOf(interview) && <p><span className="font-semibold">Platform:</span> {platformOf(interview)}</p>}
                    <p><span className="font-semibold">{locationLabelFor(interview.mode, platformOf(interview))}:</span>{" "}
                      {interview.mode === "Online" && safeLink(interview.location)
                        ? <a href={safeLink(interview.location)} target="_blank" rel="noopener noreferrer" className="break-all text-teal-700 underline">{interview.location}</a>
                        : interview.location || "Not set"}</p>
                    {interview.instructions && <p><span className="font-semibold">Instructions:</span> {interview.instructions}</p>}
                    {interview.candidateId && <p><span className="font-semibold">Invitation:</span> {invitation.label}{invitation.detail ? ` · ${invitation.detail}` : ""}{interview.invitation?.attempts ? ` · ${interview.invitation.attempts} attempt${interview.invitation.attempts === 1 ? "" : "s"}` : ""}</p>}
                    {interview.history?.length > 0 && (
                      <div data-testid="interview-history"><p className="font-semibold">Earlier schedule:</p>
                        <ul className="list-disc pl-4">{interview.history.map((entry) => <li key={entry.at}>{entry.change} {datePart(entry.at, { dateStyle: "medium", timeStyle: "short" })}: was {datePart(entry.scheduledAt, { dateStyle: "medium", timeStyle: "short" })}{entry.location ? ` · ${entry.location}` : ""}</li>)}</ul>
                      </div>
                    )}
                    {interview.candidateId && <Link to={`/recruitment/candidates/${encodeURIComponent(interview.candidateId)}`} className="font-semibold text-teal-700 hover:underline">Open candidate</Link>}
                  </div>
                )}

                {/* Reminders */}
                {remindersOpen[interview.id] && (
                  <div className="mt-3">
                    <InterviewReminders alwaysOpen interviewId={interview.id} refreshKey={`${interview.status}-${interview.scheduledAt}`} />
                  </div>
                )}
              </article>
              </Fragment>
            );
          })}
        </div>
        {!loading && !error && shown.length > 0 && (
          <div className="mt-5 border-t border-slate-100 pt-5">
            <Pagination pagination={pagination} noun="interviews" />
          </div>
        )}
      </section>
    </div>
  );
};

export default AllInterviews;
