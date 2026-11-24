// HR's side of salary confirmation for one employee and month: make the statement, preview it, send it,
// follow the answer and deal with a dispute. Nothing here changes payroll or attendance.
import { useEffect, useState } from "react";
import { actOnConfirmation, generateConfirmation, getConfirmation, sendConfirmation } from "../../api/salaryConfirmationApi";
import { formatPeriod } from "../../payslips/payslipData";
import { confirmAction } from "../../utils/confirm";
import { toast } from "../../utils/toast";
import { formatDate } from "../../utils/userTime.js";
import Button from "../ui/Button";
import LoadError from "../ui/LoadError";
import { Loading } from "../ui/Loader";
import Modal from "../ui/Modal";
import SalaryStatement from "./SalaryStatement";

const when = (value) => formatDate(value, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }, "en-GB");
const ACTIONS = {
  generated: "Statement made",
  sent: "Sent to employee",
  email_failed: "Email could not be sent",
  cancel: "Request cancelled",
  confirmed_by_employee: "Confirmed by employee",
  disputed_by_employee: "Disputed by employee",
  startReview: "HR review started",
  resolve: "Resolved by HR",
  markReady: "Marked ready for finalization",
  code_verified: "Employee opened the statement",
  code_failed: "A wrong code was entered",
};

export default function SalaryConfirmationDialog({ employee, period, onChanged, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    let active = true;
    getConfirmation(employee.id, period)
      .then((response) => { if (active) { setData(response.data.data); setError(""); } })
      .catch((failure) => { if (active) setError(failure.response?.data?.message || "The salary confirmation could not be loaded."); });
    return () => { active = false; };
  }, [employee.id, period, attempt]);

  const run = async (name, work, done) => {
    setBusy(name);
    try {
      const response = await work();
      setData(response.data.data);
      setNote("");
      toast.success(done);
      onChanged?.();
    } catch (failure) {
      toast.error(failure.response?.data?.message || "That did not work. Please try again.");
    } finally {
      setBusy("");
    }
  };

  const confirmation = data?.confirmation;
  const status = confirmation?.status;
  const stale = confirmation?.outdated;
  const make = () => run("generate", () => generateConfirmation(employee.id, period), "Statement made. Check it, then send it.");
  const send = async () => {
    if (!(await confirmAction(`A private link to this statement is emailed to ${employee.email}. Payment waits until the employee answers.`, { title: "Send for employee review?", confirmLabel: "Send" }))) return;
    await run("send", () => sendConfirmation(employee.id, period), "Sent to the employee.");
  };
  const act = (action, done) => run(action, () => actOnConfirmation(employee.id, period, action, note), done);

  const canMake = data && !data.problem && (!status || ["Draft", "Confirmed by Employee", "Resolved", "Ready for Finalization"].includes(status));
  const canSend = confirmation && !stale && (status === "Draft" || (status === "Pending Employee Confirmation" && confirmation.expired));

  return (
    <Modal
      size="xl"
      title="Salary confirmation"
      description={`${employee.name} · ${employee.id} · ${formatPeriod(period)}`}
      onClose={onClose}
      busy={Boolean(busy)}
      footer={(
        <>
          <Button variant="secondary" data-autofocus onClick={onClose}>Close</Button>
          {canMake && <Button variant={confirmation ? "secondary" : "primary"} loading={busy === "generate"} onClick={make}>{confirmation ? "Make a new statement" : "Generate Salary Confirmation"}</Button>}
          {status === "Pending Employee Confirmation" && <Button variant="danger" loading={busy === "cancel"} onClick={() => act("cancel", "Request cancelled. The link no longer works.")}>Cancel request</Button>}
          {status === "Disputed by Employee" && <Button loading={busy === "startReview"} onClick={() => act("startReview", "Marked Under HR Review.")}>Start HR review</Button>}
          {status === "Under HR Review" && <Button loading={busy === "resolve"} disabled={note.trim().length < 10} onClick={() => act("resolve", "Dispute resolved.")}>Mark resolved</Button>}
          {["Confirmed by Employee", "Resolved"].includes(status) && !stale && <Button loading={busy === "markReady"} onClick={() => act("markReady", "Marked ready for finalization.")}>Mark ready for finalization</Button>}
          {canSend && <Button loading={busy === "send"} onClick={send}>Send for Employee Review</Button>}
        </>
      )}
    >
      {error ? <LoadError message={error} onRetry={() => { setError(""); setAttempt((value) => value + 1); }} />
        : !data ? <Loading variant="rows" rows={4} label="Loading salary confirmation..." />
          : (
            <div className="space-y-4">
              <p className="text-sm text-slate-700" data-testid="confirmation-status">
                Status: <strong>{status || "Not generated"}</strong>{confirmation ? ` · statement ${confirmation.version}` : ""}
              </p>
              {data.problem && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{data.problem}</p>}
              {stale && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900">The payroll was saved again after this statement was made. Make a new statement and send it again.</p>}
              {confirmation?.expired && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">The link has expired. Send it again or cancel the request.</p>}
              {status === "Pending Employee Confirmation" && <p className="text-sm text-slate-600">Sent {when(confirmation.sentAt)}. Payment waits for the answer.</p>}
              {confirmation?.response && (
                <div className={`rounded-xl p-3 text-sm ${confirmation.response.decision === "dispute" ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-800"}`} data-testid="employee-answer">
                  <p className="font-semibold">{confirmation.response.decision === "dispute" ? "Disputed" : "Confirmed"} by {confirmation.response.by} · {when(confirmation.response.at)}</p>
                  {confirmation.response.comment && <p className="mt-1 whitespace-pre-wrap">{confirmation.response.comment}</p>}
                </div>
              )}
              {confirmation?.resolution && <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700"><strong>Resolution:</strong> {confirmation.resolution.note} ({confirmation.resolution.by}, {when(confirmation.resolution.at)})</p>}
              {status === "Under HR Review" && (
                <label className="block text-sm font-semibold text-slate-700">
                  What was checked or changed
                  <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} rows={3} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal outline-none focus:ring-2 focus:ring-teal-300" />
                  <span className="mt-1 block text-xs font-normal text-slate-500">Correct attendance, leave or salary in their own pages, save payroll again, then make a new statement if the figures changed.</span>
                </label>
              )}
              {confirmation && <SalaryStatement statement={confirmation.statement} />}
              {data.history.length > 0 && (
                <details className="rounded-xl border border-slate-200 p-3 text-sm">
                  <summary className="cursor-pointer font-semibold text-slate-700">History</summary>
                  <ul className="mt-2 space-y-1 text-slate-600">
                    {data.history.map((entry, index) => <li key={`${entry.at}-${index}`}>{when(entry.at)} · {ACTIONS[entry.action] || entry.action} · {entry.by}{entry.note ? ` · ${entry.note}` : ""}</li>)}
                  </ul>
                </details>
              )}
            </div>
          )}
    </Modal>
  );
}
