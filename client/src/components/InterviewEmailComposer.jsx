import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Eye, Mail, Send, X } from "lucide-react";
import { getRecruitmentTemplates, previewCampaign, startCampaign } from "../api/recruitmentApi";
import { confirmationText, localInputToIso } from "../utils/applicantRanking";
import { canonicalPlaceholder, newConfirmationKey, unknownPlaceholders } from "../utils/communication";
import Button from "./ui/Button";
import StatusBadge from "./ui/StatusBadge";
import { useDiscardGuard } from "./ui/useDiscardGuard";
import { Loading } from "./ui/Loader";
import { getUserZone, timeZoneLabel } from "../utils/userTime.js";

const inputClass = "w-full rounded-xl border border-slate-200 px-3 py-2 text-sm";
const labelClass = "mb-1 block text-xs font-semibold text-slate-500";
const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;

/**
 * Sends the selected applicants the interview invitation email (PDF §7–§10). Interview invitations
 * go one email per candidate: From and To are the recruiting
 * mailbox and the candidate is the only BCC address. Sending changes only the separate
 * interview email status, never the application status.
 */
const InterviewEmailComposer = ({ job, candidateIds, status, onClose, onSent }) => {
  const [form, setForm] = useState({ subject: "", body: "", proposedAt: "" });
  const [loaded, setLoaded] = useState(false);
  const [preview, setPreview] = useState(null);
  const [simulateOnly, setSimulateOnly] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmationKey, setConfirmationKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  // An edited message is not dropped without asking; once sending has started nothing is lost.
  const { mayDiscard, panelProps } = useDiscardGuard(true, result);
  // The bulk template's placeholders and accepted spellings ({{FirstName}} = {{first_name}}).
  const [fields, setFields] = useState({ placeholders: [], aliases: {} });

  useEffect(() => {
    let current = true;
    getRecruitmentTemplates()
      .then((response) => {
        if (!current) return;
        const template = (response.data.data || []).find((item) => item.kind === "bulk_interview_invitation");
        setForm((value) => ({ ...value, subject: template?.subject || "", body: template?.body || "" }));
        setFields({ placeholders: template?.placeholders || [], aliases: template?.aliases || {} });
        setLoaded(true);
      })
      .catch((loadError) => { if (current) { setError(errorOf(loadError, "The invitation template could not be loaded.")); setLoaded(true); } });
    return () => { current = false; };
  }, []);

  const set = (key) => (event) => { setForm((value) => ({ ...value, [key]: event.target.value })); setPreview(null); };
  // Checked here as well as on the server, so a typo is shown before Preview.
  const unknown = fields.placeholders.length
    ? unknownPlaceholders(`${form.subject}\n${form.body}`, fields.placeholders, fields.aliases)
    : [];
  const usesInterviewTime = fields.placeholders.length > 0 && [...`${form.subject}\n${form.body}`.matchAll(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g)]
    .some((match) => ["interview_date", "interview_time"].includes(canonicalPlaceholder(match[1], fields.placeholders, fields.aliases)));
  const pdfName = (name) => Object.keys(fields.aliases).find((alias) => fields.aliases[alias] === name && /^[A-Z]/.test(alias)) || name;
  const insert = (name) => { setForm((value) => ({ ...value, body: `${value.body}{{${name}}}` })); setPreview(null); };
  const payload = () => ({
    name: `Interview invitations: ${job.title}`,
    recipientGroup: "manual",
    candidateIds,
    jobId: job.id,
    campaignType: "interview_invitation",
    channel: "email",
    subject: form.subject,
    emailBody: form.body,
    proposedInterviewAt: localInputToIso(form.proposedAt),
    dryRun: simulateOnly,
  });

  const runPreview = async () => {
    setBusy(true); setError("");
    try {
      setPreview((await previewCampaign(payload())).data.data);
    } catch (previewError) {
      setError(errorOf(previewError, "The recipients could not be checked."));
    } finally { setBusy(false); }
  };

  const eligible = preview ? preview.summary.emailCount : 0;
  const queuedCount = preview ? preview.recipients.filter((item) => item.emailDecision?.notConfigured).length : 0;
  const notConfigured = queuedCount > 0;

  const send = async () => {
    setBusy(true); setError("");
    try {
      const response = await startCampaign({ ...payload(), confirmationKey });
      setResult(response.data.data);
      setConfirming(false);
      onSent?.();
    } catch (sendError) {
      setError(errorOf(sendError, "Sending could not be started."));
      setConfirming(false);
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4" role="presentation">
      <div {...panelProps} className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl" role="dialog" aria-modal="true" aria-labelledby="composer-title">
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 id="composer-title" className="flex items-center gap-2 text-lg font-bold text-slate-800">
            <Mail size={18} className="text-teal-700" />
            Send interview email
          </h2>
          <button type="button" onClick={async () => { if (await mayDiscard()) onClose(); }} aria-label="Close" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
        </div>

        {result ? (
          <div data-testid="composer-done">
            <p className="flex items-start gap-2 text-sm text-slate-700"><CheckCircle2 size={17} className="shrink-0 text-emerald-600" />
              {simulateOnly
                ? "Test run: deliveries are recorded as Simulated and nobody was contacted."
                : "Sending has started in the background. Each candidate's result appears in Bulk Send History and in the Interview email column."}
              {result.created === false && " (This confirmation had already started sending, so nothing was sent twice.)"}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to="/recruitment/conversations/send-history" className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-teal-800">View in Bulk Send History</Link>
              <Button variant="secondary" onClick={onClose}>Close</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <dl className="grid gap-2 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-2" data-testid="composer-addressing">
              <div><dt className="text-xs text-slate-500">Job</dt><dd className="font-semibold text-slate-800">{job.title}</dd></div>
              <div><dt className="text-xs text-slate-500">Selected candidates</dt><dd className="font-semibold text-slate-800">{candidateIds.length}</dd></div>
              {(
                <>
                  <div><dt className="text-xs text-slate-500">From</dt><dd className="font-semibold text-slate-800">{status?.email?.fromAddress || "Email not configured"}</dd></div>
                  <div><dt className="text-xs text-slate-500">To</dt><dd className="font-semibold text-slate-800">{status?.email?.fromAddress || "—"} (recruiting address)</dd></div>
                  <div className="sm:col-span-2"><dt className="text-xs text-slate-500">BCC</dt><dd className="text-slate-700">Each candidate gets a separate email with only their own address in BCC. No candidate sees another candidate's address.</dd></div>
                </>
              )}
            </dl>

            {!loaded && <Loading label="Loading the invitation template…" />}
            {loaded && (
              <>
                <label className="block"><span className={labelClass}>Subject</span>
                  <input value={form.subject} onChange={set("subject")} maxLength={300} className={inputClass} />
                </label>
                <label className="block"><span className={labelClass}>Message</span>
                  <textarea value={form.body} onChange={set("body")} rows={10} maxLength={20000} className={`${inputClass} leading-6`} />
                </label>
                <label className="block max-w-xs"><span className={labelClass}>Proposed interview time ({timeZoneLabel(getUserZone())})</span>
                  <input type="datetime-local" value={form.proposedAt} onChange={set("proposedAt")} className={inputClass} />
                </label>
                {usesInterviewTime && !form.proposedAt && (
                  <p className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800" data-testid="proposed-time-warning">
                    <AlertTriangle size={15} className="shrink-0" /> The message uses the interview date or time. Enter a proposed interview time, otherwise only candidates who already have an interview scheduled can be sent this email; the others are left out with the reason.
                  </p>
                )}
                <div>
                  <p className={labelClass}>Placeholders (click to add; filled in separately for each candidate)</p>
                  <div className="flex flex-wrap gap-1" aria-label="Placeholders">
                    {fields.placeholders.map((name) => (
                      <button key={name} type="button" onClick={() => insert(pdfName(name))} className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 hover:bg-teal-50 hover:text-teal-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
                        {`{{${pdfName(name)}}}`}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    A candidate whose information is missing (for example no confirmed name) is left out and listed with the reason; nothing is sent with a blank or a placeholder. A line with {"{{RecruiterPhone}}"} is left out when no recruiter phone is saved. The default text is edited under Email Templates &amp; Automation.
                  </p>
                </div>
                {unknown.length > 0 && (
                  <p role="alert" className="text-xs text-red-700" data-testid="composer-unknown">
                    Unknown placeholder{unknown.length > 1 ? "s" : ""}: {unknown.join(", ")}. Use one of the placeholders above before previewing.
                  </p>
                )}
              </>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={simulateOnly} onChange={(event) => { setSimulateOnly(event.target.checked); setPreview(null); }} /> Test only: record as Simulated, contact nobody
              </label>
              <Button icon={Eye} onClick={runPreview} loading={busy && !confirming} disabled={!loaded || !form.body.trim() || !form.subject.trim() || unknown.length > 0}>Preview</Button>
            </div>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

            {preview && (
              <div className="space-y-3 rounded-xl border border-slate-200 p-3" data-testid="composer-preview">
                <dl className="grid gap-2 text-sm sm:grid-cols-4">
                  <div><dt className="text-xs text-slate-500">From</dt><dd className="font-semibold text-slate-800">{preview.addressing?.from || "—"}</dd></div>
                  <div><dt className="text-xs text-slate-500">To</dt><dd className="font-semibold text-slate-800">{preview.addressing?.to || "—"}</dd></div>
                  <div><dt className="text-xs text-slate-500">Recipients</dt><dd className="font-semibold text-slate-800">{eligible} of {preview.summary.selected}</dd></div>
                  <div><dt className="text-xs text-slate-500">BCC count</dt><dd className="font-semibold text-slate-800" data-testid="bcc-count">{preview.addressing?.bccCount ?? 0}</dd></div>
                </dl>
                {preview.channelsReady.email === false && (
                  <p className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800"><AlertTriangle size={15} className="shrink-0" /> Email delivery (SMTP) is not configured. Deliveries will be recorded as “Not configured”.</p>
                )}
                <ul className="max-h-40 space-y-1 overflow-y-auto text-sm">
                  {preview.recipients.map((recipient) => {
                    const decision = recipient.emailDecision;
                    return (
                      <li key={recipient.candidateId} className="flex flex-wrap items-center justify-between gap-2" data-testid="composer-recipient">
                        <span className="font-semibold text-slate-700">{recipient.name}</span>
                        {decision?.eligible
                          ? <StatusBadge tone="green">Will send</StatusBadge>
                          : <span className="text-xs text-amber-800">{decision?.notConfigured ? "Not configured" : "Left out"}: {decision?.reason}</span>}
                      </li>
                    );
                  })}
                </ul>
                {preview.sample && (
                  <div className="rounded-xl bg-slate-50 p-3 text-sm" data-testid="composer-sample">
                    <p className="mb-1 text-xs font-semibold text-slate-500">Preview for {preview.sample.name}</p>
                    <p className="font-semibold text-slate-800">{preview.sample.email?.subject}</p>
                    <p className="mt-1 whitespace-pre-wrap text-slate-700">{preview.sample.email?.body}</p>
                  </div>
                )}
                <div className="flex justify-end">
                  <Button icon={Send} onClick={() => { setConfirmationKey(newConfirmationKey()); setConfirming(true); }} disabled={!eligible && !notConfigured}>
                    Send Interview Email
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {confirming && preview && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/40 p-4" role="presentation">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl" role="alertdialog" aria-modal="true" aria-labelledby="composer-confirm">
              <p id="composer-confirm" className="text-base font-semibold text-slate-800">{confirmationText(eligible || queuedCount)}</p>
              <p className={`mt-3 rounded-lg p-3 text-xs ${simulateOnly ? "bg-slate-100 text-slate-700" : "bg-amber-50 text-amber-800"}`}>
                {simulateOnly ? "Test run: nobody is contacted." : "This contacts real candidates. Each candidate receives it at most once. Application statuses are not changed."}
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setConfirming(false)}>Cancel</Button>
                <Button icon={Send} onClick={send} loading={busy}>Continue</Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default InterviewEmailComposer;
