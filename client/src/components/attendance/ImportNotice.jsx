// What HR is told after an import: success, or how many rows were not saved and why. Shown above the table.
import { X } from "lucide-react";

const SHOWN = 5;

export default function ImportNotice({ result, onClose }) {
  const imported = Number(result.imported) || 0;
  const missed = (result.rows || []).filter((row) => row.status !== "imported");
  const count = Math.max(missed.length, (Number(result.duplicates) || 0) + (Number(result.failed) || 0) + (Number(result.skipped) || 0));
  const warned = (result.rows || []).filter((row) => row.status === "imported" && row.warning);
  return (
    <div role="status" data-testid="import-notice" className={`flex items-start justify-between gap-3 rounded-2xl px-4 py-3 text-sm ring-1 ${count || warned.length ? "bg-amber-50 text-amber-900 ring-amber-200" : "bg-emerald-50 text-emerald-800 ring-emerald-200"}`}>
      <div>
        <p className="font-semibold">{count ? `${imported} record${imported === 1 ? "" : "s"} imported. ${count} not imported.` : "Attendance imported successfully."}</p>
        {count > 0 && (
          <ul className="mt-1 text-xs">
            {missed.slice(0, SHOWN).map((row) => <li key={row.rowNumber}>Row {row.rowNumber}: {row.reason || row.message}</li>)}
            {missed.length > SHOWN && <li>And {missed.length - SHOWN} more.</li>}
          </ul>
        )}
        {warned.length > 0 && (
          <ul className="mt-1 text-xs">
            {warned.slice(0, SHOWN).map((row) => <li key={row.rowNumber}>Row {row.rowNumber}: {row.warning}</li>)}
            {warned.length > SHOWN && <li>And {warned.length - SHOWN} more.</li>}
          </ul>
        )}
      </div>
      <button type="button" onClick={onClose} aria-label="Dismiss import message" className="rounded p-1 hover:bg-black/5"><X size={16} aria-hidden="true" /></button>
    </div>
  );
}
