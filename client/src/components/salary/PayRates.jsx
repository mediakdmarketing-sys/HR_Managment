// The employee's Full Day Rate (and the increment it includes), by the month it starts. Every change is kept:
// a new entry is added, never edited. Saving asks for the password again, and the server records who changed
// what, from which value and why.
import { useEffect, useState } from "react";
import { getPayRates, savePayRate } from "../../api/salaryApi";
import { formatMoney, formatPeriod, currentPeriod } from "../../payslips/payslipData";
import { cardClassName, fieldClassName } from "../attendance/shared";
import { Loading } from "../ui/Loader";

const EMPTY = { effectiveFromMonth: "", fullDayRate: "", increment: "", reason: "" };
const failureText = (error, fallback) => error.response?.data?.message || error.message || fallback;

export default function PayRates({ employeeId, fill = null }) {
  const [rates, setRates] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  // Values read from a document HR chose (adjusted while rendering, so they are applied once).
  const [used, setUsed] = useState(null);
  if (fill && fill !== used) {
    setUsed(fill);
    setForm({ ...EMPTY, ...fill.form });
  }

  useEffect(() => {
    let active = true;
    getPayRates(employeeId)
      .then((response) => { if (active) setRates(response.data?.data?.rates || []); })
      .catch((failure) => { if (active) { setRates([]); setError(failureText(failure, "The saved rates could not be loaded.")); } });
    return () => { active = false; };
  }, [employeeId, version]);

  const now = currentPeriod(); // the official payroll month: which rate is in force is a pay rule
  const current = (rates || []).find((rate) => rate.effectiveFromMonth <= now) || null;
  const set = (field) => (event) => setForm((value) => ({ ...value, [field]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await savePayRate(employeeId, form);
      setForm(EMPTY);
      setNotice("Full Day Rate saved.");
      setVersion((value) => value + 1);
    } catch (failure) {
      setError(failureText(failure, "The rate could not be saved."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`${cardClassName} space-y-3 p-5`} data-testid="pay-rates">
      <h2 className="text-lg font-semibold text-slate-900">Full Day Rate and increment</h2>
      <p className="text-xs text-slate-500">
        Used for payroll months before January 2027: hourly rate = Full Day Rate ÷ 9. Enter a rate that already includes the increment; the increment is recorded and shown, never added again.
      </p>
      {!rates && <Loading label="Loading pay rates…" />}
      {rates && (
        <p className={`text-sm font-semibold ${current ? "text-slate-800" : "text-amber-700"}`} data-testid="current-rate">
          {current ? `Now: ${formatMoney(current.fullDayRate, "LKR")} a full day (${formatMoney(current.fullDayRate / 9, "LKR")} an hour), from ${formatPeriod(current.effectiveFromMonth)}` : "Rate not set"}
        </p>
      )}
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs font-semibold text-slate-600">Rate starts in month
          <input type="month" required value={form.effectiveFromMonth} onChange={set("effectiveFromMonth")} className={fieldClassName} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Full Day Rate (LKR, 9 hours)
          <input type="number" min="0.01" step="0.01" required value={form.fullDayRate} onChange={set("fullDayRate")} className={fieldClassName} />
        </label>
        <label className="text-xs font-semibold text-slate-600">Increment included (LKR, optional)
          <input type="number" min="0" step="0.01" value={form.increment} onChange={set("increment")} className={fieldClassName} />
        </label>
        <label className="text-xs font-semibold text-slate-600 sm:col-span-2">Reason (at least 10 characters)
          <input type="text" required minLength={10} maxLength={500} value={form.reason} onChange={set("reason")} className={fieldClassName} />
        </label>
        <div className="flex items-end">
          <button type="submit" disabled={busy} className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Save rate</button>
        </div>
      </form>
      {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm font-medium text-emerald-700">{notice}</p>}
      {rates?.length > 0 && (
        <ul className="divide-y divide-slate-100 text-sm text-slate-600" data-testid="rate-history">
          {rates.map((rate) => (
            <li key={rate.id} className="py-1.5">
              From {formatPeriod(rate.effectiveFromMonth)}: <strong>{formatMoney(rate.fullDayRate, "LKR")}</strong>
              {rate.increment > 0 && ` (includes increment ${formatMoney(rate.increment, "LKR")})`} · {rate.createdBy}: {rate.reason}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
