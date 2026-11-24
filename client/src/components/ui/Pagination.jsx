// "Showing 1–10 of 45", page size, Previous / page x of y / Next. By default it is hidden while
// everything fits on the smallest page; `always` keeps it for main directory tables.
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PAGE_SIZES } from "../../utils/pagination";

const button = "action-btn disabled:cursor-not-allowed disabled:opacity-40";

export default function Pagination({ pagination, noun = "records", always = false, className = "" }) {
  const { page, pages, size, total, from, to, setPage, setSize } = pagination;
  if (!total || (!always && total <= PAGE_SIZES[0])) return null;
  return (
    <nav aria-label={`Pages of ${noun}`} className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs text-slate-600 ${className}`}>
      <p role="status" data-testid="page-range">Showing {from}–{to} of {total} {noun}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5">Per page
          <select value={size} onChange={(event) => setSize(Number(event.target.value))} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700">
            {PAGE_SIZES.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
        <button type="button" className={button} disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={14} aria-hidden="true" />Previous</button>
        <span className="font-semibold tabular-nums">Page {page} of {pages}</span>
        <button type="button" className={button} disabled={page >= pages} onClick={() => setPage(page + 1)}>Next<ChevronRight size={14} aria-hidden="true" /></button>
      </div>
    </nav>
  );
}
