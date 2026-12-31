import { useState } from "react";
import { addCompanyHoliday, removeCompanyHoliday } from "../../api/attendanceApi";
import { toast } from "../../utils/toast";

const field = "mt-1 block rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthDayText = (value) => `${Number(value.slice(3))} ${MONTHS[Number(value.slice(0, 2)) - 1]}`;

// Extra days the company closes. No attendance is expected; paid like the fixed holidays.
export default function CompanyHolidays({ holidays, fixed, onChanged }) {
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState("");
  const run = async (action, done) => {
    setBusy(true);
    try {
      await action();
      toast.success(done);
      await onChanged();
      return true;
    } catch (error) {
      toast.error(error.response?.data?.message || "The holiday could not be saved.");
      return false;
    } finally {
      setBusy(false);
      setRemoving("");
    }
  };
  const add = async (event) => {
    event.preventDefault();
    if (await run(() => addCompanyHoliday({ date, name }), "Company holiday added.")) { setDate(""); setName(""); }
  };

  return (
    <details className="rounded-2xl bg-white p-4 text-sm shadow-sm ring-1 ring-slate-200/70" data-testid="company-holidays">
      <summary className="cursor-pointer font-semibold text-slate-700">Company holidays ({holidays.length} added)</summary>
      {fixed.length > 0 && <p className="mt-2 text-slate-600">Every year, after 3 completed months: {fixed.map((item) => `${monthDayText(item.monthDay)} (${item.name})`).join(", ")}.</p>}
      <p className="mt-1 text-slate-600">A day added here is paid the same way: to employees who have completed 3 months. Payrolls already paid do not change.</p>
      <form onSubmit={add} className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-slate-600">Date<input type="date" min="2027-01-01" required value={date} onChange={(event) => setDate(event.target.value)} className={field} /></label>
        <label className="text-xs font-semibold text-slate-600">Name<input type="text" required minLength={2} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} className={field} /></label>
        <button type="submit" disabled={busy} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Add holiday</button>
      </form>
      {holidays.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-100">
          {holidays.map((item) => (
            <li key={item.date} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid={`holiday-${item.date}`}>
              <span><strong className="text-slate-800">{item.date}</strong> {item.name}</span>
              {removing === item.date ? (
                <span className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => run(() => removeCompanyHoliday(item.date), "Company holiday removed.")} className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white">Confirm remove</button>
                  <button type="button" disabled={busy} onClick={() => setRemoving("")} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600">Keep</button>
                </span>
              ) : (
                <button type="button" onClick={() => setRemoving(item.date)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-red-700">Remove</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
