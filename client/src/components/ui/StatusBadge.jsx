import { statusTone } from "../../utils/communication";

const TONES = {
  red: "bg-red-50 text-red-700 ring-red-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  green: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  teal: "bg-teal-50 text-teal-700 ring-teal-200",
  slate: "bg-slate-100 text-slate-700 ring-slate-300",
};

// Read-only status label (not interactive).
const StatusBadge = ({ status, tone, children }) => (
  <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${TONES[tone || statusTone(status)]}`}>
    {children || status}
  </span>
);

export default StatusBadge;
