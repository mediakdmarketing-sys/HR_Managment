// The one loading look used across the HRMS: the animated blocks, centred in whatever is loading, with
// the wording underneath. It is drawn only while something is really loading.
import { BlockLoader } from "./Art";

const PLACE = {
  screen: "fixed inset-0 z-40 bg-slate-100 dark:bg-[#0b1220]", // the whole window
  centre: "pointer-events-none fixed left-1/2 top-1/2 z-40 !w-auto min-w-44 -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white px-6 py-5 shadow-xl ring-1 ring-slate-200/70", // a page's main load
  page: "min-h-[60vh]",                                       // a whole page
  rows: "min-h-48 py-8",                                      // a list or card
  inline: "py-4",                                             // a small section
};

/** `variant`: "screen", "centre", "page", "rows" or "inline". */
export function Loading({ label = "Loading", variant = "inline", className = "" }) {
  return (
    <span role="status" data-variant={variant} className={`loader flex w-full flex-col items-center justify-center gap-2 text-center text-sm font-medium text-slate-500 ${PLACE[variant]} ${className}`}>
      <BlockLoader size={variant === "inline" ? "small" : "large"} />
      <span>{label}</span>
    </span>
  );
}
