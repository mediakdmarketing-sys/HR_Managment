// Format selector plus Export button for report tables.
import { useState } from "react";
import { Download } from "lucide-react";
import { toast } from "../utils/toast";
import { EXPORT_FORMATS, downloadTable } from "../utils/tableExport";

export default function ExportControl({ label = "Export", count, fileName, sheetName, report, disabled = false }) {
  const [format, setFormat] = useState("xlsx");
  const run = () => {
    const { headers, rows } = report();
    if (!rows.length) {
      toast.info("There are no records to export.", { theme: "dark" });
      return;
    }
    downloadTable({ fileName, sheetName, headers, rows, format });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label={`${label} format`}
        value={format}
        onChange={(event) => setFormat(event.target.value)}
        className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-teal-500"
      >
        {EXPORT_FORMATS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
      <button
        type="button"
        onClick={run}
        disabled={disabled}
        className="inline-flex items-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-2.5 text-sm font-semibold text-teal-800 hover:bg-teal-100 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Download size={16} aria-hidden="true" /> {label}{count !== undefined ? ` (${count})` : ""}
      </button>
    </div>
  );
}
