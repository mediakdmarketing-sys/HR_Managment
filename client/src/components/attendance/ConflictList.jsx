// Every unresolved "Absent with clock times" day, whatever date or month is being viewed, so none
// stays hidden until payroll.
import { useState } from "react";
import RecordDialog from "./RecordDialog";
import { ClockTime } from "./shared";
import { CONFLICT_MESSAGE, isOpenConflict } from "../../utils/attendanceConflict";

export default function ConflictList({ records, zone, onChanged }) {
  const [openRecord, setOpenRecord] = useState("");
  const conflicts = records.filter(isOpenConflict).sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.employeeName).localeCompare(String(b.employeeName)));
  if (!conflicts.length && !openRecord) return null;
  return (
    <section className="rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200" data-testid="attendance-conflicts">
      <h2 className="text-sm font-bold text-amber-900">{CONFLICT_MESSAGE} ({conflicts.length})</h2>
      <ul className="mt-2 space-y-2">
        {conflicts.map((record) => (
          <li key={record.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-xs text-slate-700">
            <span>
              <strong className="text-slate-900">{record.employeeName || record.employeeId}</strong> · {record.date} · Status {record.attendanceStatus}
              {" "}· Clock In <ClockTime record={record} field="clockIn" zone={zone} /> · Clock Out <ClockTime record={record} field="clockOut" zone={zone} />
              {" "}· Conflict unresolved · HR review: not reviewed
            </span>
            <button type="button" onClick={() => setOpenRecord(record.id)} className="rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white hover:bg-teal-800" aria-label={`Review conflict for ${record.employeeName || record.employeeId} on ${record.date}`}>Review</button>
          </li>
        ))}
      </ul>
      {openRecord && <RecordDialog records={records} recordId={openRecord} zone={zone} onClose={() => setOpenRecord("")} onChanged={onChanged} />}
    </section>
  );
}
