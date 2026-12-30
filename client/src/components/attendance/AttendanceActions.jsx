// The actions above each attendance view: import (scrolls to the import section) and the three deletes.
import { CalendarX2, CalendarDays, Trash2, Download } from "lucide-react";

const plain = "inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const danger = `${plain} border-red-200 bg-white text-red-700 hover:bg-red-50`;

export default function AttendanceActions({ onImport, importDisabled, importHint, onDeleteDate, onDeleteMonth, selected = 0, onDeleteSelected, onClearSelection }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center" data-testid="attendance-actions">
      {onImport && (
        <button type="button" onClick={onImport} disabled={importDisabled} title={importDisabled ? importHint : undefined} className={`${plain} border-teal-700 bg-teal-700 text-white hover:bg-teal-800`}>
          <Download size={16} aria-hidden="true" /> Import Attendance
        </button>
      )}
      <button type="button" onClick={onDeleteDate} className={danger}>
        <CalendarX2 size={16} aria-hidden="true" /> Delete Selected Date
      </button>
      <button type="button" onClick={onDeleteMonth} className={danger}>
        <CalendarDays size={16} aria-hidden="true" /> Delete Entire Month
      </button>
      {selected > 0 && (
        <>
          <button type="button" onClick={onDeleteSelected} className={`${plain} border-red-700 bg-red-700 text-white hover:bg-red-800 sm:ml-auto`}>
            <Trash2 size={16} aria-hidden="true" /> Delete selected ({selected})
          </button>
          <button type="button" onClick={onClearSelection} className={`${plain} border-slate-200 bg-white text-slate-600 hover:bg-slate-50`}>Clear selection</button>
        </>
      )}
    </div>
  );
}
