import { DESCRIPTION_REQUIRED_TYPES, SOURCE_TYPES, validateJoiningDateSource } from "../utils/joiningDateSource";

const fieldClass = "mt-1 w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-normal text-slate-700 outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

/**
 * Where a joining date comes from (3A.2). Controlled: `value` is the source, `onChange` gets the next
 * one. `mode` is "edit" (a reason is always required), "create" or "import" (a reason is required only
 * for HR record and Other). The same rule table and messages as the server show here.
 */
export default function JoiningDateSourceFields({ value, onChange, mode, title = "Source of the joining date", note, showErrors = false, testId = "joining-source" }) {
  const checked = validateJoiningDateSource(value, { mode });
  const describes = DESCRIPTION_REQUIRED_TYPES.includes(value.type);
  const set = (field) => (event) => onChange({ ...value, [field]: event.target.value });
  const reasonRequired = mode === "edit" || describes;
  return (
    <fieldset data-testid={testId} className="rounded-xl border border-amber-200 bg-amber-50 p-4 sm:col-span-2">
      <legend className="px-1 text-sm font-semibold text-amber-900">{title}</legend>
      <p className="text-xs text-amber-800">{note || "Name the document this date comes from. It is recorded with who changed it and when."}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold text-slate-700">
          Source type
          <select aria-label="Source type" value={value.type} onChange={set("type")} className={fieldClass}>
            <option value="">Choose a source</option>
            {SOURCE_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold text-slate-700">
          Reference
          <input aria-label="Source reference" maxLength={200} value={value.reference} onChange={set("reference")} placeholder="Title or number of the document" className={fieldClass} />
        </label>
        <label className="text-sm font-semibold text-slate-700">
          Document date
          <input aria-label="Source document date" type="date" value={value.documentDate} onChange={set("documentDate")} className={fieldClass} />
        </label>
        <label className="text-sm font-semibold text-slate-700">
          Date signed (optional)
          <input aria-label="Source signing date" type="date" value={value.signedOn} onChange={set("signedOn")} className={fieldClass} />
        </label>
        {describes && (
          <label className="text-sm font-semibold text-slate-700 sm:col-span-2">
            Description
            <input aria-label="Source description" maxLength={500} value={value.description} onChange={set("description")} placeholder="What this source is" className={fieldClass} />
          </label>
        )}
        <label className="text-sm font-semibold text-slate-700 sm:col-span-2">
          Reason {reasonRequired ? "" : "(optional)"}
          <textarea aria-label="Source reason" rows={2} maxLength={500} value={value.reason} onChange={set("reason")} placeholder={mode === "edit" ? "Why the date is being changed (at least 10 characters)" : "Why (at least 10 characters when required)"} className={fieldClass} />
        </label>
      </div>
      {showErrors && !checked.ok && <p role="alert" data-testid={`${testId}-error`} className="mt-3 text-sm font-medium text-red-700">{checked.error}</p>}
    </fieldset>
  );
}
