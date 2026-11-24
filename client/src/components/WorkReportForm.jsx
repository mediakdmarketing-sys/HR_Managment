// The monthly work report form: a new report or a correction, with an optional PDF. With
// `fileOnly` (correcting a report the employee sent) only the PDF can be replaced.
import { useState } from "react";
import { toast } from "../utils/toast";
import { MONTHS, readFileAsDataUrl, reportFileProblem } from "../utils/workReports";
import { userNow } from "../utils/userTime.js";

const TEXT = [
  ["summary", "Summary", "Overall performance and achievements this month..."],
  ["tasksCompleted", "Tasks Completed", "List the main tasks completed..."],
  ["projectsWorkedOn", "Projects Worked On", "Project names and contributions..."],
  ["challengesFaced", "Challenges Faced", "Any blockers, issues or difficulties..."],
  ["goalsNextMonth", "Goals for Next Month", "What is planned next..."],
];
const fieldClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-teal-500";

// `report` is the report being corrected; without it the month and year can be chosen.
export default function WorkReportForm({ report = null, onSave, onCancel, saveLabel, submitLabel = "", fileOnly = false }) {
  const now = userNow();
  const [form, setForm] = useState(() => ({
    month: report?.month || now.getMonth() + 1,
    year: report?.year || now.getFullYear(),
    ...Object.fromEntries(TEXT.map(([key]) => [key, report?.[key] || ""])),
    hoursWorked: report?.hoursWorked || "",
  }));
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (key) => (event) => setForm((value) => ({ ...value, [key]: event.target.value }));
  const years = Array.from({ length: 5 }, (_, index) => now.getFullYear() - index);

  const save = async (submit) => {
    if (fileOnly && !file) return toast.error("Choose the corrected PDF.", { theme: "dark" });
    if (!form.summary.trim() && !file && !report?.hasFile) return toast.error("Write a summary or attach a PDF.", { theme: "dark" });
    setSaving(true);
    try {
      const { month, year, hoursWorked, ...text } = form;
      const payload = fileOnly ? {} : { ...text, hoursWorked: hoursWorked === "" ? null : Number(hoursWorked) };
      if (!report) Object.assign(payload, { month: Number(month), year: Number(year) });
      if (file) payload.file = { fileName: file.name, fileType: file.type, fileBase64: await readFileAsDataUrl(file) };
      await onSave(payload, submit);
    } catch (error) {
      toast.error(error.response?.data?.message || "The report could not be saved.", { theme: "dark" });
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  const chooseFile = (event) => {
    const chosen = event.target.files?.[0] || null;
    const problem = chosen ? reportFileProblem(chosen) : "";
    if (problem) {
      event.target.value = "";
      setFile(null);
      return toast.error(problem, { theme: "dark" });
    }
    return setFile(chosen);
  };

  return (
    <form onSubmit={(event) => { event.preventDefault(); save(false); }} className="space-y-4 rounded-2xl border border-teal-200 bg-teal-50/40 p-5" data-testid="work-report-form">
      <p className="text-sm font-semibold text-slate-800">{report ? "Edit Work Report" : "New Monthly Work Report"}</p>

      {!report && (
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs font-semibold text-slate-500">Month
            <select value={form.month} onChange={set("month")} className={`mt-1 ${fieldClass}`}>
              {MONTHS.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
            </select>
          </label>
          <label className="block text-xs font-semibold text-slate-500">Year
            <select value={form.year} onChange={set("year")} className={`mt-1 ${fieldClass}`}>
              {years.map((year) => <option key={year} value={year}>{year}</option>)}
            </select>
          </label>
        </div>
      )}

      {!fileOnly && TEXT.map(([key, label, placeholder]) => (
        <label key={key} className="block text-xs font-semibold text-slate-500">{label}
          <textarea value={form[key]} onChange={set(key)} placeholder={placeholder} maxLength={5000} className={`mt-1 min-h-16 ${fieldClass}`} />
        </label>
      ))}

      <div className="flex flex-wrap gap-4">
        {!fileOnly && (
          <label className="block text-xs font-semibold text-slate-500">Hours Worked
            <input type="number" min={0} max={744} value={form.hoursWorked} onChange={set("hoursWorked")} className={`mt-1 !w-32 ${fieldClass}`} />
          </label>
        )}
        <label className="block min-w-56 flex-1 text-xs font-semibold text-slate-500">{report?.hasFile ? "Replace PDF (optional)" : "Attach PDF (optional, up to 5 MB)"}
          <input type="file" accept="application/pdf,.pdf" onChange={chooseFile} className="mt-1 block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-200 file:px-3 file:py-2 file:text-xs file:font-semibold" />
        </label>
      </div>

      <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
        <button type="submit" disabled={saving} className="rounded-xl bg-teal-700 px-5 py-2 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-50">
          {saving ? "Saving..." : saveLabel}
        </button>
        {submitLabel && (
          <button type="button" disabled={saving} onClick={() => save(true)} className="rounded-xl border border-teal-700 px-5 py-2 text-sm font-semibold text-teal-700 transition hover:bg-teal-50 disabled:opacity-50">
            {submitLabel}
          </button>
        )}
        <button type="button" onClick={onCancel} className="rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-200">Cancel</button>
      </div>
    </form>
  );
}
