import { useEffect, useState } from "react";
import { BellRing, RotateCcw } from "lucide-react";
import { toast } from "../utils/toast";
import { listInterviewReminders, retryInterviewReminder } from "../api/recruitmentApi";
import { reminderLabel } from "../utils/reminders";
import Button from "./ui/Button";
import StatusBadge from "./ui/StatusBadge";
import { formatDateTime } from "../utils/userTime.js";
import { Loading } from "./ui/Loader";

const when = (value) => {
  const date = new Date(value || "");
  return Number.isFinite(date.getTime()) ? formatDateTime(date) : "—";
};

// The stored reminders of one interview, each with its channel status and retry for failures.
// `alwaysOpen`: the caller shows and hides the whole panel (the interview card's More menu), so
// there is no second Reminders button to press.
const InterviewReminders = ({ interviewId, refreshKey, alwaysOpen = false }) => {
  const [toggled, setOpen] = useState(false);
  const open = alwaysOpen || toggled;
  const [state, setState] = useState({ key: null, rows: [], error: "" });
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(null);
  const key = `${interviewId}:${refreshKey}:${refresh}`;

  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    listInterviewReminders(interviewId)
      .then((response) => { if (current) setState({ key, rows: response.data.data || [], error: "" }); })
      .catch((error) => { if (current) setState({ key, rows: [], error: error.response?.data?.message || "Reminders could not be loaded." }); });
    return () => { current = false; };
  }, [open, interviewId, key]);

  const retry = async (row) => {
    setBusy(row.id);
    try {
      const response = await retryInterviewReminder(row.id);
      const result = response.data.data;
      toast[result.status === "Sent" ? "success" : "info"](result.status === "Sent" ? "Reminder sent" : result.reason || result.status, { theme: "dark" });
    } catch (error) {
      toast.error(error.response?.data?.data?.reason || error.response?.data?.message || "The reminder could not be sent.", { theme: "dark" });
    } finally {
      setBusy(null);
      setRefresh((count) => count + 1);
    }
  };

  return (
    <div className="mt-2">
      {!alwaysOpen && (
        <Button size="sm" variant="ghost" icon={BellRing} onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          {open ? "Hide reminders" : "Reminders"}
        </Button>
      )}
      {open && (
        <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-3" data-testid="interview-reminders">
          {state.error && <p role="alert" className="text-xs text-red-700">{state.error}</p>}
          {state.key !== key && <Loading label="Loading reminders…" />}
          {state.key === key && !state.rows.length && <p className="text-xs text-slate-500">No reminders: the interview is not upcoming, or every reminder time has passed.</p>}
          <ul className="space-y-1.5">
            {state.rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-2 text-xs text-slate-700" data-testid="reminder-row">
                <span className="min-w-0 flex-1">
                  <strong>{reminderLabel(row)}</strong> · due {when(row.dueAt)}
                  {row.reason && <span className="block text-[11px] text-slate-500">{row.reason}</span>}
                </span>
                <StatusBadge status={row.status === "Cancelled" || row.status === "Skipped" ? "Not configured" : row.status}>{row.status}</StatusBadge>
                {["Failed", "Not sent"].includes(row.status) && (
                  <Button size="sm" variant="secondary" icon={RotateCcw} onClick={() => retry(row)} loading={busy === row.id}>Retry</Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default InterviewReminders;
