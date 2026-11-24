import { useCallback, useEffect, useState } from "react";
import PageHeader from "../components/ui/PageHeader";
import { useSearchParams } from "react-router-dom";
import UserLayout from "../layouts/UserLayout";
import BackButton from "../components/ui/BackButton";
import { Loading } from "../components/ui/Loader";
import { getUsers } from "../api/userApi";
import SalaryDocuments from "../components/salary/SalaryDocuments";
import LeaveTerms from "../components/salary/LeaveTerms";
import PayRates from "../components/salary/PayRates";
import PasswordGate from "../components/salary/PasswordGate";
import DiscrepancyPanel from "../components/salary/DiscrepancyPanel";
import FieldFlag from "../components/salary/FieldFlag";
import OfferLetterPanel from "../components/salary/OfferLetterPanel";
import { salaryPrefill, suggestedDocument, unsavedSalaryLine, registerPrefill } from "../utils/offerLetter";
import { documentTypeLabel, RESOLUTION_STATE_LABELS } from "../utils/salaryDocuments";
import { confirmSalaryTerm, createSalaryTerm, getPayrollEligibility, prepareTermFromDocument, resolveSalaryDiscrepancy, getSalaryTerms, reconfirmSalaryTerm, updateSalaryTerm, withdrawSalaryTerm } from "../api/salaryApi";
import { cardClassName, fieldClassName } from "../components/attendance/shared";
import {
  ACTION_LABELS, CONTRACT_OUTCOMES, confirmationProblem, describeContractChange, disputedTerms, formatMoney, isDisputed, MIN_NOTE_LENGTH, monthLabel, needsContractAcknowledgement,
  reconfirmationProblem, effectiveDateOf, SIGNED_STATUSES, signedStatusLabel, SOURCE_TYPES, sourceTypeLabel, startsMidMonth, STATUS_LABELS, whenLabel,
} from "../utils/salaryTerms";
import LoadError from "../components/ui/LoadError";

// HR only. Salary terms are dated records: "from <month>, the monthly salary is <amount>". A term
// starts as a candidate (read from a signed letter), and HR confirms it once it is final. If the
// saved employment contract disagrees, the difference is shown and HR must confirm it in writing.
// Nothing here calculates part-month pay: that is still waiting for HR's decision.

const PENDING_DECISIONS = [
  "How the month a salary starts or changes in (for example November 2026) is paid part-month. No amount is assumed.",
  "Whether the candidate figures from the signed Offer Letter are final.",
];
const EMPTY_FORM = {
  effectiveFromMonth: "", amount: "", currency: "LKR", inclusiveOfAllowances: "unstated",
  sourceType: "offerLetter", documentName: "", reference: "", issueDate: "", effectiveDate: "", signedStatus: "signed", signedOn: "", note: "",
};
const message = (error, fallback) => error.response?.data?.message || error.message || fallback;
const inclusiveValue = (value) => (value === "yes" ? true : value === "no" ? false : null);
const toInput = (form) => ({
  effectiveFromMonth: form.effectiveFromMonth, amount: form.amount, currency: form.currency, inclusiveOfAllowances: inclusiveValue(form.inclusiveOfAllowances),
  source: {
    type: form.sourceType, documentName: form.documentName, reference: form.reference, issueDate: form.issueDate, effectiveDate: form.effectiveDate,
    signedStatus: form.signedStatus, signedOn: form.signedOn, note: form.note,
    ...(form.personnelDocumentId ? { personnelDocumentId: form.personnelDocumentId } : {}),
  },
});
const toForm = (term) => ({
  effectiveFromMonth: term.effectiveFromMonth, amount: String(term.amount), currency: term.currency,
  inclusiveOfAllowances: term.inclusiveOfAllowances === true ? "yes" : term.inclusiveOfAllowances === false ? "no" : "unstated",
  sourceType: term.source?.type || "offerLetter", documentName: term.source?.documentName || "", reference: term.source?.reference || "",
  issueDate: term.source?.issueDate || term.source?.documentDate || "",
  // A date on the 1st of the month is the default, so it is shown empty rather than as a choice HR made.
  effectiveDate: startsMidMonth(term) ? effectiveDateOf(term) : "",
  signedStatus: term.source?.signedStatus || "", signedOn: term.source?.signedOn || "", note: term.source?.note || "",
  personnelDocumentId: term.source?.personnelDocumentId || "",
});

function ContractComparison({ check }) {
  if (!check) return null;
  const outcome = CONTRACT_OUTCOMES[check.outcome];
  return (
    <div className="mt-2 space-y-1 text-xs" data-testid="contract-comparison">
      <span className={`inline-flex rounded-full px-3 py-1 font-semibold ${outcome.tone}`}>{outcome.label}</span>
      {check.contracts.map((contract) => (
        <p key={contract.contractId} className="text-slate-600">
          Saved contract {contract.startDate || "no start date"}{contract.endDate ? ` to ${contract.endDate}` : " onward"}: <strong>{contract.amountText || "no salary written"} {contract.currency}</strong>
          {contract.result === "discrepancy" && <span className="font-semibold text-red-700"> — different from {formatMoney(check.termAmount, check.termCurrency)}</span>}
          {contract.result === "unreadable" && <span className="font-semibold text-amber-700"> — cannot be read as an amount</span>}
        </p>
      ))}
    </div>
  );
}

function ConfirmPanel({ term, check, busy, error, onCancel, onSubmit }) {
  const [form, setForm] = useState({ finalized: false, acknowledge: false, note: "" });
  const problem = confirmationProblem(form, check);
  const needsAck = needsContractAcknowledgement(check);
  return (
    <div className="mt-3 space-y-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200" data-testid="confirm-panel">
      <p className="text-sm font-semibold text-slate-800">Confirm {formatMoney(term.amount, term.currency)} from {monthLabel(term.effectiveFromMonth)}</p>
      <ContractComparison check={check} />
      {needsAck && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          The saved employment contract does not state this salary. The system will not choose between them: decide which figure is correct and say why.
        </p>
      )}
      <label className="flex items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={form.finalized} onChange={(event) => setForm({ ...form, finalized: event.target.checked })} className="mt-1" />
        This salary is final and approved by HR.
      </label>
      {needsAck && (
        <>
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={form.acknowledge} onChange={(event) => setForm({ ...form, acknowledge: event.target.checked })} className="mt-1" />
            I have reviewed the difference from the saved contract.
          </label>
          <label className="block text-xs font-semibold text-slate-600">
            Note (at least {MIN_NOTE_LENGTH} characters)
            <textarea value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} rows={2} maxLength={500} className={fieldClassName} />
          </label>
        </>
      )}
      {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={Boolean(problem) || busy} title={problem} onClick={() => onSubmit({ finalized: form.finalized, acknowledgeContractDifference: form.acknowledge, note: form.note })}
          className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Confirm salary</button>
        <button type="button" onClick={onCancel} className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-600 ring-1 ring-slate-200">Cancel</button>
      </div>
    </div>
  );
}

// The warning on a salary that HR confirmed but whose contract has changed since.
function DisputeWarning({ term }) {
  const standing = term.standing;
  return (
    <div role="alert" data-testid="dispute-warning" className="mt-3 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-800">
      <p className="font-semibold">Disputed: a saved employment contract changed after this salary was confirmed.</p>
      <p className="mt-1">
        Payroll will not use {formatMoney(term.amount, term.currency)} from {monthLabel(term.effectiveFromMonth)} until HR reviews the change and confirms it again.
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {standing.changes.length > 0
          ? standing.changes.map((change) => <li key={`${change.contractId}-${change.kind}`}>{describeContractChange(change)}</li>)
          : <li>The saved contract disagrees with this salary and HR has not acknowledged the difference.</li>}
      </ul>
    </div>
  );
}

// The visible HR acknowledgement: who accepted a difference from the saved contract, when, and why.
function AcknowledgementMarker({ term }) {
  const mark = term.acknowledgement;
  if (!mark) return null;
  if (!mark.acknowledged) {
    return (
      <p data-testid="hr-acknowledgement" className="mt-2 text-xs text-slate-500">
        {isDisputed(term)
          ? "When HR confirmed this salary the saved contract agreed with it, so nothing was acknowledged. The contract has changed since."
          : "No difference from the saved contract was acknowledged for this salary."}
      </p>
    );
  }
  const disputed = isDisputed(term);
  return (
    <div data-testid="hr-acknowledgement" className={`mt-3 rounded-xl p-4 text-sm ring-1 ${disputed ? "bg-amber-50 text-amber-900 ring-amber-200" : "bg-sky-50 text-sky-900 ring-sky-200"}`}>
      <p className="font-semibold">
        {disputed ? "Earlier HR acknowledgement (no longer covers the current contract)" : mark.kind === "reconfirmation" ? "HR acknowledged a contract change and confirmed again" : "HR acknowledged a difference from the saved contract"}
      </p>
      <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[8rem_1fr]">
        <dt className="font-semibold">Acknowledged by</dt><dd>{mark.by || "—"}</dd>
        <dt className="font-semibold">When</dt><dd>{whenLabel(mark.at)}</dd>
        <dt className="font-semibold">Note</dt><dd className="whitespace-pre-wrap">{mark.note || "—"}</dd>
        <dt className="font-semibold">Contract then</dt>
        <dd>{mark.contracts.length ? mark.contracts.map((contract) => `${contract.amountText || "no salary written"} ${contract.currency || ""}`.trim()).join("; ") : "—"}</dd>
      </dl>
      {mark.earlier.length > 0 && (
        <details className="mt-2" data-testid="earlier-acknowledgements">
          <summary className="cursor-pointer font-semibold">Earlier acknowledgements ({mark.earlier.length})</summary>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {mark.earlier.map((entry, index) => <li key={`${entry.at}-${index}`}>{whenLabel(entry.at)}, {entry.by}: {entry.note}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

function ReconfirmPanel({ term, check, busy, error, onCancel, onSubmit }) {
  const [form, setForm] = useState({ acknowledge: false, note: "" });
  const problem = reconfirmationProblem(form);
  return (
    <div className="mt-3 space-y-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200" data-testid="reconfirm-panel">
      <p className="text-sm font-semibold text-slate-800">Confirm {formatMoney(term.amount, term.currency)} from {monthLabel(term.effectiveFromMonth)} again</p>
      <p className="text-xs text-slate-600">The salary itself is not changed or withdrawn. If the salary is wrong, withdraw it and enter the correct one instead.</p>
      <ContractComparison check={check} />
      <label className="flex items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={form.acknowledge} onChange={(event) => setForm({ ...form, acknowledge: event.target.checked })} className="mt-1" />
        I have reviewed the changed contract.
      </label>
      <label className="block text-xs font-semibold text-slate-600">
        Note (at least {MIN_NOTE_LENGTH} characters)
        <textarea value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} rows={2} maxLength={500} className={fieldClassName} />
      </label>
      {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={Boolean(problem) || busy} title={problem} onClick={() => onSubmit({ acknowledgeContractDifference: form.acknowledge, note: form.note })}
          className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Confirm again</button>
        <button type="button" onClick={onCancel} className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-600 ring-1 ring-slate-200">Cancel</button>
      </div>
    </div>
  );
}

function History({ entries }) {
  if (!entries.length) return null;
  return (
    <details className="rounded-2xl bg-white p-4 text-sm shadow-sm ring-1 ring-slate-200/70" data-testid="salary-history">
      <summary className="cursor-pointer font-semibold text-slate-700">Change history ({entries.length})</summary>
      <ul className="mt-2 space-y-1 text-slate-600">
        {[...entries].reverse().map((entry) => (
          <li key={entry.id}>
            {whenLabel(entry.at)} · <strong>{ACTION_LABELS[entry.action] || entry.action}</strong>
            {entry.effectiveFromMonth ? ` · ${monthLabel(entry.effectiveFromMonth)}` : ""}
            {entry.previousStatus !== undefined && entry.newStatus ? ` · ${entry.previousStatus ? STATUS_LABELS[entry.previousStatus] || entry.previousStatus : "new"} → ${STATUS_LABELS[entry.newStatus] || entry.newStatus}` : ""}
            {entry.version ? ` · version ${entry.version}` : ""}{entry.sourceReference ? ` · ${entry.sourceReference}` : ""} · {entry.by}
            {entry.note || entry.reason ? `: ${entry.note || entry.reason}` : ""}
          </li>
        ))}
      </ul>
    </details>
  );
}

function WithdrawPanel({ term, busy, error, onCancel, onSubmit }) {
  const [reason, setReason] = useState("");
  return (
    <div className="mt-3 space-y-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200" data-testid="withdraw-panel">
      <p className="text-sm font-semibold text-slate-800">Withdraw {formatMoney(term.amount, term.currency)} from {monthLabel(term.effectiveFromMonth)}</p>
      <label className="block text-xs font-semibold text-slate-600">
        Reason (at least {MIN_NOTE_LENGTH} characters)
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={500} className={fieldClassName} />
      </label>
      {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={reason.trim().length < MIN_NOTE_LENGTH || busy} onClick={() => onSubmit(reason)} className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Withdraw</button>
        <button type="button" onClick={onCancel} className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-600 ring-1 ring-slate-200">Cancel</button>
      </div>
    </div>
  );
}

function TermForm({ initial, flags = {}, locked, busy, error, onCancel, onSubmit }) {
  const [form, setForm] = useState(initial);
  const set = (field) => (event) => setForm({ ...form, [field]: event.target.value });
  return (
    <form onSubmit={(event) => { event.preventDefault(); onSubmit(toInput(form)); }} className={`${cardClassName} space-y-4 p-5`} data-testid="term-form">
      <h2 className="text-lg font-semibold text-slate-900">{locked ? "Edit candidate salary" : "Add a salary"}</h2>
      {!locked && form.personnelDocumentId && <p className="rounded-xl bg-sky-50 px-4 py-2 text-sm text-sky-900" data-testid="prefill-notice">Filled from the uploaded document. Check each value against it before saving; the notes mark what needs you.</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="text-xs font-semibold text-slate-600">Starts in month
          <input type="month" required disabled={locked} value={form.effectiveFromMonth} onChange={set("effectiveFromMonth")} className={fieldClassName} />
          <FieldFlag flag={flags.effectiveFromMonth} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Monthly salary
          <input type="text" inputMode="decimal" required value={form.amount} onChange={set("amount")} className={fieldClassName} />
          <FieldFlag flag={flags.amount} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Currency
          <input type="text" required maxLength={3} value={form.currency} onChange={set("currency")} className={fieldClassName} />
          <FieldFlag flag={flags.currency} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Includes allowances
          <select value={form.inclusiveOfAllowances} onChange={set("inclusiveOfAllowances")} className={fieldClassName}>
            <option value="unstated">Not stated</option>
            <option value="yes">Yes, inclusive of all allowances</option>
            <option value="no">No, allowances are separate</option>
          </select>
          <FieldFlag flag={flags.inclusiveOfAllowances} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Document type
          <select value={form.sourceType} onChange={set("sourceType")} className={fieldClassName}>
            {form.sourceType === "hrDecision" && <option value="hrDecision">HR decision (earlier entry)</option>}
            {SOURCE_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Document name
          <input type="text" required maxLength={150} value={form.documentName} onChange={set("documentName")} className={fieldClassName} />
          <FieldFlag flag={flags.documentName} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Reference or number
          <input type="text" required maxLength={200} value={form.reference} onChange={set("reference")} placeholder="Number or title, so the document can be found again" className={fieldClassName} />
          <FieldFlag flag={flags.reference} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Issue date
          <input type="date" required value={form.issueDate} onChange={set("issueDate")} className={fieldClassName} />
          <FieldFlag flag={flags.issueDate} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Effective date (optional)
          <input type="date" value={form.effectiveDate} onChange={set("effectiveDate")} className={fieldClassName} />
          <FieldFlag flag={flags.effectiveDate} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Signed status
          <select required value={form.signedStatus} onChange={set("signedStatus")} className={fieldClassName}>
            <option value="">Choose</option>
            {SIGNED_STATUSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <FieldFlag flag={flags.signedStatus} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Signed on
          <input type="date" value={form.signedOn} onChange={set("signedOn")} className={fieldClassName} />
          <FieldFlag flag={flags.signedOn} />
        </label>
        <label className="text-xs font-semibold text-slate-600 sm:col-span-3">Note about the source (optional)
          <input type="text" maxLength={500} value={form.note} onChange={set("note")} className={fieldClassName} />
        </label>
      </div>
      <p className="text-xs text-slate-500">
        The salary takes effect from the effective date, or from the first day of the month when the document states only a month. A date that is not the 1st gives a part-month,
        which payroll does not calculate. It is saved as a candidate until HR confirms it.
      </p>
      {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{locked ? "Save changes" : "Save as candidate"}</button>
        <button type="button" onClick={onCancel} className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-600 ring-1 ring-slate-200">Cancel</button>
      </div>
    </form>
  );
}

// Can payroll use this employee's salary in a month? Read-only: it shows the answer and what to fix.
function PayrollCheck({ employeeId, onPrepared }) {
  const [month, setMonth] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const prepare = async () => {
    setBusy(true); setError("");
    try { await prepareTermFromDocument(employeeId, month); await onPrepared("A candidate salary was prepared from the document. It is not used until HR confirms it."); } catch (failure) { setError(message(failure, "The candidate could not be prepared.")); } finally { setBusy(false); }
  };
  const run = async () => {
    setBusy(true); setError(""); setResult(null);
    try { setResult((await getPayrollEligibility(employeeId, month)).data.data); } catch (failure) { setError(message(failure, "The check could not be run.")); } finally { setBusy(false); }
  };
  return (
    <section className={`${cardClassName} space-y-3 p-5`} data-testid="payroll-check">
      <h2 className="text-lg font-semibold text-slate-900">Can payroll use this salary?</h2>
      <p className="text-xs text-slate-500">A read-only check for one month. Only a confirmed, undisputed, all-inclusive salary that starts on the 1st passes. Nothing is changed.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-slate-600">Month
          <input type="month" value={month} onChange={(event) => setMonth(event.target.value)} className={fieldClassName} aria-label="Payroll check month" />
        </label>
        <button type="button" disabled={!month || busy} onClick={run} className="rounded-xl bg-slate-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Check</button>
      </div>
      {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
      {result?.ok && (
        <p role="status" data-testid="eligibility-ok" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {monthLabel(result.month)}: payroll can use {formatMoney(result.salary.amount, result.salary.currency)} (basic salary; allowance 0, incentive 0).
          {result.salary.documentBasis && <span data-testid="document-basis"> Basis: {{ hrResolution: "HR's resolution", latestIssued: "the latest issued document", sameAmount: "documents that agree", salaryTerm: "the confirmed salary term" }[result.salary.documentBasis.method] || result.salary.documentBasis.method}.</span>}
        </p>
      )}
      {result && !result.ok && (
        <ul data-testid="eligibility-blockers" className="space-y-2">
          {result.blockers.map((blocker) => (
            <li key={blocker.code} className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">
              <span className="font-semibold">{blocker.code}</span>: {blocker.message} <span className="font-medium">{blocker.action}</span>
              {blocker.code === "SALARY_TERM_AMOUNT_MISMATCH" && ["latestIssued", "sameAmount"].includes(blocker.method) && (
                <button type="button" disabled={busy} onClick={prepare} className="ml-2 rounded-lg bg-white px-3 py-1 text-xs font-semibold text-red-700 ring-1 ring-red-300 disabled:opacity-50">Prepare a candidate salary from the document</button>
              )}
              {blocker.code === "SALARY_DISCREPANCY_UNRESOLVED" && <span className="mt-1 block text-xs">Open "Resolve discrepancy" on the salary below to review the documents side by side.</span>}
              {blocker.code === "SALARY_TERM_AMOUNT_MISMATCH" && <span className="mt-1 block text-xs" data-testid="mismatch-detail">The authoritative document states {formatMoney(blocker.authoritativeAmount, blocker.authoritativeCurrency)}; the confirmed salary is {formatMoney(blocker.termAmount, blocker.termCurrency)}.</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// What HR needs to know about a disagreement between a salary term and a saved contract or register document.
function DiscrepancyStatus({ term }) {
  const info = term.discrepancy;
  if (!info?.conflict) return null;
  const resolution = term.discrepancyResolution;
  const legacy = info.resolution === "none" && term.status === "confirmed" && term.acknowledgement?.acknowledged;
  return (
    <div data-testid="discrepancy-status" className={`mt-3 rounded-xl p-4 text-sm ring-1 ${info.resolution === "current" ? "bg-sky-50 text-sky-900 ring-sky-200" : "bg-red-50 text-red-800 ring-red-300"}`}>
      <p className="font-semibold">{RESOLUTION_STATE_LABELS[info.resolution]}: a salary document or saved contract disagrees with this salary.</p>
      {legacy && <p data-testid="legacy-acknowledgement" className="mt-1">This salary was acknowledged with a note only. Payroll stays blocked until HR records which signed document is authoritative.</p>}
      {info.resolution === "stale" && <p className="mt-1">A contract or document changed after HR decided, so the decision no longer applies. Review the documents again.</p>}
      {resolution && (
        <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[10rem_1fr]" data-testid="resolution-details">
          <dt className="font-semibold">Authoritative document</dt><dd>{documentTypeLabel(resolution.determiningDocument?.type)} {resolution.determiningDocument?.reference} ({resolution.determiningDocument?.documentDate}{resolution.determiningDocument?.signedOn ? `, signed ${resolution.determiningDocument.signedOn}` : ""})</dd>
          <dt className="font-semibold">States</dt><dd>{formatMoney(resolution.authoritativeAmount, resolution.authoritativeCurrency)}{resolution.consistent ? "" : ` — differs from this salary (${formatMoney(term.amount, term.currency)}); correct the salary term`}</dd>
          <dt className="font-semibold">Decided by</dt><dd>{resolution.resolvedBy}, {whenLabel(resolution.resolvedAt)}</dd>
          <dt className="font-semibold">Reason</dt><dd className="whitespace-pre-wrap">{resolution.reason}</dd>
        </dl>
      )}
      {(term.discrepancyResolutionHistory || []).length > 0 && <p className="mt-1 text-xs">Earlier decisions kept: {term.discrepancyResolutionHistory.length}</p>}
    </div>
  );
}

function SalaryTerms() {
  const [employees, setEmployees] = useState([]);
  const [employeeId, setEmployeeId] = useState("");
  // Payroll links here for one employee.
  const [searchParams] = useSearchParams();
  const linked = searchParams.get("employee") || "";
  const [terms, setTerms] = useState([]);
  const [history, setHistory] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [list, setList] = useState({ loading: true, error: "", attempt: 0 });
  const [panel, setPanel] = useState(null); // { kind: "add" | "edit" | "confirm" | "withdraw", term? }
  const [busy, setBusy] = useState(false);
  const [panelError, setPanelError] = useState("");
  const [panelCheck, setPanelCheck] = useState(null);
  const [notice, setNotice] = useState("");
  // What the uploaded documents say (null until read), and the values waiting in the register form.
  const [reading, setReading] = useState(null);
  const [registerFill, setRegisterFill] = useState(null);
  const [rateFillValue, setRateFill] = useState(null);
  const registerFillUsed = useCallback(() => setRegisterFill(null), []);

  useEffect(() => {
    let active = true;
    getUsers(1, "all", 1000)
      .then((response) => {
        if (!active) return;
        const users = response.data?.data?.users;
        setEmployees(Array.isArray(users) ? users : []);
        setList((current) => ({ ...current, loading: false, error: "" }));
      })
      .catch(() => { if (active) setList((current) => ({ ...current, loading: false, error: "The employee list could not be loaded." })); });
    return () => { active = false; };
  }, [list.attempt]);

  const load = useCallback(async (id) => {
    if (!id) { setTerms([]); setHistory([]); setDocuments([]); return; }
    setLoading(true);
    try {
      const response = await getSalaryTerms(id);
      setTerms(Array.isArray(response.data?.data?.terms) ? response.data.data.terms : []);
      setHistory(Array.isArray(response.data?.data?.history) ? response.data.data.history : []);
      setDocuments(Array.isArray(response.data?.data?.documents) ? response.data.data.documents : []);
      setLoadError("");
    } catch (error) {
      setTerms([]);
      setHistory([]);
      setDocuments([]);
      setLoadError(message(error, "Salary records could not be loaded."));
    } finally {
      setLoading(false);
    }
  }, []);

  const choose = (id) => { setRateFill(null); setEmployeeId(id); setPanel(null); setNotice(""); setReading(null); setRegisterFill(null); load(id); };
  const close = () => { setPanel(null); setPanelError(""); setPanelCheck(null); };
  useEffect(() => {
    if (!linked) return undefined;
    const timer = setTimeout(() => { setEmployeeId(linked); load(linked); }, 0);
    return () => clearTimeout(timer);
  }, [linked, load]);

  const run = async (work, done) => {
    setBusy(true); setPanelError("");
    try {
      await work();
      close();
      setNotice(done);
      await load(employeeId);
    } catch (error) {
      const data = error.response?.data;
      if (data?.code === "CONTRACT_CONFIRMATION_REQUIRED" || data?.code === "CONTRACT_RECONFIRMATION_REQUIRED") setPanelCheck(data.contractCheck);
      setPanelError(message(error, "The change could not be saved."));
    } finally {
      setBusy(false);
    }
  };

  const visible = terms.filter((term) => term.status !== "withdrawn");
  const withdrawn = terms.filter((term) => term.status === "withdrawn");
  const disputed = disputedTerms(terms);
  const suggested = suggestedDocument(reading);
  // "Add a salary" opens already filled when the documents agree; otherwise HR picks a document above.
  const openAdd = () => {
    const line = unsavedSalaryLine(suggested, terms);
    setPanel({ kind: "add", ...(line ? salaryPrefill(suggested, line) : { form: EMPTY_FORM, flags: {} }), key: Date.now() });
    setPanelError("");
  };
  const fillSalary = (prefill) => { setPanel({ kind: "add", ...prefill, key: Date.now() }); setPanelError(""); setTimeout(() => document.querySelector('[data-testid="term-form"]')?.scrollIntoView({ behavior: "smooth" }), 0); };

  return (
    <UserLayout>
      <PasswordGate />
      <div className="space-y-6">
        <BackButton />
        <PageHeader title="Salary Terms" description="Monthly salary by effective date, checked against the saved employment contract. Nothing is used for payroll until HR confirms it." />

        <label className="block max-w-md text-xs font-semibold text-slate-600">Employee
          <select value={employeeId} onChange={(event) => choose(event.target.value)} className={fieldClassName} data-testid="salary-employee">
            <option value="">{list.loading ? "Loading employees…" : "Choose an employee"}</option>
            {employees.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </label>

        {terms.some((term) => term.discrepancy?.conflict && term.discrepancy.resolution !== "current") && (
          <div role="alert" data-testid="discrepancy-banner" className="rounded-2xl border border-red-300 bg-red-50 p-4 text-sm font-medium text-red-800">
            Warning: a salary document or saved contract disagrees with a salary and HR has not recorded which signed document is authoritative. Payroll is blocked for that salary until HR resolves it.
          </div>
        )}
        {list.loading && <p className="text-xs text-slate-400"><Loading variant="centre" label="Loading employees..." /></p>}
        {list.error && <LoadError message={list.error} onRetry={() => setList((current) => ({ loading: true, error: "", attempt: current.attempt + 1 }))} />}
        {loadError && <LoadError message={loadError} onRetry={() => { setLoadError(""); load(employeeId); }} />}
        {notice && <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">{notice}</p>}
        {loading && <p className="text-xs text-slate-400"><Loading label="Loading salary records..." className="!text-inherit" /></p>}

        {employeeId && <OfferLetterPanel key={employeeId} employeeId={employeeId} employee={employees.find((person) => person.id === employeeId)} terms={terms} onRead={setReading} onSalary={fillSalary}
          onRate={(value) => { setRateFill(value); setTimeout(() => document.querySelector('[data-testid="pay-rates"]')?.scrollIntoView({ behavior: "smooth" }), 0); }}
          onEmployeeSaved={(saved) => setEmployees((list) => list.map((person) => (person.id === employeeId ? { ...person, ...saved } : person)))}
          onRegister={(prefill) => setRegisterFill({ ...prefill, key: Date.now() })} />}

        {employeeId && !loading && (
          <>
            {disputed.length > 0 && (
              <div role="alert" data-testid="dispute-banner" className="rounded-2xl border border-red-300 bg-red-50 p-4 text-sm font-medium text-red-800">
                Warning: {disputed.length === 1 ? "a confirmed salary is" : `${disputed.length} confirmed salaries are`} now disputed because a saved employment contract changed
                ({disputed.map((term) => monthLabel(term.effectiveFromMonth)).join(", ")}). No salary is used for those months until HR confirms again.
              </div>
            )}
            <PayRates key={`rates-${employeeId}`} employeeId={employeeId} fill={rateFillValue} />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-slate-900">Salary history</h2>
              <button type="button" onClick={openAdd} className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white">Add a salary</button>
            </div>

            {visible.length === 0 && <p className="rounded-2xl bg-white p-6 text-sm text-slate-500 shadow-sm ring-1 ring-slate-200/70">No salary has been entered for this employee.</p>}
            <div className="space-y-4">
              {visible.map((term) => (
                <div key={term.id} className={`${cardClassName} p-5 ${isDisputed(term) ? "ring-2 ring-red-400" : ""}`} data-testid={`term-${term.effectiveFromMonth}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">From {monthLabel(term.effectiveFromMonth)}</p>
                      <p className="text-2xl font-bold text-slate-900">{formatMoney(term.amount, term.currency)}</p>
                      <p className="text-xs text-slate-500">
                        {term.inclusiveOfAllowances === true ? "Inclusive of all allowances" : term.inclusiveOfAllowances === false ? "Allowances separate" : "Allowances not stated"}
                        {" · "}{sourceTypeLabel(term.source?.type)}: {term.source?.documentName}
                        {term.source?.signedOn ? `, signed ${term.source.signedOn}` : ""}
                      </p>
                      <p className="text-xs text-slate-500" data-testid="term-source-details">
                        {term.source?.reference ? `Reference ${term.source.reference} · ` : ""}Issued {term.source?.issueDate || term.source?.documentDate || "date not recorded"} · {signedStatusLabel(term.source?.signedStatus)}
                        {" · "}Effective {effectiveDateOf(term)}
                      </p>
                      {startsMidMonth(term) && <p className="text-xs font-semibold text-amber-700" data-testid="mid-month-note">Starts partway through the month: payroll will not calculate that month until a part-month rule is approved.</p>}
                    </div>
                    <span data-testid="term-status" className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${isDisputed(term) ? "bg-red-100 text-red-700" : term.status === "confirmed" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"}`}>{isDisputed(term) ? "Disputed: contract changed" : STATUS_LABELS[term.status]}</span>
                  </div>
                  <ContractComparison check={term.contractCheck} />
                  {isDisputed(term) && <DisputeWarning term={term} />}
                  {term.status === "confirmed" && <p className="mt-2 text-xs text-slate-500">Confirmed by {term.confirmedBy}{term.confirmedAt ? `, ${whenLabel(term.confirmedAt)}` : ""}</p>}
                  {term.status === "confirmed" && <AcknowledgementMarker term={term} />}
                  <DiscrepancyStatus term={term} />
                  <div className="mt-3 flex flex-wrap gap-2">
                    {term.status === "candidate" && (
                      <>
                        <button type="button" onClick={() => { setPanel({ kind: "confirm", term }); setPanelError(""); setPanelCheck(term.contractCheck); }} className="rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white">Confirm…</button>
                        <button type="button" onClick={() => { setPanel({ kind: "edit", term }); setPanelError(""); }} className="rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">Edit</button>
                      </>
                    )}
                    {term.discrepancy?.conflict && (
                      <button type="button" onClick={() => { setPanel({ kind: "resolve", term }); setPanelError(""); }} className="rounded-xl bg-red-700 px-3 py-1.5 text-xs font-semibold text-white">{term.discrepancy.resolution === "current" ? "Resolve again…" : "Resolve discrepancy…"}</button>
                    )}
                    {isDisputed(term) && (
                      <button type="button" onClick={() => { setPanel({ kind: "reconfirm", term }); setPanelError(""); setPanelCheck(term.contractCheck); }} className="rounded-xl bg-red-700 px-3 py-1.5 text-xs font-semibold text-white">Review and confirm again…</button>
                    )}
                    <button type="button" onClick={() => { setPanel({ kind: "withdraw", term }); setPanelError(""); }} className="rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-red-700 ring-1 ring-red-200">Withdraw…</button>
                  </div>
                  {panel?.term?.id === term.id && panel.kind === "confirm" && (
                    <ConfirmPanel term={term} check={panelCheck || term.contractCheck} busy={busy} error={panelError} onCancel={close}
                      onSubmit={(confirmation) => run(() => confirmSalaryTerm(term.id, { version: term.version, ...confirmation }), "Salary confirmed.")} />
                  )}
                  {panel?.term?.id === term.id && panel.kind === "reconfirm" && (
                    <ReconfirmPanel term={term} check={panelCheck || term.contractCheck} busy={busy} error={panelError} onCancel={close}
                      onSubmit={(confirmation) => run(() => reconfirmSalaryTerm(term.id, { version: term.version, ...confirmation }), "Salary confirmed again. The change to the contract has been acknowledged.")} />
                  )}
                  {panel?.term?.id === term.id && panel.kind === "resolve" && (
                    <DiscrepancyPanel term={term} documents={documents} busy={busy} error={panelError} onCancel={close}
                      onSubmit={(body) => run(() => resolveSalaryDiscrepancy(term.id, body), "The resolution was recorded. Payroll uses the authoritative amount only if it matches the salary term.")} />
                  )}
                  {panel?.term?.id === term.id && panel.kind === "withdraw" && (
                    <WithdrawPanel term={term} busy={busy} error={panelError} onCancel={close}
                      onSubmit={(reason) => run(() => withdrawSalaryTerm(term.id, term.version, reason), "Salary withdrawn.")} />
                  )}
                </div>
              ))}
            </div>

            {panel?.kind === "add" && (
              <TermForm key={panel.key} initial={panel.form} flags={panel.flags} busy={busy} error={panelError} onCancel={close}
                onSubmit={(input) => run(() => createSalaryTerm(employeeId, input), "Salary saved as a candidate. It is not used until HR confirms it.")} />
            )}
            {panel?.kind === "edit" && (
              <TermForm initial={toForm(panel.term)} locked busy={busy} error={panelError} onCancel={close}
                onSubmit={(input) => run(() => updateSalaryTerm(panel.term.id, input, panel.term.version), "Candidate salary updated.")} />
            )}

            {withdrawn.length > 0 && (
              <details className="rounded-2xl bg-white p-4 text-sm shadow-sm ring-1 ring-slate-200/70">
                <summary className="cursor-pointer font-semibold text-slate-700">Withdrawn salaries ({withdrawn.length})</summary>
                <ul className="mt-2 space-y-1 text-slate-600">
                  {withdrawn.map((term) => <li key={term.id}>{monthLabel(term.effectiveFromMonth)}: {formatMoney(term.amount, term.currency)}, withdrawn by {term.withdrawnBy}: {term.withdrawalReason}</li>)}
                </ul>
              </details>
            )}
            <SalaryDocuments employeeId={employeeId} documents={documents} fill={registerFill} suggestion={suggested ? registerPrefill(suggested) : null} onFillUsed={registerFillUsed} onChanged={async (done) => { setNotice(done); await load(employeeId); }} />
            <PayrollCheck onPrepared={async (done) => { setNotice(done); await load(employeeId); }} key={`${employeeId}:${terms.map((term) => `${term.id}.${term.version}`).join(",")}`} employeeId={employeeId} />
            <LeaveTerms key={employeeId} employeeId={employeeId} />
            <History entries={history} />
          </>
        )}

        <details className="rounded-2xl bg-white p-4 text-sm shadow-sm ring-1 ring-slate-200/70" data-testid="pending-decisions">
          <summary className="cursor-pointer font-semibold text-slate-700">Waiting for HR confirmation ({PENDING_DECISIONS.length})</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-600">{PENDING_DECISIONS.map((item) => <li key={item}>{item}</li>)}</ul>
        </details>
      </div>
    </UserLayout>
  );
}

export default SalaryTerms;
