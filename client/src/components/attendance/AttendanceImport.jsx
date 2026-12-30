import { useCallback, useRef, useState } from "react";
import CsvImportPanel from "../CsvImportPanel";
import { importAttendanceRecords } from "../../api/attendanceApi";
import { SOURCE_TIME_ZONES, UNKNOWN_SOURCE_TIME_ZONE } from "../../utils/officialTime";
import { ATTENDANCE_IMPORT_FORMATS } from "../../utils/attendanceImportFormats";
import { attendanceHeaderNotes, attendanceHeaderProblem, parseHrAttendance, shortDay, validateAttendanceRow } from "../../utils/hrDailyAttendance";
import { monthDates } from "../../utils/attendanceMonth";
import { DateField, StatusField, TimeField } from "./fields";
import PlacementPreview from "./PlacementPreview";
import { PayrollWarning } from "./shared";

const BATCH = 500;
const UNSURE = "Some records may already have been saved. Please refresh and check the attendance list before retrying.";

// The same employee and day in two parts of a large sheet: the server sees one part at a time.
const acrossBatches = (rows) => {
  const first = new Map();
  return rows.map((row) => {
    if (row.status !== "ready" || !row.key) return row;
    if (!first.has(row.key)) {
      first.set(row.key, row.rowNumber);
      return row;
    }
    return { ...row, status: "duplicate", repeats: first.get(row.key), message: `The same employee and day is already in row ${first.get(row.key)} of this file. Row ${first.get(row.key)} is the one imported.` };
  });
};

// The import for one section: preview in the browser, a server check that saves nothing, then
// HR confirms. The parent keys this by what is selected, so a new choice starts a new attempt.
function AttendanceImport({ mode, date, month, employee, employees = [], initialMethod, onImported, onFinished, disabled, revision }) {
  // The time zone the file was exported in. Nothing is assumed: HR chooses one, or says it is not
  // known, before a file is checked. Typed rows are always New York time, the official zone.
  const [sourceZone, setSourceZone] = useState("");
  const repeated = useRef(new Set()); // rows of the checked sheet that repeat an earlier row
  const format = ATTENDANCE_IMPORT_FORMATS[mode];
  const requireIdentifier = mode === "daily";
  const headerProblem = useCallback((headers) => attendanceHeaderProblem(headers, { requireIdentifier }), [requireIdentifier]);
  const validateRow = useCallback(
    (row, { manual } = {}) => validateAttendanceRow(row, { requireIdentifier, requireClocks: manual, date, month, employee }),
    [requireIdentifier, date, month, employee],
  );

  const dates = month ? monthDates(month) : [date];
  const manualCell = ({ header, value, label, disabled: locked, set }) => {
    const change = (next) => set({ [header]: next });
    if (header === "Date") return <DateField value={value} label={label} disabled={locked} min={dates[0]} max={dates.at(-1)} onChange={(next) => set({ Date: next, Day: shortDay(next) })} />;
    // Filled in from the date, so the two cannot disagree.
    if (header === "Day") return <input value={value} readOnly aria-label={label} placeholder="From date" className="w-24 rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-sm text-slate-700" />;
    if (header === "Clock In" || header === "Clock Out") return <TimeField value={value} label={label} disabled={locked} onChange={change} />;
    if (header === "Status") return <StatusField value={value} label={label} disabled={locked} onChange={change} />;
    if (header === "Employee ID" && employees.length) {
      // Archived employees are not offered for new attendance.
      return (
        <select value={value} disabled={locked} aria-label={label} onChange={(event) => change(event.target.value)} className="min-w-44 rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm text-slate-700">
          <option value="">Choose employee</option>
          {employees.filter((person) => person.status !== "Archived").map((person) => <option key={person.id} value={person.id}>{person.name} · {person.id}</option>)}
        </select>
      );
    }
    return null;
  };

  const send = async (csv, { dryRun, manual }, totals) => {
    const all = parseHrAttendance(csv, { employeeId: employee?.id });
    const records = dryRun ? all : all.filter((record) => !repeated.current.has(record.rowNumber));
    if (!dryRun) totals.duplicates += all.length - records.length;
    const rows = [];
    const payroll = new Map();
    let saved = 0;
    for (let start = 0; start < records.length; start += BATCH) {
      let response;
      try {
        response = await importAttendanceRecords(records.slice(start, start + BATCH), {
          dryRun,
          source: manual ? "manual" : undefined,
          sourceTimeZone: manual ? undefined : sourceZone,
        });
      } catch (error) {
        if (dryRun) throw error;
        const known = saved ? `${saved} record(s) were saved before the import stopped. ` : "";
        // No answer, or a server failure: the last part may or may not have been saved.
        const status = error.response?.status;
        if (!status || status >= 500) throw new Error(`${known}${UNSURE}`, { cause: error });
        if (!saved) throw error;
        throw new Error(`${known}${error.response.data?.message || "The rest were not saved."} Check the list, then import again; saved rows are reported as duplicates.`, { cause: error });
      }
      const result = response.data?.data;
      for (const key of Object.keys(totals)) totals[key] += Number(result?.[key]) || 0;
      saved += Number(result?.imported) || 0;
      rows.push(...(result?.rows || result?.results || []));
      for (const item of result?.payroll || []) payroll.set(`${item.employeeId}_${item.month}`, item);
    }
    if (!dryRun) return { ...totals, rows };
    const checked = acrossBatches(rows);
    const extra = checked.filter((row) => row.repeats);
    repeated.current = new Set(extra.map((row) => row.rowNumber));
    return { ...totals, ready: totals.ready - extra.length, duplicates: totals.duplicates + extra.length, rows: checked, payroll: [...payroll.values()] };
  };

  const preview = (csv, _name, { manual }) => send(csv, { dryRun: true, manual }, { ready: 0, duplicates: 0, failed: 0, skipped: 0 });
  const save = async (csv, _name, { manual }) => {
    let result;
    try {
      result = await send(csv, { dryRun: false, manual }, { imported: 0, duplicates: 0, skipped: 0, failed: 0 });
    } finally {
      // Also after a failure: whatever was saved is shown at once.
      await onImported();
    }
    return { ...result, rows: result.rows.map((row) => ({ ...row, message: row.reason || [`Record ${row.status}.`, row.warning].filter(Boolean).join(" ") })) };
  };

  const zoneChoice = ({ disabled: locked }) => (
      <div className="rounded-xl border border-slate-200 p-4 text-sm" data-testid="source-time-zone">
        <label className="block font-semibold text-slate-700">
          Time zone of the file&apos;s times
          <select
            value={sourceZone}
            onChange={(event) => setSourceZone(event.target.value)}
            disabled={locked}
            className="mt-1 block w-full max-w-sm rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal text-slate-700"
          >
            <option value="" disabled>Choose the time zone…</option>
            {SOURCE_TIME_ZONES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <p className={`mt-2 text-xs ${sourceZone === UNKNOWN_SOURCE_TIME_ZONE ? "font-semibold text-amber-700" : "text-slate-500"}`}>
          {!sourceZone && "Say which time zone the file was exported in before it is checked. "}
          {sourceZone === UNKNOWN_SOURCE_TIME_ZONE
            ? "Not known: the rows are saved as written, flagged for HR review and not calculated. Use this only when you cannot find out; each day then has to be confirmed before it counts."
            : "Each row is placed in New York time, the official zone for working dates and Sundays. The file's own text is kept."}
          {" "}Rows you type in are always New York time.
        </p>
      </div>
  );

  return (
      <CsvImportPanel
        revision={revision}
        checkKey={sourceZone}
        checkOptions={zoneChoice}
        checkBlocked={({ manual }) => (!manual && !sourceZone ? "Choose the file's time zone first." : "")}
        checkDetails={(result) => (
          <>
            <PlacementPreview rows={result.rows} />
            {result.payroll?.length > 0 && <div className="mt-3"><PayrollWarning payroll={result.payroll} /></div>}
          </>
        )}
        confirmCheck={(result) => (result.payroll?.length ? "I understand these months already have a saved payroll. Import the attendance anyway." : "")}
        title={format.title}
        description={
          mode === "daily"
            ? `One sheet for ${date}, with Employee ID (or Email) and HR's columns. Nothing is saved until you check and confirm.`
            : `${employee.name}'s days in ${month}, with HR's columns. Nothing is saved until you check and confirm.`
        }
        columns={format.columns}
        requiredHeaderGroups={format.requiredHeaderGroups}
        validateRow={validateRow}
        headerProblem={headerProblem}
        headerNotes={attendanceHeaderNotes}
        templateName={format.templateName}
        templateLabel={format.templateLabel}
        sampleRow={format.sampleRows[0]}
        sampleRows={format.sampleRows}
        excel
        singleTemplateButton
        dateColumns={["Date"]}
        timeColumns={["Clock In", "Clock Out"]}
        numberColumns={["Hours", "Break", "Productivity", "Productive"]}
        listAllRows
        initialMethod={initialMethod}
        renderManualCell={manualCell}
        // One daily sheet covers one date, so a typed row starts with it.
        manualDefaults={mode === "daily" && date ? { Date: date, Day: shortDay(date) } : undefined}
        disabled={disabled}
        onPreview={preview}
        onImport={save}
        onFinished={onFinished}
      />
  );
}

export default AttendanceImport;
