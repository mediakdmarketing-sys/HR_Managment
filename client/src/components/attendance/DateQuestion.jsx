// A short date that could be read two ways. HR says which was meant, with a reason; saving the record
// does not answer it.
import { useState } from "react";
import { confirmAttendanceDate } from "../../api/attendanceApi";
import { toast } from "../../utils/toast";
import { payrollMessage } from "./shared";

const long = (date) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

function DateQuestion({ recordId, record, question, onConfirmed }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready = reason.trim().length >= 10;

  const confirm = async (sheetDate) => {
    setBusy(true);
    setError("");
    try {
      const response = await confirmAttendanceDate(recordId, { sheetDate, reason: reason.trim(), version: record.version ?? 0 });
      const payroll = response.data?.data?.payroll;
      if (payroll?.length) toast.warn(payroll.map(payrollMessage).join(" "));
      toast.success(`Date confirmed: ${long(sheetDate)}`);
      await onConfirmed();
    } catch (problem) {
      setError(problem.response?.data?.message || "The date could not be confirmed. The record is unchanged.");
      setBusy(false);
    }
  };

  return (
    <section role="group" aria-label="Confirm the date" data-testid="date-question" className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-sm text-amber-900">
      <h3 className="font-bold">Which date did the sheet mean?</h3>
      <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        <dt className="font-semibold">Written in the file</dt><dd>{question.written}</dd>
        <dt className="font-semibold">Read as (day-month-year)</dt><dd>{long(question.readAs)}</dd>
        <dt className="font-semibold">Could also be (month-day-year)</dt><dd>{long(question.other)}</dd>
      </dl>
      <p className="mt-2">Both are real dates on the same weekday, so the file cannot settle it.</p>
      <p className="mt-1">Until you confirm, the day stays under review. From January 2027 it is not paid. For December 2026 and earlier the payroll sheet still counts it, so confirm before preparing that payroll.</p>
      <label className="mt-3 block font-semibold">
        How do you know? (at least 10 characters)
        <input type="text" value={reason} maxLength={500} disabled={busy} onChange={(event) => setReason(event.target.value)} className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 font-normal text-slate-700" />
      </label>
      {error && <p role="alert" className="alert alert-error mt-2">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {[question.readAs, question.other].map((date) => (
          <button key={date} type="button" disabled={busy || !ready} onClick={() => confirm(date)} className="rounded-lg bg-amber-700 px-4 py-2 font-semibold text-white hover:bg-amber-800 disabled:opacity-50">
            {long(date)} is correct
          </button>
        ))}
      </div>
    </section>
  );
}

export default DateQuestion;
