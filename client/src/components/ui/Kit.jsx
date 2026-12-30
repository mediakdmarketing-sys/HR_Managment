// Small shared pieces for the recruitment list pages (Jobs, Candidates, All Interviews),
// so the three pages share one look: stat cards, filter chips, search box and empty state.
import { Search, X } from "lucide-react";
import { NoResultsArt } from "./Art";
import { Loading } from "./Loader";

const TONES = {
  slate: "text-slate-800",
  teal: "text-teal-700",
  amber: "text-amber-700",
  green: "text-emerald-700",
  indigo: "text-indigo-700",
  red: "text-red-700",
};

export const StatCard = ({ label, value, hint, tone = "slate" }) => (
  <div className="rounded-xl bg-white px-4 py-3 shadow-sm ring-1 ring-slate-200/70">
    <p className="text-xs font-semibold text-slate-500">{label}</p>
    <p className={`mt-1 text-2xl font-bold tabular-nums ${TONES[tone]}`}>{value}</p>
    {hint && <p className="mt-0.5 truncate text-[11px] text-slate-500">{hint}</p>}
  </div>
);

export const StatGrid = ({ children, label, columns = 4 }) => (
  <div className={`grid grid-cols-2 gap-3 ${columns === 5 ? "lg:grid-cols-5" : "lg:grid-cols-4"}`} role="group" aria-label={label}>{children}</div>
);

// Pill filters with counts; the selected one is highlighted. Scrolls sideways on a phone.
export const FilterChips = ({ options, value, onChange, label, role }) => (
  <div className="flex gap-2 overflow-x-auto pb-1" role={role || "group"} aria-label={label}>
    {options.map(({ id, label: text, count }) => {
      const selected = value === id;
      return (
        <button
          key={id}
          type="button"
          role={role === "tablist" ? "tab" : undefined}
          aria-selected={role === "tablist" ? selected : undefined}
          aria-pressed={role === "tablist" ? undefined : selected}
          onClick={() => onChange(id)}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 ${
            selected ? "border-teal-300 bg-teal-50 text-teal-800" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
          }`}
        >
          {text}
          {typeof count === "number" && (
            <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${selected ? "bg-teal-100 text-teal-800" : "bg-slate-100 text-slate-600"}`}>{count}</span>
          )}
        </button>
      );
    })}
  </div>
);

export const SearchBox = ({ value, onChange, placeholder, label, ...props }) => (
  <label className="relative block min-w-52 flex-1 sm:max-w-sm">
    <span className="sr-only">{label || placeholder}</span>
    <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
    <input
      type="search"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      aria-label={label || placeholder}
      className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
      {...props}
    />
  </label>
);

export const SelectBox = ({ label, value, onChange, children }) => (
  <label className="flex min-w-0 max-w-full items-center gap-2 text-xs font-semibold text-slate-500">
    <span className="whitespace-nowrap">{label}</span>
    <select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-sm font-medium text-slate-700 outline-none focus:border-teal-500 sm:max-w-xs"
    >
      {children}
    </select>
  </label>
);

export const EmptyState = ({ icon: Icon, title, children, onClear, testId }) => (
  <div className="flex flex-col items-center gap-2 px-6 py-12 text-center" data-testid={testId}>
    {/* A search or filter that found nothing gets the telescope; a list that is simply empty keeps its icon. */}
    {onClear ? <NoResultsArt /> : Icon && <span className="grid h-11 w-11 place-content-center rounded-full bg-slate-100 text-slate-500"><Icon size={20} aria-hidden="true" /></span>}
    <p className="text-sm font-semibold text-slate-700">{title}</p>
    {children && <p className="max-w-sm text-sm text-slate-500">{children}</p>}
    {onClear && (
      <button type="button" onClick={onClear} className="mt-1 inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
        <X size={13} aria-hidden="true" /> Clear filters
      </button>
    )}
  </div>
);

export const LoadingRows = ({ label = "Loading" }) => <Loading variant="rows" label={label} />;

export const PageIntro = ({ title, description, actions }) => (
  <header className="flex flex-wrap items-start justify-between gap-3">
    <div>
      <h2 className="text-lg font-bold text-slate-800">{title}</h2>
      {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </header>
);
