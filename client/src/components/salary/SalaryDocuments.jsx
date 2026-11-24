import { useEffect, useState } from "react";
import FieldFlag from "./FieldFlag";
import { cardClassName, fieldClassName } from "../attendance/shared";
import { createSalaryDocument, supersedeSalaryDocument, updateSalaryDocument, withdrawSalaryDocument } from "../../api/salaryApi";
import {
  ALL_INCLUSIVE_LABELS, DOCUMENT_TYPES, EMPTY_DOCUMENT_FORM, EMPTY_LINE, RELATIONSHIPS, SIGNED_LABELS, VALIDITY_LABELS, documentToForm, documentTypeLabel, toDocumentInput,
} from "../../utils/salaryDocuments";
import { MIN_NOTE_LENGTH, SIGNED_STATUSES, formatMoney, monthLabel } from "../../utils/salaryTerms";

const message = (error, fallback) => error.response?.data?.message || error.message || fallback;

function DocumentForm({ initial, flags = {}, others, busy, error, editing, onCancel, onSubmit }) {
  const [form, setForm] = useState(initial);
  const set = (field) => (event) => setForm({ ...form, [field]: event.target.type === "checkbox" ? event.target.checked : event.target.value });
  const setLine = (index, field, value) => setForm({ ...form, lines: form.lines.map((line, position) => (position === index ? { ...line, [field]: value } : line)) });
  return (
    <form onSubmit={(event) => { event.preventDefault(); onSubmit(toDocumentInput(form)); }} className={`${cardClassName} space-y-4 p-5`} data-testid="document-form">
      <h3 className="text-base font-semibold text-slate-900">{editing ? "Edit salary document" : "Register a document"}</h3>
      <p className="text-xs text-slate-500">Only the reference is stored, never the file. Leave a date empty if it is not known: the document then goes to HR review instead of being guessed.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs font-semibold text-slate-600">Document type
          <select aria-label="Register document type" value={form.type} onChange={set("type")} className={fieldClassName}>{DOCUMENT_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Reference
          <input aria-label="Register reference" required maxLength={200} value={form.reference} onChange={set("reference")} className={fieldClassName} />
          <FieldFlag flag={flags.reference} />
        </label>
        {form.type === "other" && <label className="text-xs font-semibold text-slate-600">Description<input aria-label="Register description" required maxLength={500} value={form.description} onChange={set("description")} className={fieldClassName} /></label>}
        <label className="text-xs font-semibold text-slate-600">Official issue date<input aria-label="Register issue date" type="date" value={form.issueDate} onChange={set("issueDate")} className={fieldClassName} /><FieldFlag flag={flags.issueDate} /></label>
        <label className="text-xs font-semibold text-slate-600">Effective date<input aria-label="Register effective date" type="date" value={form.effectiveDate} onChange={set("effectiveDate")} className={fieldClassName} /><FieldFlag flag={flags.effectiveDate} /></label>
        <label className="text-xs font-semibold text-slate-600">End date (optional)<input aria-label="Register end date" type="date" value={form.endDate} onChange={set("endDate")} className={fieldClassName} /></label>
        <label className="text-xs font-semibold text-slate-600">Signed status
          <select aria-label="Register signed status" required value={form.signedStatus} onChange={set("signedStatus")} className={fieldClassName}>{form.signedStatus === "" && <option value="">Choose</option>}{SIGNED_STATUSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          <FieldFlag flag={flags.signedStatus} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Date signed (kept apart from the issue date)<input aria-label="Register signed on" type="date" value={form.signedOn} onChange={set("signedOn")} className={fieldClassName} /><FieldFlag flag={flags.signedOn} /></label>
        <label className="text-xs font-semibold text-slate-600">Validity
          <select aria-label="Register validity" value={form.validity} onChange={set("validity")} className={fieldClassName}><option value="valid">Valid</option><option value="unclear">Unclear</option></select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Relationship to other documents
          <select aria-label="Register relationship" value={form.relationshipKind} onChange={set("relationshipKind")} className={fieldClassName}>{RELATIONSHIPS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        </label>
        {["supersedes", "amends"].includes(form.relationshipKind) && (
          <label className="text-xs font-semibold text-slate-600">Which document
            <select aria-label="Related document" value={form.relationshipDocumentId} onChange={set("relationshipDocumentId")} className={fieldClassName}>
              <option value="">Choose</option>{others.map((entry) => <option key={entry.id} value={entry.id}>{documentTypeLabel(entry.type)} {entry.reference}</option>)}
            </select>
          </label>
        )}
        <label className="flex items-center gap-2 self-end text-xs font-semibold text-slate-700 sm:col-span-3">
          <input aria-label="Employee identity confirmed" type="checkbox" checked={form.identityConfirmed} onChange={set("identityConfirmed")} />
          I confirm this document belongs to this employee.
        </label>
      </div>
      <div className="space-y-2">
        <p className="text-xs font-semibold text-slate-600">Salary lines</p>
        <FieldFlag flag={flags.lines} />
        {form.lines.map((line, index) => (
          <div key={index} className="grid gap-2 sm:grid-cols-6" data-testid="salary-line">
            <input aria-label={`Line ${index + 1} first month`} type="month" required value={line.fromMonth} onChange={(event) => setLine(index, "fromMonth", event.target.value)} className={fieldClassName} />
            <input aria-label={`Line ${index + 1} last month`} type="month" value={line.toMonth} onChange={(event) => setLine(index, "toMonth", event.target.value)} className={fieldClassName} />
            <input aria-label={`Line ${index + 1} amount`} inputMode="decimal" required value={line.amount} onChange={(event) => setLine(index, "amount", event.target.value)} className={fieldClassName} />
            <input aria-label={`Line ${index + 1} currency`} maxLength={3} required value={line.currency} onChange={(event) => setLine(index, "currency", event.target.value)} className={fieldClassName} />
            <select aria-label={`Line ${index + 1} all-inclusive`} value={line.allInclusive} onChange={(event) => setLine(index, "allInclusive", event.target.value)} className={fieldClassName}>
              {Object.entries(ALL_INCLUSIVE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            {form.lines.length > 1 && <button type="button" onClick={() => setForm({ ...form, lines: form.lines.filter((_, position) => position !== index) })} className="rounded-xl bg-white px-3 py-2 text-xs font-semibold text-red-700 ring-1 ring-red-200">Remove line</button>}
          </div>
        ))}
        <button type="button" onClick={() => setForm({ ...form, lines: [...form.lines, { ...EMPTY_LINE }] })} className="rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">Add a salary line</button>
      </div>
      {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{editing ? "Save changes" : "Save document"}</button>
        <button type="button" onClick={onCancel} className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-600 ring-1 ring-slate-200">Cancel</button>
      </div>
    </form>
  );
}

// The salary document register of one employee: what each salary document says, as HR recorded it.
export default function SalaryDocuments({ employeeId, documents, onChanged, fill = null, suggestion = null, onFillUsed }) {
  const [panel, setPanel] = useState(null); // { kind: "add" | "edit" | "retire", document?, retire?: "supersede" | "withdraw" }
  // Values read from a document HR chose above open the form once.
  const [used, setUsed] = useState(null);
  if (fill && fill !== used) {
    setUsed(fill);
    setPanel({ kind: "add", ...fill });
  }
  useEffect(() => {
    if (!fill) return;
    onFillUsed?.();
    setTimeout(() => window.document.querySelector('[data-testid="document-form"]')?.scrollIntoView({ behavior: "smooth" }), 0);
  }, [fill, onFillUsed]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [newerId, setNewerId] = useState("");
  const close = () => { setPanel(null); setError(""); setReason(""); setNewerId(""); };
  const run = async (work, done) => {
    setBusy(true); setError("");
    try { await work(); close(); await onChanged(done); } catch (failure) { setError(message(failure, "The change could not be saved.")); } finally { setBusy(false); }
  };
  const live = documents.filter((entry) => !["superseded", "withdrawn"].includes(entry.validity));
  const retired = documents.filter((entry) => ["superseded", "withdrawn"].includes(entry.validity));

  return (
    <section className="space-y-3" data-testid="salary-documents">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">Salary documents</h2>
        <button type="button" onClick={() => { setPanel({ kind: "add", ...(suggestion || {}), key: Date.now() }); setError(""); }} className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-300">Register a document</button>
      </div>
      <p className="text-xs text-slate-500">The register of what each signed document states. The latest valid document decides which amount applies; it never changes a confirmed salary: a newer document leads to a candidate salary that HR confirms.</p>
      {live.length === 0 && <p className="rounded-2xl bg-white p-4 text-sm text-slate-500 shadow-sm ring-1 ring-slate-200/70">No salary document is registered for this employee.</p>}
      {live.map((entry) => (
        <div key={entry.id} className={`${cardClassName} p-4`} data-testid={`document-${entry.reference}`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-slate-900">{documentTypeLabel(entry.type)} · {entry.reference}</p>
              <p className="text-xs text-slate-500">Issued {entry.issueDate || "date unknown"} · effective {entry.effectiveDate || "date unknown"} · {SIGNED_LABELS[entry.signedStatus] || "status unknown"}{entry.signedOn ? ` on ${entry.signedOn}` : ""} · {VALIDITY_LABELS[entry.validity]}</p>
              <p className="text-xs text-slate-500">{entry.identityConfirmed?.by ? `Identity confirmed by ${entry.identityConfirmed.by}` : "Identity not confirmed"}</p>
              <ul className="mt-1 text-xs text-slate-700">{entry.salaryLines.map((line, index) => <li key={index}>{monthLabel(line.fromMonth)}{line.toMonth ? ` to ${monthLabel(line.toMonth)}` : " onward"}: <strong>{formatMoney(line.amount, line.currency)}</strong> · {ALL_INCLUSIVE_LABELS[line.allInclusive]}</li>)}</ul>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => { setPanel({ kind: "edit", document: entry }); setError(""); }} className="rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">Edit</button>
              <button type="button" onClick={() => { setPanel({ kind: "retire", retire: "supersede", document: entry }); setError(""); }} className="rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">Supersede…</button>
              <button type="button" onClick={() => { setPanel({ kind: "retire", retire: "withdraw", document: entry }); setError(""); }} className="rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-red-700 ring-1 ring-red-200">Withdraw…</button>
            </div>
          </div>
          {panel?.kind === "retire" && panel.document.id === entry.id && (
            <div className="mt-3 space-y-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200" data-testid="retire-panel">
              <p className="text-sm font-semibold text-slate-800">{panel.retire === "supersede" ? "Supersede" : "Withdraw"} {entry.reference}</p>
              {panel.retire === "supersede" && (
                <label className="block text-xs font-semibold text-slate-600">Newer document that supersedes it
                  <select aria-label="Newer document" value={newerId} onChange={(event) => setNewerId(event.target.value)} className={fieldClassName}>
                    <option value="">Choose</option>{live.filter((other) => other.id !== entry.id).map((other) => <option key={other.id} value={other.id}>{documentTypeLabel(other.type)} {other.reference}</option>)}
                  </select>
                </label>
              )}
              <label className="block text-xs font-semibold text-slate-600">Reason (at least {MIN_NOTE_LENGTH} characters)<textarea aria-label="Register retire reason" rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} className={fieldClassName} /></label>
              {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
              <div className="flex gap-2">
                <button type="button" disabled={busy || reason.trim().length < MIN_NOTE_LENGTH || (panel.retire === "supersede" && !newerId)}
                  onClick={() => run(() => (panel.retire === "supersede" ? supersedeSalaryDocument(entry.id, { version: entry.version, supersededBy: newerId, reason }) : withdrawSalaryDocument(entry.id, entry.version, reason)), panel.retire === "supersede" ? "Salary document superseded." : "Salary document withdrawn.")}
                  className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{panel.retire === "supersede" ? "Supersede" : "Withdraw"}</button>
                <button type="button" onClick={close} className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-600 ring-1 ring-slate-200">Cancel</button>
              </div>
            </div>
          )}
        </div>
      ))}
      {panel?.kind === "add" && (
        <DocumentForm key={panel.key || "add"} initial={panel.form || EMPTY_DOCUMENT_FORM} flags={panel.flags} others={live} busy={busy} error={error} onCancel={close}
          onSubmit={(input) => run(() => createSalaryDocument(employeeId, input), "Salary document saved.")} />
      )}
      {panel?.kind === "edit" && (
        <DocumentForm initial={documentToForm(panel.document)} others={live.filter((other) => other.id !== panel.document.id)} editing busy={busy} error={error} onCancel={close}
          onSubmit={(input) => run(() => updateSalaryDocument(panel.document.id, input, panel.document.version), "Salary document updated.")} />
      )}
      {retired.length > 0 && (
        <details className="rounded-2xl bg-white p-4 text-sm shadow-sm ring-1 ring-slate-200/70">
          <summary className="cursor-pointer font-semibold text-slate-700">Superseded or withdrawn documents ({retired.length})</summary>
          <ul className="mt-2 space-y-1 text-slate-600">{retired.map((entry) => <li key={entry.id}>{documentTypeLabel(entry.type)} {entry.reference}: {VALIDITY_LABELS[entry.validity]} by {entry.retiredBy}: {entry.retirementReason}</li>)}</ul>
        </details>
      )}
    </section>
  );
}
