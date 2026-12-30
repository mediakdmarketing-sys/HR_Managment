/**
 * Delete several employee profiles at once.
 *
 * Nothing new is trusted here: each employee is previewed with the same deletion-impact check as
 * the single Delete dialog and deleted through the same single-employee profile deletion, one
 * after another, so the server still enforces HR permission, a fresh password, the linked-record
 * check (again inside the deletion) and the audit log. Employees with linked records are listed
 * as blocked and are never sent for deletion. The password is asked for before anything is sent.
 * Every employee ends as Deleted, Blocked, Failed or Not processed, with the reason.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DeleteLabel } from "./ui/Art";
import { deletePause } from "./ui/deleteAnimation";
import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert, XCircle } from "lucide-react";
import Modal from "./ui/Modal";
import PasswordConfirmDialog from "./PasswordConfirmDialog";
import { toast } from "../utils/toast";
import { errorMessage } from "../utils/friendlyMessage";
import { isReauthRequired } from "../utils/reauth";
import { deleteEmployeeProfile, getDeletionImpact } from "../api/employeeDeletionApi";
import { RESULT, RESULT_LABEL, classifyPreview, runBulkDeletion, summarize } from "../utils/bulkEmployeeDelete";
import { Loading } from "./ui/Loader";

const CONFIRM_WORD = "DELETE";
const PREVIEW_CONCURRENCY = 4;

const buttonClass = (tone = "primary") =>
  `inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
    tone === "danger" ? "bg-red-600 text-white hover:bg-red-700"
      : tone === "delete" ? "btn-delete"
      : tone === "ghost" ? "text-slate-600 hover:bg-slate-100"
        : "bg-teal-700 text-white hover:bg-teal-800"
  }`;

const BADGE = {
  eligible: "bg-red-100 text-red-800",
  [RESULT.DELETED]: "bg-emerald-100 text-emerald-800",
  [RESULT.BLOCKED]: "bg-amber-100 text-amber-900",
  [RESULT.FAILED]: "bg-red-100 text-red-800",
  [RESULT.NOT_PROCESSED]: "bg-slate-200 text-slate-700",
  unchecked: "bg-slate-200 text-slate-700",
  pending: "bg-slate-100 text-slate-600",
  deleting: "bg-sky-100 text-sky-800",
};

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

function Badge({ kind, children }) {
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[kind] || BADGE.pending}`}>{children}</span>;
}

export default function BulkEmployeeDeleteDialog({ employees, currentUserId, onClose, onDone }) {
  // Fixed when the dialog opens: changing the table behind it cannot change what is deleted.
  const [people] = useState(() => employees.filter((employee) => employee.id !== currentUserId));
  const [previews, setPreviews] = useState({});
  const [checking, setChecking] = useState(true);
  const [typed, setTyped] = useState("");
  const [askPassword, setAskPassword] = useState(false);
  const [runIds, setRunIds] = useState([]);
  const [results, setResults] = useState({});
  const [phase, setPhase] = useState("review"); // review -> running -> done
  const [stopRequested, setStopRequested] = useState(false);
  const [expired, setExpired] = useState(false);
  const runningRef = useRef(false);
  const stopRef = useRef(false);
  const aliveRef = useRef(true);
  // The password was accepted and the delete button is playing; closing now still deletes nothing.
  const [eating, setEating] = useState(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const loadPreviews = useCallback(async (list) => {
    setChecking(true);
    const queue = [...list];
    const worker = async () => {
      while (queue.length && aliveRef.current) {
        const employee = queue.shift();
        let preview;
        try {
          preview = classifyPreview(await getDeletionImpact(employee.id));
        } catch (failure) {
          preview = classifyPreview(null, errorMessage(failure, "The employee's records could not be checked."));
        }
        if (aliveRef.current) setPreviews((current) => ({ ...current, [employee.id]: preview }));
      }
    };
    await Promise.all(Array.from({ length: Math.min(PREVIEW_CONCURRENCY, list.length) }, worker));
    if (aliveRef.current) setChecking(false);
  }, []);

  // The records are counted when the dialog opens.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => { loadPreviews(people); }, [loadPreviews, people]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const eligible = useMemo(() => people.filter((employee) => previews[employee.id]?.state === "eligible"), [people, previews]);
  const blocked = people.filter((employee) => previews[employee.id]?.state === "blocked");
  const unchecked = people.filter((employee) => previews[employee.id]?.state === "unchecked");

  // The final status of everyone: a run result where there is one, otherwise what the preview said.
  const finalRows = people.map((employee) => {
    const result = results[employee.id];
    if (result) return { employee, ...result };
    const preview = previews[employee.id];
    if (preview?.state === "blocked") return { employee, status: RESULT.BLOCKED, message: preview.reason, blockers: preview.blockers };
    return { employee, status: RESULT.NOT_PROCESSED, message: preview?.reason || "Not checked, so it was not deleted." };
  });
  const totals = summarize(Object.fromEntries(finalRows.map((row) => [row.employee.id, row])));
  const retryable = finalRows.filter((row) => {
    if (row.status === RESULT.FAILED) return true;
    // Not processed because of the stop button or an expired password (never because the check failed).
    return row.status === RESULT.NOT_PROCESSED && results[row.employee.id] !== undefined;
  });

  const run = async (ids) => {
    if (runningRef.current || !ids.length) return; // one run at a time; a second click does nothing
    runningRef.current = true;
    stopRef.current = false;
    setStopRequested(false);
    setExpired(false);
    setPhase("running");
    setResults((current) => ({ ...current, ...Object.fromEntries(ids.map((id) => [id, { status: "pending" }])) }));
    try {
      const outcome = await runBulkDeletion({
        ids,
        deleteOne: deleteEmployeeProfile,
        isReauth: (failure) => isReauthRequired({ response: { data: failure } }),
        isLinked: (failure) => failure?.code === "LINKED_RECORDS",
        shouldStop: () => stopRef.current,
        describeFailure: (failure) => errorMessage(failure, "That employee could not be deleted. Nothing was changed for them."),
        onResult: (id, result) => { if (aliveRef.current) setResults((current) => ({ ...current, [id]: result })); },
      });
      if (!aliveRef.current) return;
      setExpired(outcome.reauthNeeded);
      const deleted = Object.values(outcome.results).filter((result) => result.status === RESULT.DELETED).length;
      const problems = Object.values(outcome.results).filter((result) => result.status !== RESULT.DELETED).length;
      toast[problems ? "warn" : "success"](problems ? `${plural(deleted, "employee")} deleted. ${problems} could not be deleted. See the details.` : `${plural(deleted, "employee")} deleted.`);
    } finally {
      runningRef.current = false;
      if (aliveRef.current) setPhase("done");
    }
  };

  const startAfterPassword = async () => {
    setAskPassword(false);
    if (phase === "review") {
      setEating(true);
      await deletePause();
      if (!aliveRef.current) return;
      setEating(false);
    }
    await run(runIds);
  };
  // The password is asked for before every run, including a retry, so it is never reused silently.
  const confirmRun = (ids) => { setRunIds(ids); setAskPassword(true); };

  const finish = () => onDone();
  const close = () => (phase === "done" ? finish() : onClose());

  let footer;
  if (phase === "running") {
    footer = (
      <button type="button" className={buttonClass("ghost")} disabled={stopRequested} onClick={() => { stopRef.current = true; setStopRequested(true); }}>
        {stopRequested ? "Stopping after this employee…" : "Stop after current employee"}
      </button>
    );
  } else if (phase === "done") {
    footer = (
      <>
        {retryable.length > 0 && (
          <button type="button" className={buttonClass("danger")} onClick={() => confirmRun(retryable.map((row) => row.employee.id))}>
            Retry {retryable.length} failed or not processed
          </button>
        )}
        <button type="button" className={buttonClass()} onClick={finish}>Close</button>
      </>
    );
  } else {
    footer = (
      <>
        <button type="button" className={buttonClass("ghost")} onClick={onClose}>Cancel</button>
        <button
          type="button"
          className={buttonClass("delete")}
          disabled={eating || checking || !eligible.length || typed.trim() !== CONFIRM_WORD}
          onClick={() => confirmRun(eligible.map((employee) => employee.id))}
        >
          <DeleteLabel text={`Delete ${plural(eligible.length, "employee")}`} playing={eating} />
        </button>
      </>
    );
  }

  return (
    <>
      <Modal
        title={phase === "done" ? "Bulk deletion finished" : phase === "running" ? "Deleting employees…" : `Delete ${plural(people.length, "selected employee")}`}
        description={phase === "review" ? "Review what will be deleted. Nothing is deleted until you confirm your password." : undefined}
        size="xl"
        busy={phase === "running"}
        onClose={close}
        footer={footer}
      >
        {phase === "review" && (
          <div className="space-y-4">
            {checking ? (
              <Loading label="Checking each employee's records…" />
            ) : (
              <div className="grid grid-cols-3 gap-3 text-center" data-testid="bulk-preview-summary">
                <div className="rounded-xl bg-red-50 p-3"><p className="text-xs text-slate-600">Will be deleted</p><p className="text-xl font-bold text-red-700">{eligible.length}</p></div>
                <div className="rounded-xl bg-amber-50 p-3"><p className="text-xs text-slate-600">Blocked (kept)</p><p className="text-xl font-bold text-amber-800">{blocked.length}</p></div>
                <div className="rounded-xl bg-slate-100 p-3"><p className="text-xs text-slate-600">Could not be checked</p><p className="text-xl font-bold text-slate-700">{unchecked.length}</p></div>
              </div>
            )}
            <ul className="max-h-72 space-y-2 overflow-y-auto" aria-label="Selected employees">
              {people.map((employee) => {
                const preview = previews[employee.id];
                return (
                  <li key={employee.id} className="rounded-xl border border-slate-200 p-3 text-sm" data-testid={`bulk-preview-${employee.id}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800">{employee.name}</p>
                        <p className="break-all text-xs text-slate-500">{employee.email}</p>
                      </div>
                      {preview ? <Badge kind={preview.state}>{preview.state === "eligible" ? "Will be deleted" : preview.state === "blocked" ? "Blocked" : "Not checked"}</Badge> : <Badge kind="pending">Checking…</Badge>}
                    </div>
                    {preview?.state === "eligible" && (
                      <p className="mt-2 text-xs text-slate-600">Permanently deleted: {preview.removes.join(", ")}. No linked payroll, attendance, leave, contract, identity-document, ticket, work-report or personnel-document records exist.</p>
                    )}
                    {preview?.state === "blocked" && (
                      <div className="mt-2 text-xs text-amber-900">
                        <p className="flex items-start gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />Not deleted. This employee has linked records that must be kept. Archive them instead, or use Delete Selected Data from their row.</p>
                        {preview.blockers.length > 0 && <ul className="ml-5 mt-1 list-disc">{preview.blockers.map((blocker) => <li key={blocker.id}>{blocker.name}: {plural(blocker.count, "record")}</li>)}</ul>}
                      </div>
                    )}
                    {preview?.state === "unchecked" && <p className="mt-2 text-xs text-slate-600">{preview.reason} This employee will not be deleted.</p>}
                  </li>
                );
              })}
            </ul>
            {!checking && unchecked.length > 0 && (
              <button type="button" className={buttonClass("ghost")} onClick={() => loadPreviews(unchecked)}>Check the {plural(unchecked.length, "unchecked employee")} again</button>
            )}
            {!checking && eligible.length === 0 && (
              <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900" role="status"><ShieldAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />None of the selected employees can be deleted directly, so nothing will be deleted.</p>
            )}
            {!checking && eligible.length > 0 && (
              <>
                <p className="flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-900"><AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />{plural(eligible.length, "employee")} and their sign-in accounts will be permanently deleted. This cannot be undone. Each deletion is recorded in the audit log.</p>
                <label className="block text-sm font-semibold text-slate-700">
                  Type {CONFIRM_WORD} to confirm
                  <input value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" spellCheck={false} className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-normal outline-none focus:border-red-500 focus:ring-2 focus:ring-red-100" />
                </label>
                <p className="text-xs text-slate-500">You will be asked to enter your password next.</p>
              </>
            )}
          </div>
        )}

        {phase !== "review" && (
          <div className="space-y-4">
            {phase === "done" && (
              <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-4" data-testid="bulk-result-summary" role="status">
                <div className="rounded-xl bg-emerald-50 p-3"><p className="text-xs text-slate-600">Deleted</p><p className="text-xl font-bold text-emerald-700">{totals.deleted}</p></div>
                <div className="rounded-xl bg-amber-50 p-3"><p className="text-xs text-slate-600">Blocked</p><p className="text-xl font-bold text-amber-800">{totals.blocked}</p></div>
                <div className="rounded-xl bg-red-50 p-3"><p className="text-xs text-slate-600">Failed</p><p className="text-xl font-bold text-red-700">{totals.failed}</p></div>
                <div className="rounded-xl bg-slate-100 p-3"><p className="text-xs text-slate-600">Not processed</p><p className="text-xl font-bold text-slate-700">{totals.not_processed}</p></div>
              </div>
            )}
            {expired && phase === "done" && (
              <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900" role="alert">Your password confirmation expired part-way through. The employees after that point were not touched. Retry to confirm your password again and continue.</p>
            )}
            <ul className="max-h-80 space-y-2 overflow-y-auto" aria-label="Deletion results">
              {finalRows.map(({ employee, status, message, blockers, partial }) => (
                <li key={employee.id} className="rounded-xl border border-slate-200 p-3 text-sm" data-testid={`bulk-result-${employee.id}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800">{employee.name}</p>
                      <p className="break-all text-xs text-slate-500">{employee.email}</p>
                    </div>
                    {status === "pending" ? <Badge kind="pending">Waiting</Badge>
                      : status === "deleting" ? <Badge kind="deleting"><Loader2 size={12} className="mr-1 inline animate-spin" aria-hidden="true" />Deleting</Badge>
                        : <Badge kind={status}>{status === RESULT.DELETED && <CheckCircle2 size={12} className="mr-1 inline" aria-hidden="true" />}{status === RESULT.FAILED && <XCircle size={12} className="mr-1 inline" aria-hidden="true" />}{RESULT_LABEL[status]}</Badge>}
                  </div>
                  {message && status !== "pending" && status !== "deleting" && <p className={`mt-2 text-xs ${partial ? "text-amber-900" : "text-slate-600"}`}>{message}</p>}
                  {blockers?.length > 0 && <ul className="ml-5 mt-1 list-disc text-xs text-amber-900">{blockers.map((blocker) => <li key={blocker.id}>{blocker.name}: {plural(blocker.count, "record")}</li>)}</ul>}
                </li>
              ))}
            </ul>
            {phase === "done" && <p className="text-xs text-slate-500">Each deletion was recorded in the audit log. Blocked employees were not deleted.</p>}
          </div>
        )}
      </Modal>
      {askPassword && (
        <PasswordConfirmDialog
          description={`Enter your password to delete ${plural(runIds.length, "employee")}. Nothing has been deleted yet.`}
          onClose={() => setAskPassword(false)}
          onConfirmed={startAfterPassword}
        />
      )}
    </>
  );
}
