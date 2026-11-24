// Interview reminders in plain words: when they go out, what HR gets and what candidates get.
// The stored settings and how reminders are created and sent are unchanged.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Bell, BellRing, Clock, Mail, MessageCircle, Save, ShieldCheck, Users, UserRound } from "lucide-react";
import { toast } from "../utils/toast";
import { getReminderSettings, saveReminderSettings } from "../api/recruitmentApi";
import { REMINDER_TIMING_OPTIONS, toggleTiming } from "../utils/reminders";
import Button from "./ui/Button";
import Collapsible from "./ui/Collapsible";
import Switch from "./ui/Switch";
import { Loading } from "./ui/Loader";
import { confirmAction } from "../utils/confirm";

const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const KEYS = ["offsetsMinutes", "hrInApp", "hrEmail", "candidateEmail", "candidateWhatsapp"];
const joined = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0] || "");

const Channel = ({ icon: Icon, title, label, checked, onChange, children }) => (
  <div className="flex items-start gap-3 py-3">
    <span className={`grid h-9 w-9 shrink-0 place-content-center rounded-xl ${checked ? "bg-teal-50 text-teal-700" : "bg-slate-100 text-slate-500"}`}><Icon size={17} aria-hidden="true" /></span>
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-semibold text-slate-800">{title}</span>
      <span className="mt-0.5 block text-xs leading-5 text-slate-500">{children}</span>
    </span>
    <Switch checked={checked} onChange={onChange} label={label} />
  </div>
);

const Card = ({ icon: Icon, title, description, children }) => (
  <section className="rounded-2xl border border-slate-200 p-4" aria-label={title}>
    <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800"><Icon size={16} className="text-teal-700" aria-hidden="true" />{title}</h3>
    <p className="mt-0.5 text-xs text-slate-500">{description}</p>
    <div className="mt-1 divide-y divide-slate-100">{children}</div>
  </section>
);

const ReminderSettings = () => {
  const [state, setState] = useState({ loaded: false, saved: null, error: "" });
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    getReminderSettings()
      .then((response) => {
        const data = response.data?.data;
        if (!current) return;
        if (!Array.isArray(data?.offsetsMinutes)) return setState({ loaded: true, saved: null, error: "Reminder settings could not be loaded." });
        setDraft(data);
        return setState({ loaded: true, saved: data, error: "" });
      })
      .catch((error) => { if (current) setState({ loaded: true, saved: null, error: errorOf(error, "Reminder settings could not be loaded.") }); });
    return () => { current = false; };
  }, [attempt]);

  const flag = (key) => (value) => setDraft((current) => ({ ...current, [key]: value }));
  const changed = Boolean(draft && state.saved) && KEYS.some((key) => String(draft[key]) !== String(state.saved[key]));
  const enablingCandidates = draft && state.saved && ((draft.candidateEmail && !state.saved.candidateEmail) || (draft.candidateWhatsapp && !state.saved.candidateWhatsapp));

  const save = async () => {
    if (saving) return undefined;
    if (!draft.offsetsMinutes.length) return toast.error("Choose at least one reminder time.", { theme: "dark" });
    if (enablingCandidates && !(await confirmAction("Candidates will be contacted automatically before their interviews.", { title: "Turn on candidate reminders?", confirmLabel: "Turn on" }))) return undefined;
    setSaving(true);
    try {
      const response = await saveReminderSettings(Object.fromEntries(KEYS.map((key) => [key, draft[key]])));
      const { synced, ...saved } = response.data.data;
      setState((value) => ({ ...value, saved: { ...value.saved, ...saved } }));
      setDraft((value) => ({ ...value, ...saved }));
      toast.success(`Reminder settings saved${synced ? ` (${synced.created} reminders added, ${synced.cancelled} removed for upcoming interviews)` : ""}`, { theme: "dark" });
    } catch (error) {
      toast.error(errorOf(error, "Reminder settings could not be saved."), { theme: "dark" });
    } finally { setSaving(false); }
    return undefined;
  };

  const providers = state.saved?.providers;
  const when = draft ? joined(REMINDER_TIMING_OPTIONS.filter((option) => draft.offsetsMinutes.includes(option.minutes)).map((option) => option.label.replace(" before", ""))) : "";
  const hrList = draft ? [draft.hrInApp && "a notification in the HRMS", draft.hrEmail && "an email to every active HR user"].filter(Boolean) : [];
  const candidateList = draft ? [draft.candidateEmail && "an email", draft.candidateWhatsapp && "a WhatsApp message (only if they have agreed to WhatsApp)"].filter(Boolean) : [];

  return (
    <Collapsible ariaLabel="Interview reminders" title="Schedule and recipients" icon={BellRing} description="Choose when reminders go out before an interview, and who receives them.">
      {!state.loaded && <Loading label="Loading reminder settings" />}
      {state.error && <div role="alert" className="alert alert-error flex flex-wrap items-center justify-between gap-2"><span>{state.error}</span><Button size="sm" variant="secondary" onClick={() => { setState({ loaded: false, saved: null, error: "" }); setAttempt((count) => count + 1); }}>Try again</Button></div>}
      {draft && (
        <div className="space-y-4">
          <p className="alert alert-info text-sm" data-testid="reminder-summary">
            {!draft.offsetsMinutes.length ? "Choose at least one reminder time." : (
              <>
                {when} before each interview: <strong>HR</strong> gets {hrList.length ? joined(hrList) : "nothing"}; <strong>candidates</strong> get {candidateList.length ? joined(candidateList) : "nothing"}.
              </>
            )}
          </p>

          <fieldset className="rounded-2xl border border-slate-200 p-4">
            <legend className="px-1 text-sm font-bold text-slate-800"><Clock size={15} className="mr-1.5 inline text-teal-700" aria-hidden="true" />When to remind (up to four)</legend>
            <div className="flex flex-wrap gap-2">
              {REMINDER_TIMING_OPTIONS.map((option) => {
                const on = draft.offsetsMinutes.includes(option.minutes);
                const full = !on && draft.offsetsMinutes.length >= 4;
                return (
                  <label key={option.minutes} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition ${on ? "border-teal-600 bg-teal-50 text-teal-800" : "border-slate-200 text-slate-600"} ${full ? "cursor-not-allowed opacity-50" : ""}`}>
                    <input type="checkbox" className="accent-teal-700" checked={on} disabled={full} onChange={() => setDraft((value) => ({ ...value, offsetsMinutes: toggleTiming(value.offsetsMinutes, option.minutes) }))} />
                    {option.label}
                  </label>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-slate-500">Counted back from the interview time. A rescheduled interview gets new reminders; a cancelled or finished one gets none.</p>
          </fieldset>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card icon={Users} title="Reminders for HR" description="For your team.">
              <Channel icon={Bell} title="Notification in the HRMS" label="In-app notification for HR" checked={draft.hrInApp} onChange={flag("hrInApp")}>Appears under the bell and in Notifications.</Channel>
              <Channel icon={Mail} title="Email to HR staff" label="Email to every active HR user" checked={draft.hrEmail} onChange={flag("hrEmail")}>Every active HR user receives it.</Channel>
            </Card>
            <Card icon={UserRound} title="Reminders for candidates" description="HR decides: they are sent only while switched on.">
              <Channel icon={Mail} title="Email reminder" label="Candidate email reminder" checked={draft.candidateEmail} onChange={flag("candidateEmail")}>
                Uses your “Candidate interview reminder” email. <Link to="/settings/automation" className="font-semibold text-teal-700 underline">Read or change the wording</Link>
              </Channel>
              <Channel icon={MessageCircle} title="WhatsApp reminder" label="Candidate WhatsApp reminder" checked={draft.candidateWhatsapp} onChange={flag("candidateWhatsapp")}>
                Only for candidates who have given consent. The message wording is fixed: it is the one WhatsApp (Meta) has approved for your company.
              </Channel>
            </Card>
          </div>

          {providers && (
            <div className="grid gap-2 text-xs sm:grid-cols-2" data-testid="reminder-providers">
              <p className={`rounded-xl p-3 ${providers.email.configured ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
                <strong>Email sending: {!providers.email.configured ? "not set up" : providers.email.realSendingAllowed === false ? "switched off on this machine" : "ready"}.</strong>{providers.email.configured && providers.email.realSendingAllowed === false && <> This is a development machine: nothing is actually sent until the server is set to send real messages on purpose.</>}{!providers.email.configured && <> Reminder emails cannot be sent until the company mailbox is set up in <Link to="/settings/email" className="font-semibold underline">Email Settings</Link>.</>}
              </p>
              <div className={`rounded-xl p-3 ${providers.whatsapp.configured ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-700"}`}>
                <p><strong>WhatsApp sending: {!providers.whatsapp.configured ? "not set up" : providers.whatsapp.realSendingAllowed === false ? "switched off on this machine" : "ready"}.</strong> {providers.whatsapp.configured ? "" : "WhatsApp reminders are not sent until your system administrator sets it up."}</p>
                {(!providers.whatsapp.configured || !providers.whatsapp.deliveryWebhookConfigured) && (
                  <details className="mt-1">
                    <summary className="cursor-pointer font-semibold">Details for the system administrator</summary>
                    <p className="mt-1 break-words">{providers.whatsapp.configured
                      ? `Delivery updates need ${providers.whatsapp.webhookMissing.join(", ")}.`
                      : `Needs ${providers.whatsapp.missing.join(", ")} and an approved ${providers.whatsapp.provider} template whose body uses, in order: ${providers.whatsapp.templateParameters.join(", ")}.`}</p>
                  </details>
                )}
              </div>
            </div>
          )}

          <p className="flex items-start gap-2 text-xs text-slate-500"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-teal-700" aria-hidden="true" />Each reminder is sent once. Turning a switch on or off takes effect when you save.</p>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {changed && <span className="text-xs text-amber-700">Unsaved changes</span>}
            <Button icon={Save} onClick={save} loading={saving} disabled={!changed}>Save reminder settings</Button>
          </div>
        </div>
      )}
    </Collapsible>
  );
};

export default ReminderSettings;
