import { useCallback, useEffect, useState } from "react";
import { FileText, RefreshCw, RotateCcw, Save, Zap } from "lucide-react";
import { toast } from "../utils/toast";
import {
  getAutomationDeliveries,
  getAutomationSettings,
  getRecruitmentTemplates,
  restoreRecruitmentTemplate,
  retryAutomationEvent,
  saveAutomationSettings,
  saveRecruitmentTemplate,
  sendApplicationAcknowledgement,
  sendInterviewInvitation,
} from "../api/recruitmentApi";
import { EVENT_LABELS, renderSample, unknownPlaceholders } from "../utils/communication";
import Button from "./ui/Button";
import StatusBadge from "./ui/StatusBadge";
import Collapsible from "./ui/Collapsible";
import Pagination from "./ui/Pagination";
import { usePagination } from "../utils/usePagination";
import { Loading } from "./ui/Loader";
import { confirmAction } from "../utils/confirm";
import { formatDateTime } from "../utils/userTime.js";
import LoadError from "./ui/LoadError";

const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const when = (value) => {
  const date = new Date(value || "");
  return Number.isFinite(date.getTime()) ? formatDateTime(date) : "—";
};

const TemplateEditor = ({ template, sampleValues, onSaved }) => {
  const [draft, setDraft] = useState({ name: template.name, subject: template.subject, body: template.body });
  const [saving, setSaving] = useState(false);
  const dirty = draft.name !== template.name || draft.subject !== template.subject || draft.body !== template.body;
  const aliases = template.aliases || {};
  const unknown = unknownPlaceholders(`${draft.subject}\n${draft.body}`, template.placeholders, aliases);
  // The bulk interview email offers the PDF names ({{FirstName}}); other templates the
  // snake_case names. Both spellings are accepted everywhere.
  const insertName = (name) => (template.kind === "bulk_interview_invitation"
    ? Object.keys(aliases).find((alias) => aliases[alias] === name && /^[A-Z]/.test(alias)) || name
    : name);

  const save = async () => {
    setSaving(true);
    try {
      const response = await saveRecruitmentTemplate(template.kind, { ...draft, enabled: template.enabled });
      onSaved(response.data.data);
      toast.success(`${draft.name} saved`, { theme: "dark" });
    } catch (error) {
      toast.error(errorOf(error, "The template could not be saved."), { theme: "dark" });
    } finally { setSaving(false); }
  };
  const restore = async () => {
    if (!(await confirmAction("Your edits to it will be replaced. The on/off setting is kept.", { title: "Restore the default wording for this template?", confirmLabel: "Restore default", tone: "danger" }))) return;
    setSaving(true);
    try {
      const response = await restoreRecruitmentTemplate(template.kind);
      onSaved(response.data.data);
      toast.success("Default wording restored", { theme: "dark" });
    } catch (error) {
      toast.error(errorOf(error, "The default could not be restored."), { theme: "dark" });
    } finally { setSaving(false); }
  };
  const insert = (name) => setDraft((value) => ({ ...value, body: `${value.body}{{${name}}}` }));

  return (
    <Collapsible ariaLabel={`${template.label} template`} title={template.label} icon={FileText} description={`Sent when: ${template.trigger}`} meta={`Version ${template.version}${template.updatedBy ? ` · edited by ${template.updatedBy}` : ""}`}>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Template name</span>
            <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} maxLength={100} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          </label>
          <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Subject</span>
            <input value={draft.subject} onChange={(event) => setDraft({ ...draft, subject: event.target.value })} maxLength={300} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          </label>
          <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Message</span>
            <textarea value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} rows={12} maxLength={10000} className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs leading-5" />
          </label>
          <div>
            <p className="mb-1 text-xs font-semibold text-slate-500">Placeholders (click to add)</p>
            <div className="flex flex-wrap gap-1">
              {template.placeholders.map((name) => (
                <button key={name} type="button" onClick={() => insert(insertName(name))} className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 hover:bg-teal-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
                  {`{{${insertName(name)}}}`}{template.optionalPlaceholders?.includes(name) ? " (optional)" : ""}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-slate-500">If a required value is missing for a candidate, the email is not sent and the reason is recorded. A line with an empty optional value is left out.</p>
          </div>
          {unknown.length > 0 && <p role="alert" className="text-xs text-red-700">Unknown placeholder{unknown.length > 1 ? "s" : ""}: {unknown.join(", ")}. Use one of the placeholders listed above before saving.</p>}
          <div className="flex flex-wrap gap-2">
            <Button icon={Save} onClick={save} loading={saving} disabled={!dirty || unknown.length > 0}>Save template</Button>
            {dirty && <Button variant="secondary" onClick={() => setDraft({ name: template.name, subject: template.subject, body: template.body })}>Discard changes</Button>}
            <Button variant="secondary" icon={RotateCcw} onClick={restore} disabled={saving}>Restore default</Button>
          </div>
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold text-slate-500">Preview with sample data (not sent)</p>
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-sm" data-testid={`${template.kind}-preview`}>
            <p className="mb-2 inline-block rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">PREVIEW · sample values</p>
            <p className="mb-3 font-semibold text-slate-800">{renderSample(draft.subject, sampleValues, aliases, template.placeholders).replace(/[\r\n]+/g, " ")}</p>
            <div className="whitespace-pre-wrap leading-6 text-slate-700">{renderSample(draft.body, sampleValues, aliases, template.placeholders)}</div>
          </div>
        </div>
      </div>
    </Collapsible>
  );
};

const DeliveryLog = ({ refreshKey }) => {
  const [state, setState] = useState({ key: null, rows: [], error: "" });
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(null);
  const pagination = usePagination(state.rows, { storageKey: "email-deliveries" });
  const key = `${refreshKey}:${refresh}`;
  useEffect(() => {
    let current = true;
    getAutomationDeliveries()
      .then((response) => { if (current) setState({ key, rows: response.data.data || [], error: "" }); })
      .catch((error) => { if (current) setState({ key, rows: [], error: errorOf(error, "Delivery records could not be loaded.") }); });
    return () => { current = false; };
  }, [key]);

  const retry = async (row) => {
    if (!(await confirmAction("This emails a real person.", { title: "Send this email now?", confirmLabel: "Send email" }))) return;
    setBusy(row.id);
    try {
      const response = row.source === "event" ? await retryAutomationEvent(row.id)
        : row.source === "application" ? await sendApplicationAcknowledgement(row.applicationId || row.id)
          : await sendInterviewInvitation(row.id, { resend: row.status === "Sent" });
      const result = response.data.data;
      toast[result.status === "Sent" ? "success" : "info"](result.status === "Sent" ? "Email sent" : result.reason || result.status, { theme: "dark" });
      setRefresh((count) => count + 1);
    } catch (error) {
      toast.error(errorOf(error, "The email could not be sent."), { theme: "dark" });
    } finally { setBusy(null); }
  };

  return (
    <Collapsible ariaLabel="Automated email deliveries" title="Automated email deliveries" actions={<Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => setRefresh((count) => count + 1)}>Refresh</Button>}>
      {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      <div className="relative overflow-x-auto rounded-xl border border-slate-200">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr><th className="px-3 py-2">Event</th><th className="px-3 py-2">Candidate</th><th className="px-3 py-2">Job</th><th className="px-3 py-2">Recipient</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Attempts</th><th className="px-3 py-2">Last attempt</th><th className="px-3 py-2"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pagination.pageItems.map((row) => (
              <tr key={`${row.source}-${row.id}`} data-testid="delivery-row">
                <td className="px-3 py-2 text-xs font-semibold text-slate-700">{EVENT_LABELS[row.eventType] || row.eventType}{row.templateVersion ? ` · v${row.templateVersion}` : ""}</td>
                <td className="px-3 py-2 text-xs text-slate-600">{row.candidateName || "—"}</td>
                <td className="px-3 py-2 text-xs text-slate-600">{row.jobTitle || "—"}</td>
                <td className="px-3 py-2 text-xs text-slate-600">{row.recipient || "—"}</td>
                <td className="px-3 py-2">
                  <span className="flex flex-col items-start gap-0.5">
                    <StatusBadge status={row.status} />
                    {row.outdated && <StatusBadge tone="amber">Outdated: details changed</StatusBadge>}
                    {row.reason && <span className="text-[11px] text-slate-500">{row.reason}</span>}
                  </span>
                </td>
                <td className="px-3 py-2 text-xs text-slate-600">{row.attempts}</td>
                <td className="px-3 py-2 text-xs text-slate-600">{when(row.lastAttemptAt)}</td>
                <td className="px-3 py-2">
                  {(["Failed", "Not sent", "Needs configuration"].includes(row.status) || (row.source === "interview" && row.outdated)) && (
                    <Button size="sm" variant="secondary" icon={RotateCcw} onClick={() => retry(row)} loading={busy === row.id}>{row.outdated ? "Resend" : "Retry"}</Button>
                  )}
                </td>
              </tr>
            ))}
            {state.key === key && !state.error && !state.rows.length && <tr><td colSpan={8} className="px-3 py-4 text-sm text-slate-500">No automated emails have been processed yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <Pagination pagination={pagination} noun="deliveries" className="!px-0 !pb-0" />
    </Collapsible>
  );
};

// Email Templates & Automation: the four automated emails, each with its own switch and template.
const RecruitmentEmailTemplates = () => {
  const [state, setState] = useState({ loaded: false, templates: [], settings: null, error: "" });
  const [hrContact, setHrContact] = useState("");
  const [recruiterPhone, setRecruiterPhone] = useState("");
  const [busy, setBusy] = useState(null);
  const [logKey, setLogKey] = useState(0);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    Promise.all([getRecruitmentTemplates(), getAutomationSettings()])
      .then(([templates, settings]) => {
        if (!current) return;
        setState({ loaded: true, templates: templates.data.data || [], settings: settings.data.data, error: "" });
        setHrContact(settings.data.data.hrContact || "");
        setRecruiterPhone(settings.data.data.recruiterPhone || "");
      })
      .catch((error) => { if (current) setState({ loaded: true, templates: [], settings: null, error: errorOf(error, "Templates could not be loaded.") }); });
    return () => { current = false; };
  }, [attempt]);

  const replace = useCallback((saved) => setState((current) => ({
    ...current,
    templates: current.templates.map((template) => (template.kind === saved.kind ? saved : template)),
  })), []);

  const toggle = async (template) => {
    const enabling = !template.enabled;
    if (enabling && !(await confirmAction(`From now on the HRMS will email candidates automatically when: ${template.trigger}`, { title: `Turn on "${template.label}"?`, confirmLabel: "Turn on" }))) return;
    setBusy(template.kind);
    try {
      const response = await saveRecruitmentTemplate(template.kind, { name: template.name, subject: template.subject, body: template.body, enabled: enabling });
      replace(response.data.data);
      toast.success(`${template.label} ${enabling ? "turned on" : "turned off"}`, { theme: "dark" });
    } catch (error) {
      toast.error(errorOf(error, "The automation could not be changed."), { theme: "dark" });
    } finally { setBusy(null); }
  };

  const saveContact = async () => {
    setBusy("contact");
    try {
      const response = await saveAutomationSettings({ hrContact, recruiterPhone });
      setHrContact(response.data.data.hrContact);
      setRecruiterPhone(response.data.data.recruiterPhone || "");
      toast.success("Contact details saved", { theme: "dark" });
    } catch (error) {
      toast.error(errorOf(error, "The HR contact could not be saved."), { theme: "dark" });
    } finally { setBusy(null); }
  };

  return (
    <div className="space-y-5">
      {!state.loaded && <Loading variant="rows" label="Loading email templates…" />}
      {state.error && <LoadError message={state.error} onRetry={() => { setState({ loaded: false, templates: [], settings: null, error: "" }); setAttempt((count) => count + 1); }} />}
      {state.loaded && !state.error && (
        <>
          <Collapsible ariaLabel="Automations" title="Automations" icon={Zap} description="Each automated email is switched on separately. Each is sent at most once per event, and never twice for the same application or interview.">
            <div className="relative overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-2">Automation</th><th className="px-3 py-2">Sent when</th><th className="px-3 py-2">Status</th><th className="px-3 py-2"><span className="sr-only">Switch</span></th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {state.templates.filter((template) => !template.managedBy).map((template) => (
                    <tr key={template.kind} data-testid="automation-row">
                      <td className="px-3 py-2 font-semibold text-slate-800">{template.label}</td>
                      <td className="px-3 py-2 text-xs text-slate-600">{template.trigger}</td>
                      <td className="px-3 py-2"><StatusBadge tone={template.enabled ? "green" : "slate"}>{template.enabled ? "On" : "Off"}</StatusBadge></td>
                      <td className="px-3 py-2">
                        <Button size="sm" variant={template.enabled ? "secondary" : "primary"} onClick={() => toggle(template)} loading={busy === template.kind} aria-label={`${template.enabled ? "Turn off" : "Turn on"} ${template.label}`}>
                          {template.enabled ? "Turn off" : "Turn on"}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
              <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">HR contact details for {"{{hr_contact}}"} (optional)</span>
                <input value={hrContact} onChange={(event) => setHrContact(event.target.value)} maxLength={500} placeholder="e.g. recruiting@company.com · +94 11 000 0000" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
              </label>
              <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Recruiter phone for {"{{RecruiterPhone}}"} (optional)</span>
                <input value={recruiterPhone} onChange={(event) => setRecruiterPhone(event.target.value)} maxLength={40} placeholder="e.g. +94 11 000 0000" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
              </label>
              <Button variant="secondary" icon={Save} onClick={saveContact} loading={busy === "contact"}>Save contact details</Button>
            </div>
          </Collapsible>

          {state.templates.map((template) => (
            <TemplateEditor key={`${template.kind}-${template.version}`} template={template} sampleValues={state.settings?.sampleValues || {}} onSaved={(saved) => { replace(saved); setLogKey((count) => count + 1); }} />
          ))}

          <DeliveryLog refreshKey={logKey} />
        </>
      )}
    </div>
  );
};

export default RecruitmentEmailTemplates;
