import { useState } from "react";
import { cardClassName, fieldClassName } from "../attendance/shared";
import { CONFLICT_LABELS, DOCUMENT_TYPES, MIN_REASON_LENGTH, PROBLEM_LABELS, documentTypeLabel, resolutionProblem, toResolutionInput } from "../../utils/salaryDocuments";
import { formatMoney, monthLabel } from "../../utils/salaryTerms";

const EMPTY = { choice: "", type: "", contractId: "", documentId: "", description: "", reference: "", documentDate: "", signedOn: "", amount: "", currency: "LKR", reason: "" };

// HR's structured resolution of a salary discrepancy (D8d, D23). The documents are shown side by side; nothing is
// pre-selected and the system never chooses. A saved contract or register document supplies its own amount.
export default function DiscrepancyPanel({ term, documents = [], busy, error, onCancel, onSubmit }) {
  const [form, setForm] = useState(EMPTY);
  const contracts = term.contractCheck?.contracts || [];
  const candidates = term.discrepancy?.candidates || [];
  const problems = term.discrepancy?.applicableReasons || [];
  const set = (field) => (event) => setForm({ ...form, [field]: event.target.value });
  const registerById = new Map(documents.map((document) => [document.id, document]));

  const choose = (event) => {
    const choice = event.target.value;
    if (!choice) { setForm(EMPTY); return; }
    const [kind, id] = choice.split(":");
    if (kind === "contract") setForm({ ...EMPTY, choice, type: "employmentContract", contractId: id });
    else if (kind === "document") {
      const entry = registerById.get(id);
      setForm({ ...EMPTY, choice, type: entry?.type || "other", documentId: id, description: entry?.description || "", reference: entry?.reference || "", documentDate: entry?.issueDate || "", signedOn: entry?.signedOn || "" });
    } else setForm({ ...EMPTY, choice, type: id });
  };
  const problem = resolutionProblem(form);
  const reading = form.contractId || form.documentId;

  return (
    <div className="mt-3 space-y-4 rounded-xl bg-red-50 p-4 ring-1 ring-red-200" data-testid="discrepancy-panel">
      <div>
        <p className="text-sm font-semibold text-red-900">Resolve the salary discrepancy for {monthLabel(term.effectiveFromMonth)}</p>
        <ul className="mt-1 list-disc pl-5 text-xs text-red-800">
          {(term.discrepancy?.reasons || []).map((reason) => <li key={reason}>{CONFLICT_LABELS[reason] || reason}</li>)}
          {problems.map((reason, index) => <li key={`${reason.code}-${reason.documentId}-${index}`}>{documentTypeLabel(registerById.get(reason.documentId)?.type)} {registerById.get(reason.documentId)?.reference || ""}: {PROBLEM_LABELS[reason.code] || reason.code}</li>)}
        </ul>
        <p className="mt-1 text-xs text-red-800">The system never chooses between documents. Select the signed document that is authoritative and say why.</p>
      </div>

      <div className="grid gap-3 md:grid-cols-2" data-testid="discrepancy-documents">
        <div className={`${cardClassName} p-3 text-xs`}>
          <p className="font-semibold text-slate-800">Salary term</p>
          <p className="text-base font-bold text-slate-900">{formatMoney(term.amount, term.currency)}</p>
          <p className="text-slate-600">{documentTypeLabel(term.source?.type)} {term.source?.reference || term.source?.documentName || ""}</p>
        </div>
        {contracts.map((contract) => (
          <div key={contract.contractId} className={`${cardClassName} p-3 text-xs`}>
            <p className="font-semibold text-slate-800">Saved contract {contract.contractId}</p>
            <p className="text-base font-bold text-slate-900">{contract.amountText || "no salary written"} {contract.currency}</p>
            <p className="text-slate-600">Version {contract.contractVersion ?? "?"} · {contract.startDate || "no start"}{contract.endDate ? ` to ${contract.endDate}` : " onward"}</p>
          </div>
        ))}
        {candidates.map((entry) => (
          <div key={entry.documentId} className={`${cardClassName} p-3 text-xs`}>
            <p className="font-semibold text-slate-800">{documentTypeLabel(entry.type)} {entry.reference}</p>
            <p className="text-base font-bold text-slate-900">{formatMoney(entry.amount, entry.currency)}</p>
            <p className="text-slate-600">Issued {entry.issueDate || "unknown"} · effective {entry.effectiveDate || "unknown"} · {entry.signedStatus || "status unknown"}</p>
          </div>
        ))}
      </div>

      <label className="block text-xs font-semibold text-slate-700">Authoritative signed document
        <select value={form.choice} onChange={choose} className={fieldClassName} aria-label="Authoritative document">
          <option value="">Choose the authoritative document…</option>
          {contracts.map((contract) => <option key={contract.contractId} value={`contract:${contract.contractId}`}>Saved Employment Contract {contract.contractId} ({contract.amountText || "no salary"} {contract.currency})</option>)}
          {documents.filter((entry) => !["superseded", "withdrawn"].includes(entry.validity)).map((entry) => <option key={entry.id} value={`document:${entry.id}`}>Register: {documentTypeLabel(entry.type)} {entry.reference}</option>)}
          {DOCUMENT_TYPES.map(([value, label]) => <option key={value} value={`type:${value}`}>{label} (not saved in the system)</option>)}
        </select>
      </label>

      {form.choice && (
        <div className="grid gap-3 sm:grid-cols-2">
          {form.type === "other" && <label className="text-xs font-semibold text-slate-700 sm:col-span-2">Describe the document<input aria-label="Document description" value={form.description} onChange={set("description")} maxLength={500} className={fieldClassName} /></label>}
          <label className="text-xs font-semibold text-slate-700">Reference<input aria-label="Document reference" value={form.reference} onChange={set("reference")} maxLength={200} className={fieldClassName} /></label>
          <label className="text-xs font-semibold text-slate-700">Document date<input aria-label="Document date" type="date" value={form.documentDate} onChange={set("documentDate")} className={fieldClassName} /></label>
          <label className="text-xs font-semibold text-slate-700">Signed on (optional)<input aria-label="Signed on date" type="date" value={form.signedOn} onChange={set("signedOn")} className={fieldClassName} /></label>
          {reading ? (
            <p className="self-end text-xs text-slate-600" data-testid="amount-read-note">The amount is read from the {form.contractId ? "saved contract" : "register document"}; it cannot be typed.</p>
          ) : (
            <>
              <label className="text-xs font-semibold text-slate-700">Monthly amount the document states<input aria-label="Authoritative amount" inputMode="decimal" value={form.amount} onChange={set("amount")} className={fieldClassName} /></label>
              <label className="text-xs font-semibold text-slate-700">Currency<input aria-label="Authoritative currency" maxLength={3} value={form.currency} onChange={set("currency")} className={fieldClassName} /></label>
            </>
          )}
          <label className="text-xs font-semibold text-slate-700 sm:col-span-2">Reason (at least {MIN_REASON_LENGTH} characters)<textarea aria-label="Resolution reason" rows={2} maxLength={500} value={form.reason} onChange={set("reason")} className={fieldClassName} /></label>
        </div>
      )}
      {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={Boolean(problem) || busy} title={problem} onClick={() => onSubmit(toResolutionInput(form, term.version, term.discrepancy?.month))}
          className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Record resolution</button>
        <button type="button" onClick={onCancel} className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-600 ring-1 ring-slate-200">Cancel</button>
      </div>
    </div>
  );
}
