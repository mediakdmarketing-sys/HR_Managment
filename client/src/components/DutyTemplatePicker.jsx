import { useEffect, useState } from "react";
import { getDutyTemplates, saveDutyTemplate } from "../api/templateApi";
import { toast } from "../utils/toast";
import { BUILT_IN_DUTY_TEMPLATES } from "../letters/letterDefaults";

// Saved duties per position. The offer letter itself keeps only the text HR ends up with.
function DutyTemplatePicker({ position, duties, onUse }) {
  const [saved, setSaved] = useState([]);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    let active = true;
    getDutyTemplates()
      .then((response) => active && setSaved(Array.isArray(response.data?.data) ? response.data.data : []))
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const names = new Set(saved.map((template) => template.name.toLowerCase()));
  const templates = [...saved, ...BUILT_IN_DUTY_TEMPLATES.filter((template) => !names.has(template.name.toLowerCase()))];

  const save = async () => {
    setIsSaving(true);
    try {
      const response = await saveDutyTemplate({ name: position, duties });
      setSaved(response.data.data);
      toast.success(`Duties saved for ${position}`, { theme: "dark" });
    } catch (error) {
      toast.error(error.response?.data?.message || "The duties could not be saved.", { theme: "dark" });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="mt-4 flex flex-wrap items-end gap-3">
      <label className="block text-sm font-semibold text-slate-700">
        Use saved duties
        <select
          value=""
          onChange={(event) => {
            const chosen = templates.find((template) => template.id === event.target.value);
            if (chosen) onUse(chosen.duties);
          }}
          className="mt-1 block rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700"
        >
          <option value="">Choose a position…</option>
          {templates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
        </select>
      </label>
      <button type="button" className="action-btn" disabled={isSaving || !String(position || "").trim() || !String(duties || "").trim()} onClick={save}>
        Save these duties for this position
      </button>
    </div>
  );
}

export default DutyTemplatePicker;
