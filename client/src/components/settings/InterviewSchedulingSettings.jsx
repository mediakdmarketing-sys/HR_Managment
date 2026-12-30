// Interview Scheduling settings: HR sets the rules and keeps the list of interview call links.
// The days and the 7:00 PM to 9:00 PM window are the approved limits; HR may narrow them.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarOff, CalendarRange, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "../../utils/toast";
import { getAutoScheduleSettings, saveAutoScheduleSettings } from "../../api/recruitmentApi";
import Button from "../ui/Button";
import { dayLabel } from "../../utils/dayLabel";
import { Group, Row } from "./SettingsParts";
import { Loading } from "../ui/Loader";
import { confirmAction } from "../../utils/confirm";
import { INTERVIEW_PLATFORMS, meetingLinkMessage, platformLinkHint } from "../../utils/recruitmentNotices";
import LoadError from "../ui/LoadError";

const inputClass = "rounded-xl border border-slate-200 px-3 py-2 text-sm";
const errorOf = (error, fallback) => error?.response?.data?.message || fallback;
const DAYS = [[1, "Monday"], [2, "Tuesday"], [3, "Wednesday"], [4, "Thursday"], [5, "Friday"], [6, "Saturday"]];
const ZONES = (() => {
  try { return [...new Set(["Asia/Colombo", ...Intl.supportedValuesOf("timeZone")])]; } catch { return ["Asia/Colombo"]; }
})();
// "" when a row can be saved, otherwise what HR should fix (the server checks the same rules).
const rowProblem = (link) => {
  if (link.problem === "unreadable" && !link.url) return "Cannot be read on this server: enter it again";
  return meetingLinkMessage(link.platform, link.url);
};
// Each row keeps a key of its own so that deleting one does not move typed text to another.
const withKeys = (data) => ({ ...data, autoPlatform: data.autoPlatform || "Zoom", links: data.links.map((link) => ({ ...link, key: link.id })) });
const ADD_LABELS = { Zoom: "Add Zoom link", "WhatsApp Call": "Add WhatsApp link", "Custom Call Link": "Add custom link" };

export default function InterviewSchedulingSettings() {
  const [state, setState] = useState({ loading: true, error: "" });
  const [draft, setDraft] = useState(null);
  const [blocked, setBlocked] = useState({ date: "", reason: "" });
  const [saving, setSaving] = useState(false);
  const [changed, setChanged] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [touched, setTouched] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    getAutoScheduleSettings()
      .then((response) => {
        const data = response.data.data;
        if (!current) return;
        if (!Array.isArray(data?.links)) return setState({ loading: false, error: "Scheduling settings could not be loaded." });
        setDraft(withKeys(data));
        return setState({ loading: false, error: "" });
      })
      .catch((error) => { if (current) setState({ loading: false, error: errorOf(error, "Scheduling settings could not be loaded.") }); });
    return () => { current = false; };
  }, [attempt]);

  // Leaving the browser tab with unsaved changes asks first.
  useEffect(() => {
    if (!changed) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed]);

  const change = (changes) => { setDraft((value) => ({ ...value, ...changes })); setChanged(true); setSaveError(""); };
  const addDate = () => {
    if (!blocked.date) return;
    change({ blockedDates: [...draft.blockedDates.filter((item) => item.date !== blocked.date), blocked].sort((a, b) => a.date.localeCompare(b.date)) });
    setBlocked({ date: "", reason: "" });
  };

  const setLink = (key, changes) => change({ links: draft.links.map((link) => (link.key === key ? { ...link, ...changes, problem: "" } : link)) });
  const addLink = (platform) => {
    change({ links: [...draft.links, { key: crypto.randomUUID(), platform, label: "", url: "", enabled: true }] });
  };
  const removeLink = async (link) => {
    if (link.url && !(await confirmAction("It is removed when you save. Interviews already booked keep their link.", { title: "Delete this meeting link?", confirmLabel: "Delete link", tone: "danger" }))) return;
    change({ links: draft.links.filter((item) => item.key !== link.key) });
  };

  const save = async () => {
    setTouched(true);
    const bad = draft.links.findIndex((link) => rowProblem(link));
    if (bad >= 0) return setSaveError(`Link ${bad + 1}: ${rowProblem(draft.links[bad])}`);
    if (!draft.links.some((link) => link.enabled && link.platform === draft.autoPlatform)) return setSaveError(`Add or enable at least one ${draft.autoPlatform} link, or choose another platform for automatic bookings.`);
    if (!draft.workDays.length) return setSaveError("Choose at least one working day.");
    if (draft.mode === "automatic" && !draft.testEmails && !(await confirmAction("On the live server, eligible shortlisted candidates will be scheduled and emailed an invitation without further approval.", { title: "Save these settings in automatic mode?", confirmLabel: "Save settings" }))) return undefined;
    setSaving(true);
    try {
      const { mode, workDays, windowStart, windowEnd, timeZone, durationMinutes, gapMinutes, dailyCapacity, blockedDates, instructions, testEmails, autoPlatform } = draft;
      const links = draft.links.map(({ id, platform, label, url, enabled }) => ({ id, platform, label, url: url.trim(), enabled }));
      const response = await saveAutoScheduleSettings({ mode, workDays, windowStart, windowEnd, timeZone, durationMinutes, gapMinutes: Number(gapMinutes), dailyCapacity, blockedDates, instructions, testEmails, autoPlatform, links });
      setDraft(withKeys(response.data.data));
      setChanged(false);
      setSaveError("");
      toast.success("Interview scheduling settings saved", { theme: "dark" });
    } catch (error) {
      setSaveError(errorOf(error, "The settings could not be saved."));
    } finally { setSaving(false); }
    return undefined;
  };

  if (state.loading) return <Loading variant="centre" label="Loading scheduling settings…" />;
  if (state.error) return <LoadError message={state.error} onRetry={() => { setState({ loading: true, error: "" }); setAttempt((count) => count + 1); }} />;
  return (
    <>
      <p className="text-sm"><Link to="/recruitment/schedule-manage/schedule-interview" className="action-btn">Open the scheduling dashboard</Link></p>
      {draft.testMode && <p className="alert alert-info">Test mode is active here: invitations are recorded as Simulated and no email is sent.</p>}

      <Group title="Scheduling mode">
        {[["automatic", "Automatic mode", "Eligible candidates are scheduled, given a meeting link and invited without further steps. HR is notified."], ["review", "Review mode", "A schedule is proposed. Nothing is saved or sent until HR approves it."]].map(([id, title, text]) => (
          <label key={id} className="flex cursor-pointer items-start gap-3 px-4 py-3.5">
            <input type="radio" name="mode" checked={draft.mode === id} onChange={() => change({ mode: id })} className="mt-1" aria-label={title} />
            <span><span className="block text-sm font-semibold text-slate-800">{title}</span><span className="block text-xs text-slate-500">{text}</span></span>
          </label>
        ))}
        <label className="flex cursor-pointer items-start gap-3 px-4 py-3.5">
          <input type="checkbox" checked={draft.testEmails} onChange={(event) => change({ testEmails: event.target.checked })} className="mt-1" aria-label="Email test mode" />
          <span><span className="block text-sm font-semibold text-slate-800">Email test mode</span><span className="block text-xs text-slate-500">Record invitations as Simulated and send nothing, even on the live server.</span></span>
        </label>
      </Group>

      <Group title="Days and times">
        <div className="px-4 py-3.5">
          <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-800"><CalendarRange size={16} aria-hidden="true" />Working days</p>
          <div className="flex flex-wrap gap-3">
            {DAYS.map(([day, label]) => (
              <label key={day} className="flex items-center gap-1.5 text-sm text-slate-700">
                <input type="checkbox" checked={draft.workDays.includes(day)} onChange={() => change({ workDays: draft.workDays.includes(day) ? draft.workDays.filter((item) => item !== day) : [...draft.workDays, day].sort() })} />{label}
              </label>
            ))}
          </div>
        </div>
        <Row title="Start time" description={`No earlier than ${draft.limits.earliestStart}.`}><input type="time" aria-label="Start time" min={draft.limits.earliestStart} max={draft.limits.latestEnd} value={draft.windowStart} onChange={(event) => change({ windowStart: event.target.value })} className={inputClass} /></Row>
        <Row title="End time" description={`No later than ${draft.limits.latestEnd}.`}><input type="time" aria-label="End time" min={draft.limits.earliestStart} max={draft.limits.latestEnd} value={draft.windowEnd} onChange={(event) => change({ windowEnd: event.target.value })} className={inputClass} /></Row>
        <Row title="Time zone"><select aria-label="Time zone" value={draft.timeZone} onChange={(event) => change({ timeZone: event.target.value })} className={`${inputClass} max-w-56`}>{ZONES.map((zone) => <option key={zone}>{zone}</option>)}</select></Row>
        <Row title="Interview duration"><select aria-label="Interview duration" value={draft.durationMinutes} onChange={(event) => change({ durationMinutes: Number(event.target.value) })} className={inputClass}>{draft.limits.durations.map((value) => <option key={value} value={value}>{value} minutes</option>)}</select></Row>
        <Row title="Gap between interviews" description="Minutes left free between two interviews."><input type="number" aria-label="Gap between interviews" min={0} max={draft.limits.maxGap} value={draft.gapMinutes} onChange={(event) => change({ gapMinutes: event.target.value })} className={`${inputClass} w-24`} /></Row>
        <Row title="Maximum candidates per day"><select aria-label="Maximum candidates per day" value={draft.dailyCapacity} onChange={(event) => change({ dailyCapacity: Number(event.target.value) })} className={inputClass}>{draft.limits.capacities.map((value) => <option key={value} value={value}>{value}</option>)}</select></Row>
      </Group>

      <Group title="Interview call links">
        <Row title="Platform for automatic bookings" description="Automatically booked interviews use the enabled links of this platform, in turn.">
          <select aria-label="Platform for automatic bookings" value={draft.autoPlatform} onChange={(event) => change({ autoPlatform: event.target.value })} className={`${inputClass} max-w-56`}>
            {INTERVIEW_PLATFORMS.map((name) => <option key={name}>{name}</option>)}
          </select>
        </Row>
        {draft.links.map((link, index) => {
          const number = index + 1;
          const message = touched || link.url ? rowProblem(link) : "";
          return (
            <div key={link.key} className="space-y-2 px-4 py-3" data-testid="meeting-link">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-800">{number}.</span>
                <select aria-label={`Link ${number} platform`} value={link.platform} onChange={(event) => setLink(link.key, { platform: event.target.value })} className={inputClass}>
                  {INTERVIEW_PLATFORMS.map((name) => <option key={name}>{name}</option>)}
                </select>
                <input aria-label={`Link ${number} label`} value={link.label} maxLength={60} placeholder="Label (optional)" onChange={(event) => setLink(link.key, { label: event.target.value })} className={`${inputClass} min-w-32 flex-1`} />
                <label className="flex items-center gap-1.5 text-sm text-slate-700">
                  <input type="checkbox" aria-label={`Link ${number} enabled`} checked={link.enabled} onChange={(event) => setLink(link.key, { enabled: event.target.checked })} />Enabled
                </label>
                <Button size="sm" variant="secondary" icon={Trash2} aria-label={`Delete link ${number}`} onClick={() => removeLink(link)}>Delete</Button>
              </div>
              <input type="url" aria-label={`Meeting link ${number}`} aria-invalid={Boolean(message) || undefined} value={link.url} maxLength={500} autoComplete="off" placeholder={platformLinkHint(link.platform)} onChange={(event) => setLink(link.key, { url: event.target.value })} className={`${inputClass} w-full`} />
              {message && <span className="block text-xs text-amber-700">{message}</span>}
            </div>
          );
        })}
        {!draft.links.length && <Row title="No links yet" description="Add the call links to be used for interviews." />}
        <div className="flex flex-wrap gap-2 px-4 py-3.5">
          {INTERVIEW_PLATFORMS.map((platform) => <Button key={platform} size="sm" variant="secondary" icon={Plus} onClick={() => addLink(platform)}>{ADD_LABELS[platform]}</Button>)}
        </div>
        <label className="block px-4 py-3.5"><span className="mb-1 block text-sm font-semibold text-slate-800">Instructions for candidates</span>
          <textarea aria-label="Instructions for candidates" rows={3} maxLength={2000} value={draft.instructions} onChange={(event) => change({ instructions: event.target.value })} placeholder="Included in the invitation email" className={`${inputClass} w-full`} />
        </label>
        <Row title="Invitation wording" description="Invitations use your approved “Interview scheduled” email template."><Link to="/settings/automation" className="action-btn">Edit template</Link></Row>
      </Group>

      <Group title="Unavailable dates">
        <div className="flex flex-wrap items-end gap-2 px-4 py-3.5">
          <label className="text-xs font-semibold text-slate-500">Date<input type="date" value={blocked.date} onChange={(event) => setBlocked({ ...blocked, date: event.target.value })} className={`mt-1 block ${inputClass}`} /></label>
          <label className="min-w-40 flex-1 text-xs font-semibold text-slate-500">Reason (optional)<input value={blocked.reason} maxLength={120} onChange={(event) => setBlocked({ ...blocked, reason: event.target.value })} placeholder="Holiday, interviewer away…" className={`mt-1 block w-full ${inputClass}`} /></label>
          <Button size="sm" variant="secondary" onClick={addDate} disabled={!blocked.date}>Add date</Button>
        </div>
        {draft.blockedDates.length ? draft.blockedDates.map((item) => (
          <Row key={item.date} icon={CalendarOff} title={dayLabel(item.date)} description={item.reason || "Unavailable"}>
            <Button size="sm" variant="secondary" aria-label={`Remove ${item.date}`} onClick={() => change({ blockedDates: draft.blockedDates.filter((other) => other.date !== item.date) })}>Remove</Button>
          </Row>
        )) : <Row title="No unavailable dates" description="Add public holidays or days when interviews cannot be held." />}
      </Group>

      <p className="text-xs text-slate-500">Changes apply to interviews not yet created. Interviews already booked are never moved.</p>
      {saveError && <p role="alert" className="alert alert-error">{saveError}</p>}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {changed && <span className="text-xs text-amber-700">Unsaved changes</span>}
        <Button icon={Save} onClick={save} loading={saving} disabled={!changed}>Save scheduling settings</Button>
      </div>
    </>
  );
}
