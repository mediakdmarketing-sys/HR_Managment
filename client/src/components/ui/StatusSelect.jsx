// The one status control: a compact, coloured dropdown. It is a real <select> (keyboard and phone
// friendly). While a change is being saved it is disabled and shows a spinner.
import { useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { statusChip, statusSolid } from "../../utils/statusStyles";

export default function StatusSelect({ value, options, onChange, label, disabled = false, className = "" }) {
  const [saving, setSaving] = useState(false);
  const choices = options.includes(value) ? options : [...options, value];

  const change = async (event) => {
    setSaving(true);
    try {
      await onChange(event.target.value);
    } finally {
      setSaving(false);
    }
  };

  return (
    // The key restarts the small highlight animation each time the status changes.
    <span key={value} className={`status-select relative inline-flex min-w-36 items-center rounded-full ${statusChip(value)} ${className}`}>
      <span aria-hidden="true" className="pointer-events-none absolute left-3 h-2 w-2 rounded-full" style={{ background: statusSolid(value) }} />
      <select
        aria-label={label}
        aria-busy={saving || undefined}
        value={value}
        disabled={disabled || saving}
        onChange={change}
        className="w-full cursor-pointer appearance-none rounded-full bg-transparent py-1.5 pl-7 pr-8 text-xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:cursor-wait"
      >
        {choices.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
      <span aria-hidden="true" className="pointer-events-none absolute right-2.5">
        {saving ? <Loader2 size={13} className="animate-spin" /> : <ChevronDown size={13} />}
      </span>
    </span>
  );
}
