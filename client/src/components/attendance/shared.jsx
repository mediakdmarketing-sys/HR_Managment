/* eslint-disable react-refresh/only-export-components -- small helpers used only by the attendance screens */
import { formatDuration } from "../../utils/duration";
import { CONFLICT_MESSAGE } from "../../utils/attendanceConflict";
import { displayClockTimes, OFFICIAL_TIME_ZONE, officialToday } from "../../utils/officialTime";

export const fieldClassName =
  "mt-1 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-100";
export const cardClassName = "rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70";

// Today in New York, the official time zone, whatever zone this browser is set to.
export const todayIso = () => officialToday();

const ZONE_NOTES = {
  unconfirmed: "Time zone not confirmed: shown as saved",
  "not recorded": "The time zone was not recorded for this record: shown as saved",
};

/**
 * Clock In or Clock Out as shown in `zone`. Only the display changes: the saved moment, the status
 * and the working date do not. A time on a different calendar date in that zone says which ("2 Dec").
 */
export function ClockTime({ record, field, zone = OFFICIAL_TIME_ZONE }) {
  const shown = displayClockTimes(record, zone);
  const { text, note } = shown[field];
  return (
    <span title={ZONE_NOTES[shown.status]}>
      {text}
      {note && <span className="ml-1 font-sans text-[11px] text-slate-500">({note})</span>}
      {field === "clockIn" && shown.status === "unconfirmed" && <span className="block font-sans text-[11px] font-semibold text-amber-700">Zone not confirmed</span>}
    </span>
  );
}

/** Decimal hours, as HR writes them: 9.2 -> "9.20 h"; nothing to show -> "—". */
export const formatHours = (hours) => (typeof hours === "number" ? `${hours.toFixed(2)} h` : "—");

/**
 * HR's reading of a duration: hours and minutes from the server's whole seconds ("3 h 10 min").
 * A record saved before whole seconds existed falls back to its two-decimal hours.
 */
export const showDuration = (seconds, hours) => (typeof seconds === "number" ? formatDuration(seconds) : formatHours(hours));

// What was imported, exactly. Records from the earlier monthly CSV use their own field names.
export const sourceValues = (record) => {
  const detailed = record?.recordType === "dailyDetailed";
  const hours = (value) => (value === undefined || value === null ? "" : `${value}h`);
  return {
    hours: detailed ? record.hoursSource : hours(record?.workingHours),
    breakTime: detailed ? record.breakSource : hours(record?.totalBreakTime),
    productivity: record?.productiveSource,
  };
};

const STATUS_TONES = [
  [/present|full/i, "bg-emerald-100 text-emerald-700"],
  [/absent/i, "bg-red-100 text-red-700"],
  [/half/i, "bg-amber-100 text-amber-800"],
  [/leave|clock/i, "bg-blue-100 text-blue-700"],
];

export function Status({ value }) {
  if (!value) return "—";
  const tone = STATUS_TONES.find(([pattern]) => pattern.test(value))?.[1] || "bg-slate-100 text-slate-700";
  return <span className={`inline-flex whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ${tone}`}>{value}</span>;
}

// The calculated result, kept apart from the Status HR wrote.
const RESULTS = {
  full_day: ["Full Day", "bg-emerald-100 text-emerald-700"],
  short: ["Short", "bg-amber-100 text-amber-800"],
  not_calculated: ["Not calculated", "bg-slate-100 text-slate-700"],
};

export function CalculatedResult({ calculation }) {
  const [label, tone] = RESULTS[calculation?.result] || RESULTS.not_calculated;
  return (
    <div className="text-xs">
      <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-1 font-semibold ${tone}`}>{label}</span>
      {calculation?.result === "not_calculated" && calculation.note && <p className="mt-1 text-slate-500">{calculation.note}</p>}
    </div>
  );
}

// The two commonest causes are answered in different places, so they are named apart.
const reviewTitle = (review) => {
  const causes = [review.some((item) => /could also be/.test(item)) && "confirm the date", review.some((item) => /time zone/i.test(item)) && "confirm the time zone"].filter(Boolean);
  return causes.length ? `Needs HR review: ${causes.join(" and ")}` : "Needs HR review";
};

export function ReviewStatus({ calculation }) {
  const review = calculation?.review || [];
  if (!review.length) return <span className="text-xs text-slate-500">No issues</span>;
  return (
    <div className="min-w-28 max-w-56 text-xs text-red-700">
      <p className="font-semibold">{review.includes(CONFLICT_MESSAGE) ? "Unresolved conflict" : reviewTitle(review)}</p>
      <p className="mt-0.5">{review.join("; ")}</p>
    </div>
  );
}

// On narrower screens the result columns are off to the side, so the outcome is repeated under
// the name or date.
export function CompactResult({ calculation }) {
  const [label, tone] = RESULTS[calculation?.result] || RESULTS.not_calculated;
  return (
    <span className="mt-1 block text-[11px] font-normal xl:hidden" data-testid="compact-result">
      <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 font-semibold ${tone}`}>{label}</span>
      {(calculation?.shortfallSeconds ?? calculation?.shortfallHours) > 0 && <span className="block text-amber-700">{showDuration(calculation.shortfallSeconds, calculation.shortfallHours)} short</span>}
      {calculation?.review?.length > 0 && <span className="block font-semibold text-red-700">Needs HR review</span>}
    </span>
  );
}

// The calculated hours; when there are none, HR's own figure is still shown, labelled.
export function ProductiveHours({ record }) {
  if (typeof record.calculation?.actualHours === "number") return showDuration(record.calculation.productiveSeconds, record.calculation.actualHours);
  return record.productiveSource ? <span className="text-xs text-slate-500">Reported {record.productiveSource}</span> : "—";
}

export const monthName = (month) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** Everyone known to Attendance: the directory, and people with records who have left it. */
export const peopleOf = (employees, records) => {
  const byId = new Map(employees.map((employee) => [employee.id, employee]));
  for (const record of records) {
    if (record.employeeId && !byId.has(record.employeeId)) byId.set(record.employeeId, { id: record.employeeId, name: record.employeeName || record.employeeId, email: record.employeeEmail || "" });
  }
  return [...byId.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
};

export const isArchived = (person) => person?.status === "Archived";

/**
 * The people an employee list offers: current ones, and, only when HR asks, archived ones who have
 * attendance records. `keep` is the person already chosen, who never drops out of the list.
 */
export const selectablePeople = (people, records, { showArchived = false, keep = "" } = {}) => {
  const recorded = new Set(records.map((record) => record.employeeId));
  return people.filter((person) => !isArchived(person) || person.id === keep || (showArchived && recorded.has(person.id)));
};

export const personLabel = (person) => `${person.name} · ${person.id}${isArchived(person) ? " (Archived)" : ""}`;

export function ShowArchived({ checked, onChange, disabled }) {
  return (
    <label className="flex items-center gap-2 text-xs font-normal text-slate-600">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      Show archived employees
    </label>
  );
}

export function ArchivedTag() {
  return <span className="ml-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">Archived</span>;
}

export const payrollMessage = ({ employeeId, month, status }) => (status === "paid"
  ? `Payroll for ${employeeId}, ${monthName(month)} is already Paid. It is not changed; take any correction through the HR payroll review.`
  : `Payroll for ${employeeId}, ${monthName(month)} is already prepared. It is not changed; review it in Payroll before payment.`);

export function PayrollWarning({ payroll }) {
  if (!payroll?.length) return null;
  return (
    <div role="alert" className="space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 ring-1 ring-amber-200" data-testid="payroll-warning">
      {payroll.map((item) => <p key={`${item.employeeId}-${item.month}`}>{payrollMessage(item)}</p>)}
    </div>
  );
}

// The "Actions" column stays in view when a narrow screen scrolls the table.
export function TableHeader({ columns, select }) {
  return (
    <thead className="bg-slate-50 text-left text-[11px] uppercase text-slate-500">
      <tr>
        {columns.map((column, index) => (
          <th key={column} className={`px-2 py-3 font-semibold ${column === "Actions" ? "sticky right-0 bg-slate-50" : ""}`}>
            {select && index === 0 && <input type="checkbox" className="mr-2 align-middle" checked={select.all} disabled={select.disabled} onChange={select.toggle} aria-label={select.label} />}
            {column}
          </th>
        ))}
      </tr>
    </thead>
  );
}

// The row's checkbox, at the start of its first cell.
export function SelectBox({ checked, onChange, label }) {
  return <input type="checkbox" className="mr-2 shrink-0 align-middle" checked={checked} onChange={onChange} aria-label={label} />;
}

export function ActionCell({ label, onClick }) {
  return (
    <td className="sticky right-0 bg-white px-2 py-2">
      <button type="button" onClick={onClick} aria-label={label} className="whitespace-nowrap rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-teal-700 hover:bg-slate-50">View / Edit</button>
    </td>
  );
}
