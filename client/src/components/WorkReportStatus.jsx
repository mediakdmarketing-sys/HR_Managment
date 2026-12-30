import { AlertCircle, CheckCircle, Clock, Edit2, Send, XCircle } from "lucide-react";
import { statusLabel } from "../utils/workReports";

const STATUS_CONFIG = {
  Draft: { color: "bg-slate-100 text-slate-600", icon: Edit2 },
  Submitted: { color: "bg-blue-100 text-blue-700", icon: Send },
  "Under Review": { color: "bg-amber-100 text-amber-700", icon: Clock },
  Approved: { color: "bg-emerald-100 text-emerald-700", icon: CheckCircle },
  "Needs Revision": { color: "bg-red-100 text-red-700", icon: AlertCircle },
  Rejected: { color: "bg-red-100 text-red-800", icon: XCircle },
};

export default function WorkReportStatus({ status }) {
  const config = STATUS_CONFIG[status] || STATUS_CONFIG.Draft;
  const Icon = config.icon;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${config.color}`}>
      <Icon size={12} aria-hidden="true" />
      {statusLabel(status)}
    </span>
  );
}
