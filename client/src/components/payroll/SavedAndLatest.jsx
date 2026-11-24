// The saved figures of a month beside what the latest attendance gives, before HR saves again.
import { formatMoney } from "../../payslips/payslipData";
import { formatDuration } from "../../utils/duration";

export default function SavedAndLatest({ record, payableSeconds, total }) {
  const currency = record?.legacyCurrency || "LKR";
  const money = (value) => (value === null || value === undefined ? "Not set" : formatMoney(Number(value), currency));
  const rows = [
    ["saved", "Saved (out of date)", record?.payableSeconds, record?.total],
    ["latest", "Latest attendance", payableSeconds, total],
  ];
  return (
    <dl className="mt-2 grid gap-2 sm:grid-cols-2">
      {rows.map(([key, label, seconds, amount]) => (
        <div key={key} className="rounded-lg bg-white px-3 py-2 text-slate-700 ring-1 ring-red-100" data-testid={`figures-${key}`}>
          <dt className="text-xs font-semibold text-slate-500">{label}</dt>
          <dd className="font-bold tabular-nums">{seconds === undefined ? "—" : formatDuration(seconds)} · {money(amount)}</dd>
        </div>
      ))}
    </dl>
  );
}
