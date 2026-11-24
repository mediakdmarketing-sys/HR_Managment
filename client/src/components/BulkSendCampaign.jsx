import { useEffect, useMemo, useState } from "react";
import { NoResultsArt } from "./ui/Art";
import { Link } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Eye, Mail, Search, Send, Users } from "lucide-react";
import {
  getCommunicationStatus,
  getEligibleInterviewCandidates,
  getRecruitmentRows,
  getRecruitmentTemplates,
  previewCampaign,
  startCampaign,
} from "../api/recruitmentApi";
import {
  APPLICATION_STATUSES, CAMPAIGN_PLACEHOLDERS, CHANNEL_OPTIONS, newConfirmationKey, RECIPIENT_GROUPS,
} from "../utils/communication";
import { filterEligibleCandidates } from "../utils/recruitmentNotices";
import Button from "./ui/Button";
import StatusBadge from "./ui/StatusBadge";
import ProviderStatusPanel from "./ProviderStatusPanel";
import Pagination from "./ui/Pagination";
import { usePagination } from "../utils/usePagination";
import { Loading } from "./ui/Loader";

const inputClass = "w-full rounded-xl border border-slate-200 px-3 py-2 text-sm";
const labelClass = "mb-1 block text-xs font-semibold text-slate-500";
const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;

const Section = ({ title, icon: Icon, children, aside }) => (
  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-base font-bold text-slate-800">{Icon && <Icon size={17} className="text-teal-700" />} {title}</h2>
      {aside}
    </div>
    {children}
  </section>
);

const Decision = ({ decision }) => {
  if (!decision) return <span className="text-xs text-slate-400">—</span>;
  if (decision.eligible) return <StatusBadge status="Sent" tone="green">Will send</StatusBadge>;
  return (
    <span className="flex flex-col items-start gap-0.5">
      <StatusBadge tone={decision.notConfigured ? "slate" : "amber"}>{decision.notConfigured ? "Not configured" : "Excluded"}</StatusBadge>
      <span className="text-[11px] text-slate-500">{decision.reason}</span>
    </span>
  );
};

// Bulk Send: compose -> review recipients (checked by the server) -> confirm -> send.
const BulkSendCampaign = () => {
  const [form, setForm] = useState({
    name: "", description: "", channel: "email", recipientGroup: "all", jobId: "", applicationStatus: "Shortlisted",
    subject: "", emailBody: "",
  });
  const [selectedIds, setSelectedIds] = useState([]);
  const [search, setSearch] = useState("");
  const [sources, setSources] = useState({ candidates: [], jobs: [], templates: [], status: null, loaded: false });
  const [step, setStep] = useState("compose"); // compose | review | done
  const [preview, setPreview] = useState(null);
  const [simulateOnly, setSimulateOnly] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [confirmationKey, setConfirmationKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  useEffect(() => {
    let current = true;
    Promise.all([
      getEligibleInterviewCandidates(),
      getRecruitmentRows("recruitmentJobs"),
      getRecruitmentTemplates().catch(() => ({ data: { data: [] } })),
      getCommunicationStatus().catch(() => ({ data: { data: null } })),
    ]).then(([candidates, jobs, templates, status]) => {
      if (!current) return;
      setSources({
        candidates: candidates.data.data || [],
        jobs: jobs.data.data || [],
        templates: templates.data.data || [],
        status: status.data.data,
        loaded: true,
      });
    }).catch((loadError) => { if (current) setError(errorOf(loadError, "Bulk Send could not be loaded.")); });
    return () => { current = false; };
  }, []);

  const set = (key) => (event) => { setForm((value) => ({ ...value, [key]: event.target.value })); setStep("compose"); };
  const payload = { ...form, jobId: form.jobId || null, candidateIds: form.recipientGroup === "manual" ? selectedIds : [] };
  const visibleCandidates = useMemo(() => filterEligibleCandidates(sources.candidates, { search, jobId: form.jobId }), [sources.candidates, search, form.jobId]);

  const toggle = (id) => setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  const insert = (field, name) => setForm((value) => ({ ...value, [field]: `${value[field]}{{${name}}}` }));

  const runPreview = async () => {
    setBusy(true); setError("");
    try {
      const response = await previewCampaign({ ...payload, dryRun: simulateOnly });
      setPreview(response.data.data);
      setStep("review");
    } catch (previewError) {
      setError(errorOf(previewError, "The recipients could not be checked."));
    } finally { setBusy(false); }
  };

  const openConfirmation = () => {
    setConfirmationKey(newConfirmationKey()); // one key per confirmation: a double click cannot start two campaigns
    setConfirmed(false);
    setConfirming(true);
  };

  const send = async () => {
    setBusy(true); setError("");
    try {
      const response = await startCampaign({ ...payload, confirmationKey, dryRun: simulateOnly });
      setResult(response.data.data);
      setConfirming(false);
      setStep("done");
    } catch (sendError) {
      setError(errorOf(sendError, "The campaign could not be started."));
      setConfirming(false);
    } finally { setBusy(false); }
  };

  const summary = preview?.summary;
  const previewPages = usePagination(preview?.recipients || [], { resetKey: `${preview?.recipients?.length || 0}` });

  if (step === "done" && result) {
    return (
      <Section title="Campaign started" icon={CheckCircle2}>
        <p className="text-sm text-slate-700">
          {simulateOnly
            ? "This was a test run: deliveries are recorded as Simulated and nobody was contacted."
            : "Deliveries are being processed in the background. Results appear per recipient and per channel in Bulk Send History."}
          {result.created === false && " (This confirmation had already started the campaign, so it was not started twice.)"}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link to="/recruitment/conversations/send-history" className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-teal-800">View in Bulk Send History</Link>
          <Button variant="secondary" onClick={() => { setStep("compose"); setResult(null); setPreview(null); }}>Create another campaign</Button>
        </div>
      </Section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Email and WhatsApp shown separately; "connected" only after a connection check. */}
      <ProviderStatusPanel channels={["email", "whatsapp"]} compact />
      {!sources.loaded && !error && <Loading label="Loading Bulk Send…" />}

      <div className="grid gap-5 xl:grid-cols-2">
        <Section title="Campaign" icon={Send}>
          <div className="space-y-3">
            <label className="block"><span className={labelClass}>Campaign name</span>
              <input value={form.name} onChange={set("name")} maxLength={120} className={inputClass} placeholder="e.g. November interview update" />
            </label>
            <label className="block"><span className={labelClass}>Description (optional)</span>
              <input value={form.description} onChange={set("description")} maxLength={500} className={inputClass} />
            </label>
            <fieldset>
              <legend className={labelClass}>Delivery channel</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {CHANNEL_OPTIONS.map((option) => (
                  <label key={option.id} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm ${form.channel === option.id ? "border-teal-300 bg-teal-50 text-teal-800" : "border-slate-200 text-slate-700"}`}>
                    <input type="radio" name="channel" value={option.id} checked={form.channel === option.id} onChange={set("channel")} /> {option.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block"><span className={labelClass}>Recipients</span>
                <select value={form.recipientGroup} onChange={set("recipientGroup")} className={inputClass}>
                  {RECIPIENT_GROUPS.map((group) => <option key={group.id} value={group.id}>{group.label}</option>)}
                </select>
              </label>
              <label className="block"><span className={labelClass}>{form.recipientGroup === "job" ? "Job" : "Related job (optional)"}</span>
                <select value={form.jobId} onChange={set("jobId")} className={inputClass}>
                  <option value="">{form.recipientGroup === "job" ? "Choose a job" : "No specific job"}</option>
                  {sources.jobs.map((job) => <option key={job.id} value={job.id}>{job.title}</option>)}
                </select>
              </label>
              {form.recipientGroup === "status" && (
                <label className="block"><span className={labelClass}>Application status</span>
                  <select value={form.applicationStatus} onChange={set("applicationStatus")} className={inputClass}>
                    {APPLICATION_STATUSES.map((value) => <option key={value}>{value}</option>)}
                  </select>
                </label>
              )}
            </div>
            {form.recipientGroup === "manual" && (
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <label className="relative block min-w-48 flex-1">
                    <span className="sr-only">Search candidates</span>
                    <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, email or job" className={`${inputClass} pl-8`} />
                  </label>
                  <span className="text-xs text-slate-500" data-testid="manual-selected-count">{selectedIds.length} selected</span>
                  <Button size="sm" variant="secondary" onClick={() => setSelectedIds((current) => [...new Set([...current, ...visibleCandidates.map((item) => item.candidateId)])])}>Select all shown</Button>
                </div>
                <ul className="max-h-56 space-y-1 overflow-y-auto">
                  {visibleCandidates.map((candidate) => (
                    <li key={candidate.candidateId}>
                      <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-slate-50">
                        <input type="checkbox" checked={selectedIds.includes(candidate.candidateId)} onChange={() => toggle(candidate.candidateId)} aria-label={`Select ${candidate.name}`} />
                        <span className="min-w-0 flex-1 truncate"><strong className="text-slate-700">{candidate.name}</strong> <span className="text-xs text-slate-500">{candidate.email || "no email"} · {candidate.applications.map((item) => item.jobTitle).join(", ") || "no application"}</span></span>
                      </label>
                    </li>
                  ))}
                  {sources.loaded && !visibleCandidates.length && <li className="flex flex-col items-center gap-2 py-4 text-sm text-slate-500"><NoResultsArt />No candidates match.</li>}
                </ul>
              </div>
            )}
          </div>
        </Section>

        <Section title="Content" icon={Mail}>
          <div className="space-y-3">
            {(
              <>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="block min-w-48 flex-1"><span className={labelClass}>Start from an email template (optional)</span>
                    <select defaultValue="" onChange={(event) => {
                      const template = sources.templates.find((item) => item.kind === event.target.value);
                      if (template) setForm((value) => ({ ...value, subject: template.subject, emailBody: template.body }));
                    }} className={inputClass}>
                      <option value="">Write a new email</option>
                      {sources.templates.map((template) => <option key={template.kind} value={template.kind}>{template.name}</option>)}
                    </select>
                  </label>
                </div>
                <label className="block"><span className={labelClass}>Email subject</span>
                  <input value={form.subject} onChange={set("subject")} maxLength={300} className={inputClass} />
                </label>
                <label className="block"><span className={labelClass}>Email message</span>
                  <textarea value={form.emailBody} onChange={set("emailBody")} rows={7} maxLength={20000} className={`${inputClass} leading-6`} />
                </label>
              </>
            )}
            <div>
              <p className={labelClass}>Personalisation (click to add to the email)</p>
              <div className="flex flex-wrap gap-1">
                {CAMPAIGN_PLACEHOLDERS.map((name) => (
                  <button key={name} type="button" onClick={() => insert("emailBody", name)} className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 hover:bg-teal-50 hover:text-teal-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
                    {`{{${name}}}`}
                  </button>
                ))}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">A recipient whose data is missing for a placeholder is left out of that channel and listed with the reason; nothing is sent with a blank or invented value.</p>
            </div>
          </div>
        </Section>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={simulateOnly} onChange={(event) => { setSimulateOnly(event.target.checked); setStep("compose"); }} /> Test only: record deliveries as Simulated, contact nobody
        </label>
        <Button icon={Eye} onClick={runPreview} loading={busy && step === "compose"} disabled={!sources.loaded}>Preview recipients</Button>
        {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
      </div>

      {step === "review" && preview && (
        <Section
          title="Review recipients"
          icon={Users}
          aside={<Button icon={Send} onClick={openConfirmation} disabled={!summary.deliveryAttempts && !preview.recipients.some((item) => item.emailDecision?.notConfigured)}>Continue to confirmation</Button>}
        >
          <dl className="mb-4 grid gap-2 text-sm sm:grid-cols-3 lg:grid-cols-5" data-testid="campaign-summary">
            {[["Selected", summary.selected], ["Eligible", summary.eligible], ["Excluded", summary.excluded], ["Emails", summary.emailCount], ["Delivery attempts", summary.deliveryAttempts]].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-500">{label}</dt><dd className="text-lg font-bold text-slate-800">{value}</dd></div>
            ))}
          </dl>
          {preview.channelsReady.email === false && (
            <p className="mb-3 flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800"><AlertTriangle size={15} className="shrink-0" /> Email delivery (SMTP) is not configured, so emails will be recorded as “Not configured”.</p>
          )}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr><th className="px-3 py-2">Candidate</th><th className="px-3 py-2">Job</th><th className="px-3 py-2">Email</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {previewPages.pageItems.map((recipient) => (
                  <tr key={recipient.candidateId} data-testid="preview-recipient">
                    <td className="px-3 py-2"><span className="font-semibold text-slate-800">{recipient.name}</span><span className="block text-xs text-slate-500">{recipient.email || "no email"}</span></td>
                    <td className="px-3 py-2 text-xs text-slate-600">{recipient.jobTitle || "—"}</td>
                    <td className="px-3 py-2"><Decision decision={recipient.emailDecision} /></td>
                  </tr>
                ))}
                {!preview.recipients.length && <tr><td colSpan={4} className="px-3 py-4 text-center text-sm text-slate-500"><div className="table-state"><NoResultsArt size="small" />No candidates match these recipients.</div></td></tr>}
              </tbody>
            </table>
          </div>
          <Pagination pagination={previewPages} noun="recipients" className="!px-0" />
          {preview.sample && (
            <div className="mt-4 grid gap-3 lg:grid-cols-2">
              {preview.sample.email && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm" data-testid="campaign-email-preview">
                  <p className="mb-1 text-xs font-semibold text-slate-500">Email preview for {preview.sample.name}</p>
                  <p className="font-semibold text-slate-800">{preview.sample.email.subject}</p>
                  <p className="mt-2 whitespace-pre-wrap text-slate-700">{preview.sample.email.body}</p>
                </div>
              )}
            </div>
          )}
        </Section>
      )}

      {confirming && preview && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4" role="presentation">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl" role="dialog" aria-modal="true" aria-labelledby="campaign-confirm-title">
            <h2 id="campaign-confirm-title" className="text-lg font-bold text-slate-800">Confirm campaign</h2>
            <dl className="mt-3 space-y-1 text-sm text-slate-700">
              <div><dt className="inline font-semibold">Campaign: </dt><dd className="inline">{form.name}</dd></div>
              <div><dt className="inline font-semibold">Channels: </dt><dd className="inline">{CHANNEL_OPTIONS.find((option) => option.id === form.channel)?.label}</dd></div>
              <div><dt className="inline font-semibold">Recipients: </dt><dd className="inline">{summary.eligible} of {summary.selected} selected ({summary.excluded} excluded)</dd></div>
              <div><dt className="inline font-semibold">Emails: </dt><dd className="inline">{summary.emailCount}</dd></div>
              <div><dt className="inline font-semibold">Delivery attempts: </dt><dd className="inline">{summary.deliveryAttempts}</dd></div>
            </dl>
            <p className={`mt-3 rounded-lg p-3 text-xs ${simulateOnly ? "bg-slate-100 text-slate-700" : "bg-amber-50 text-amber-800"}`}>
              {simulateOnly ? "Test run: deliveries are recorded as Simulated. Nobody is contacted." : "This contacts real candidates. Each recipient receives it at most once."}
            </p>
            <label className="mt-3 flex items-start gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1" />
              I have reviewed the recipients and content{simulateOnly ? "" : " and want to send this campaign"}.
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirming(false)}>Cancel</Button>
              <Button icon={Send} onClick={send} loading={busy} disabled={!confirmed}>{simulateOnly ? "Run test campaign" : "Send campaign"}</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BulkSendCampaign;
