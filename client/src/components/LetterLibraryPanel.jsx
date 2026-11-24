// Which images a document carries, the saved wording templates, and what was issued before.
import { useState } from "react";
import { saveLetterTemplate } from "../api/templateApi";
import { templateFieldsOf } from "../letters/templateFields";
import { toast } from "../utils/toast";
import { formatDateTime } from "../utils/userTime.js";

const KINDS = [["logo", "Logo"], ["signature", "Signature"], ["stamp", "Department stamp"]];
const input = "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700";
const when = (value) => formatDateTime(value, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }, "en-GB");

function LetterLibraryPanel({ type, letter, library, onUseTemplate, onUseIssued }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const templates = library.templates.filter((item) => item.type === type);

  const save = async () => {
    setBusy(true);
    try {
      const response = await saveLetterTemplate({ type, name: name.trim(), fields: templateFieldsOf(letter), appearance: library.look.appearance, assets: library.chosen });
      if (Array.isArray(response.data?.data)) library.setTemplates(response.data.data);
      toast.success(`Template “${name.trim()}” saved`);
    } catch (error) {
      toast.error(error.response?.data?.message || "The template could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="rounded-2xl bg-white p-5 text-sm shadow-sm ring-1 ring-slate-200/70" data-testid="letter-library">
      <summary className="cursor-pointer text-sm font-bold uppercase tracking-wide text-teal-700">Logo, signature and saved templates</summary>
      <div className="mt-4 space-y-4">
        {library.fromSaved && (
          <div className="rounded-xl bg-amber-50 p-3 text-amber-900" role="status">
            <p>This prints with the company details and images saved with it.</p>
            <button type="button" className="action-btn mt-2" onClick={() => library.useSnapshot(null)}>Use today&apos;s company details and images</button>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          {KINDS.map(([kind, label]) => (
            <label key={kind} className="block font-semibold text-slate-700">
              {label}
              <select className={input} value={library.chosen[`${kind}Id`]} onChange={(event) => library.choose(kind, event.target.value)}>
                <option value="">Default</option>
                <option value="none">None</option>
                {library.assets.filter((asset) => asset.kind === kind).map((asset) => (
                  <option key={asset.id} value={asset.id}>{asset.name}{asset.owner ? ` · ${asset.owner}` : ""}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
        {templates.length > 0 && (
          <label className="block font-semibold text-slate-700">
            Use a saved template
            <select className={input} value="" onChange={(event) => { const found = templates.find((item) => item.id === event.target.value); if (found) onUseTemplate(found); }}>
              <option value="">Choose a template…</option>
              {templates.map((item) => <option key={item.id} value={item.id}>{item.name} (version {item.version})</option>)}
            </select>
          </label>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <label className="block flex-1 font-semibold text-slate-700">
            Save this wording as a template
            <input className={input} value={name} maxLength={80} placeholder="Template name" onChange={(event) => setName(event.target.value)} />
          </label>
          <button type="button" className="action-btn" disabled={busy || !name.trim()} onClick={save}>Save template</button>
        </div>
        <p className="text-xs text-slate-500">The person&apos;s name, address, ID, dates and salary are not part of a template. Saving an existing name adds a version.</p>
        {library.issued.length > 0 && (
          <div>
            <p className="font-semibold text-slate-700">Issued before</p>
            <ul className="mt-1 divide-y divide-slate-100">
              {library.issued.filter((item) => item.type === type).slice(0, 10).map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-2 py-1.5">
                  <span>{when(item.issuedAt)} · {item.issuedBy}</span>
                  <button type="button" className="action-btn" onClick={() => onUseIssued(item)}>Open as issued</button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}

export default LetterLibraryPanel;
