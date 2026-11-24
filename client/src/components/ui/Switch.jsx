// An on/off switch: a real checkbox (keyboard and screen readers work) with the state written
// beside it, so it does not rely on colour.
export default function Switch({ checked, onChange, label, disabled = false }) {
  return (
    <label className={`inline-flex shrink-0 items-center gap-2 ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} aria-label={label} className="peer sr-only" />
      <span aria-hidden="true" className={`relative h-6 w-11 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-teal-500 peer-focus-visible:ring-offset-2 ${checked ? "bg-teal-600" : "bg-slate-300"}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? "left-[1.375rem]" : "left-0.5"}`} />
      </span>
      <span aria-hidden="true" className="w-7 text-xs font-semibold text-slate-600">{checked ? "On" : "Off"}</span>
    </label>
  );
}
