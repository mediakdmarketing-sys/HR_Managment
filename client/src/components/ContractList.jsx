// Saved contract forms on the Letter Templates page: open one again, or start another for the
// same person.
import { FilePlus2, FileText, Pencil } from "lucide-react";
import Pagination from "./ui/Pagination";
import { usePagination } from "../utils/usePagination";
import { formatLetterDate } from "../letters/letterDefaults";
import { Loading } from "./ui/Loader";
import { formatDateTime } from "../utils/userTime.js";
import LoadError from "./ui/LoadError";

const Group = ({ title, hint, empty, noun, storageKey, contracts, loading, error, onEdit, onNew }) => {
  const pagination = usePagination(contracts, { storageKey });
  return (
    <section className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70" aria-label={title}>
      <div className="border-b border-slate-100 p-5">
        <h2 className="flex items-center gap-2 text-lg font-bold text-slate-800"><FileText size={18} className="text-teal-700" aria-hidden="true" />{title}</h2>
        <p className="text-sm text-slate-500">{hint}</p>
      </div>
      {loading && <Loading variant="rows" rows={2} label={`Loading ${noun}…`} />}
      {!loading && !error && !contracts.length && <p className="p-5 text-sm text-slate-500">{empty}</p>}
      <ul className="divide-y divide-slate-100">
        {pagination.pageItems.map((item) => (
          <li key={item.id} data-testid="contract-row" className="hover-row flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-slate-800">{item.contract.fullName}</span>
              <span className="block truncate text-xs text-slate-500">
                {[item.contract.designation || "No position", item.contract.contractType, item.contract.startDate && `from ${formatLetterDate(item.contract.startDate)}`, item.partyType === "candidate" ? "Candidate" : "Employee"].filter(Boolean).join(" · ")}
              </span>
              <span className="block text-[11px] text-slate-400">Saved {formatDateTime(item.updatedAt)} by {item.updatedBy}</span>
            </span>
            <span className="flex flex-wrap gap-2">
              <button type="button" className="action-btn" onClick={() => onEdit(item)} aria-label={`Edit contract of ${item.contract.fullName}`}><Pencil size={13} aria-hidden="true" />Edit</button>
              <button type="button" className="action-btn" onClick={() => onNew(item)} aria-label={`New contract for ${item.contract.fullName}`}><FilePlus2 size={13} aria-hidden="true" />New</button>
            </span>
          </li>
        ))}
      </ul>
      <Pagination pagination={pagination} noun={noun} className="border-t border-slate-100 !px-5" />
    </section>
  );
};

// Original contracts and renewals are listed apart: a renewal is never a new joining date.
export default function ContractList({ contracts, onRetry, ...shared }) {
  return (
    <div className="space-y-6">
      {shared.error && <LoadError message={shared.error} onRetry={onRetry} />}
      <Group {...shared} title="Contract forms" noun="contract forms" storageKey="contracts" contracts={contracts.filter((item) => !item.isRenewal)}
        hint="Use “Contract” beside an employee above, or “Contract form” on a candidate’s page. Contract wording is entered by HR." empty="No contract forms saved yet." />
      <Group {...shared} title="Contract renewals" noun="contract renewals" storageKey="contract-renewals" contracts={contracts.filter((item) => item.isRenewal)}
        hint="A renewal continues an employment. Its start date never changes the joining date." empty="No contract renewals saved yet." />
    </div>
  );
}
