// HR's decision on a day recorded as Absent that has clock times. Clock times alone prove nothing:
// HR chooses, says why, and the server records who decided and what the values were before.
import { useState } from "react";
import { resolveAttendanceConflict } from "../../api/attendanceApi";
import { canonicalStatus } from "../../utils/hrDailyAttendance";
import { CONFLICT_MESSAGE } from "../../utils/attendanceConflict";
import { OFFICIAL_TIME_ZONE, SRI_LANKA_TIME_ZONE, timeZoneLabel } from "../../utils/officialTime";
import { toast } from "../../utils/toast";
import { TimeField } from "./fields";

const input = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";
const DONE = {
  recalculation_required: "Decision recorded. Save this month's payroll again before confirming payment.",
  paid_unchanged: "Decision recorded. This month is already Paid, so its payroll record was not changed.",
  none: "Decision recorded.",
};

export default function ConflictReview({ recordId, record, onResolved }) {
  const [decision, setDecision] = useState("");
  const [reason, setReason] = useState("");
  const [worked, setWorked] = useState({
    attendanceStatus: "Present",
    clockIn: record.clockIn || "",
    clockOut: record.clockOut || "",
    breakSource: record.breakSource || "",
    hoursSource: "",
    confirmTimeZone: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (field) => (value) => setWorked((current) => ({ ...current, [field]: value }));
  const needsZone = record.timeZoneStatus !== "official";

  const submit = async (event) => {
    event.preventDefault();
    // This form offers no "No clock out" status, so ask for the missing time in its own words.
    if (decision === "worked" && (!worked.clockIn || !worked.clockOut)) {
      setError("Enter both the verified Clock In and Clock Out to confirm the employee worked.");
      return;
    }
    setBusy(true);
    setError("");
    const { confirmTimeZone, ...values } = worked;
    try {
      const response = await resolveAttendanceConflict(recordId, {
        decision,
        reason: reason.trim(),
        version: record.version ?? 0,
        ...(decision === "worked" ? { values: { ...values, ...(confirmTimeZone ? { confirmTimeZone } : {}) } } : {}),
      });
      toast.success(DONE[response.data?.data?.payrollEffect] || DONE.none);
      await onResolved();
    } catch (problem) {
      setError(problem.response?.data?.message || "The decision could not be recorded. The record is unchanged.");
      setBusy(false);
    }
  };

  const details = [
    ["Employee", `${record.employeeName} · ${record.employeeId}`],
    ["Date", record.date],
    ["Attendance status", canonicalStatus(record.attendanceStatus) || record.attendanceStatus],
    ["Clock In", record.clockIn || "Not recorded"],
    ["Clock Out", record.clockOut || "Not recorded"],
    ["Conflict status", "Unresolved"],
    ["HR review", "Not reviewed"],
  ];

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl bg-amber-50 p-4 ring-1 ring-amber-200" data-testid="conflict-review">
      <p role="alert" className="text-sm font-bold text-amber-900">{CONFLICT_MESSAGE}</p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {details.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-white px-3 py-2">
            <dt className="text-[11px] text-slate-500">{label}</dt>
            <dd className="text-sm font-semibold text-slate-800">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-slate-600">Until you decide, this day is counted neither as Absent nor as worked, and this employee&apos;s month cannot be confirmed or paid.</p>
      <fieldset className="space-y-1 text-sm text-slate-800">
        <legend className="mb-1 text-xs font-semibold text-slate-600">Decision</legend>
        <label className="flex items-start gap-2"><input type="radio" name="conflict-decision" className="mt-1" checked={decision === "absent"} onChange={() => setDecision("absent")} /><span><strong>Confirm Absent</strong>: the employee did not work. The status stays and the full-day deduction applies.</span></label>
        <label className="flex items-start gap-2"><input type="radio" name="conflict-decision" className="mt-1" checked={decision === "worked"} onChange={() => setDecision("worked")} /><span><strong>Confirm Worked</strong>: the employee worked. Enter the verified times.</span></label>
      </fieldset>
      {decision === "worked" && (
        <div className="grid gap-3 rounded-lg bg-white p-3 sm:grid-cols-2">
          <label className="text-xs font-semibold text-slate-600">Status
            <select value={worked.attendanceStatus} onChange={(event) => set("attendanceStatus")(event.target.value)} className={`${input} mt-1`}>
              <option>Present</option>
              <option>Half day</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">Break
            <input value={worked.breakSource} onChange={(event) => set("breakSource")(event.target.value)} className={`${input} mt-1`} />
          </label>
          <div><p className="mb-1 text-xs font-semibold text-slate-600">Clock In</p><TimeField value={worked.clockIn} label="Verified Clock In" disabled={busy} onChange={set("clockIn")} /></div>
          <div><p className="mb-1 text-xs font-semibold text-slate-600">Clock Out</p><TimeField value={worked.clockOut} label="Verified Clock Out" disabled={busy} onChange={set("clockOut")} /></div>
          <label className="text-xs font-semibold text-slate-600">Hours (optional)
            <input value={worked.hoursSource} onChange={(event) => set("hoursSource")(event.target.value)} className={`${input} mt-1`} />
          </label>
          {needsZone ? (
            <label className="text-xs font-semibold text-slate-600">Time zone of these times
              <select value={worked.confirmTimeZone} onChange={(event) => set("confirmTimeZone")(event.target.value)} className={`${input} mt-1`}>
                <option value="">Choose</option>
                <option value={OFFICIAL_TIME_ZONE}>{timeZoneLabel(OFFICIAL_TIME_ZONE)}</option>
                <option value={SRI_LANKA_TIME_ZONE}>{timeZoneLabel(SRI_LANKA_TIME_ZONE)}</option>
              </select>
            </label>
          ) : <p className="self-end text-xs text-slate-500">Times are in New York time.</p>}
        </div>
      )}
      <label className="block text-xs font-semibold text-slate-600">Reason (at least 10 characters)
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={2} className={`${input} mt-1`} />
      </label>
      {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
      <button type="submit" disabled={busy || !decision || reason.trim().length < 10} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">{busy ? "Saving…" : "Record decision"}</button>
    </form>
  );
}
