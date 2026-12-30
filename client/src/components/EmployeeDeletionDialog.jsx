/**
 * Delete / archive / restore an employee.
 *
 * Steps: choose what to do -> review what will be deleted or kept -> confirm (deletions need the
 * word DELETE typed). Deleting the whole profile directly (no archive first) is offered only when the
 * server reports no linked records, and always asks for the password before anything is sent. The server decides what may be deleted: payroll, attendance, leave,
 * contracts, identity documents, tickets and work reports are never deleted here. When the server
 * asks for a fresh password (REAUTH_REQUIRED) the shared password dialog opens and the action is
 * retried once the password is confirmed.
 */
import { useCallback, useEffect, useState } from "react";
import { DeleteLabel } from "./ui/Art";
import { dayLabel } from "../utils/dayLabel";
import { deletePause } from "./ui/deleteAnimation";
import { AlertTriangle, Archive, CheckSquare, Info, Loader2, RotateCcw, ShieldCheck, Trash2, UserX } from "lucide-react";
import Modal from "./ui/Modal";
import PasswordConfirmDialog from "./PasswordConfirmDialog";
import { toast } from "../utils/toast";
import { errorMessage } from "../utils/friendlyMessage";
import { isReauthRequired } from "../utils/reauth";
import { archiveEmployee, deleteAllEligible, deleteEmployeeProfile, deleteSelectedData, getDeletionImpact, restoreEmployee } from "../api/employeeDeletionApi";
import { Loading } from "./ui/Loader";

// "Delete all" never deletes the profile itself; that is a separate, deliberate choice.
const ALL_ELIGIBLE = ["PROFILE_PHOTO", "PERSONNEL_DOCUMENTS", "NOTIFICATIONS", "LOGIN_ACCESS"];
const CONFIRM_WORD = "DELETE";

const ACTIONS = {
  profile: { title: "Delete employee profile", button: "Delete employee profile", tone: "danger", needsWord: true },
  all: { title: "Delete all eligible data", button: "Delete data", tone: "danger", needsWord: true },
  selected: { title: "Delete selected data", button: "Delete data", tone: "danger", needsWord: true },
  archive: { title: "Archive employee", button: "Archive employee", tone: "warn", needsWord: false },
  restore: { title: "Restore employee", button: "Restore employee", tone: "primary", needsWord: false },
};

const buttonClass = (tone = "primary") =>
  `inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
    tone === "danger" ? "bg-red-600 text-white hover:bg-red-700"
      : tone === "delete" ? "btn-delete"
      : tone === "warn" ? "bg-amber-600 text-white hover:bg-amber-700"
        : tone === "ghost" ? "text-slate-600 hover:bg-slate-100"
          : "bg-teal-700 text-white hover:bg-teal-800"
  }`;

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

// What was done, in plain words, for the final screen.
const outcomeLines = (action, result, impact) => {
  const names = (id) => impact?.categories?.[id]?.name || id;
  const lines = [];
  if (action === "archive") {
    lines.push("The employee is archived and all records are kept.");
    if (result.employmentEndDate) lines.push(`Employment end date: ${dayLabel(result.employmentEndDate)}. You can change it on the employee's page.`);
    if (result.loginDeactivated) lines.push("Their sign-in access is switched off.");
    if (result.loginProblem) lines.push("Their sign-in access could not be switched off. Try again or check it in Firebase.");
  } else if (action === "profile") {
    lines.push(`The profile of ${result.employeeName} (${result.employeeEmail}) was deleted.`);
    if (result.loginRemoved) lines.push("Their sign-in account was removed.");
    if (result.loginDisabled) lines.push("Their sign-in account could not be removed, so it was switched off. Remove it in Firebase.");
    if (result.loginProblem) lines.push("Their sign-in account could not be removed or switched off. Check it in Firebase.");
    if (result.notificationsProblem) lines.push("Their notifications could not all be cleared. They no longer belong to anyone.");
    if (result.photoProblem) lines.push("Their profile photo could not be confirmed as removed. Check it before you rely on the deletion being complete.");
  } else if (action === "restore") {
    lines.push("The employee is active again.");
    if (result.loginRestored) lines.push("Their sign-in access is switched back on.");
    if (result.loginProblem) lines.push("Their sign-in access could not be switched back on. Check it in Firebase.");
  } else {
    for (const [id, count] of Object.entries(result.deleted || {})) {
      lines.push(id === "LOGIN_ACCESS" ? (count ? "Sign-in access switched off." : "No sign-in account to switch off.") : `${names(id)}: ${count} deleted.`);
    }
    for (const [id, item] of Object.entries(result.skipped || {})) lines.push(`${names(id)}: kept. ${item.reason || ""}`.trim());
    for (const [id, item] of Object.entries(result.retained || {})) lines.push(`${names(id)}: ${plural(item.count, "record")} kept. ${item.reason || ""}`.trim());
    for (const item of result.errors || []) lines.push(`${names(item.category)}: ${item.error}`);
  }
  return lines;
};

export default function EmployeeDeletionDialog({ employee, isOpen, initialAction = "delete", onClose, onSuccess }) {
  const [impact, setImpact] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [action, setAction] = useState(initialAction === "archive" || initialAction === "restore" ? initialAction : null);
  const [step, setStep] = useState(initialAction === "delete" ? "choose" : "review");
  const [selected, setSelected] = useState([]);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [askPassword, setAskPassword] = useState(false);
  const [outcome, setOutcome] = useState(null);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      setImpact(await getDeletionImpact(employee.id));
    } catch (loadFailure) {
      setLoadError(errorMessage(loadFailure, "We couldn't load this employee's records. Please try again."));
    }
  }, [employee]);
  // The records are counted when the dialog opens.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => { if (isOpen && employee) load(); }, [isOpen, employee, load]);
  /* eslint-enable react-hooks/set-state-in-effect */

  if (!isOpen || !employee) return null;

  const categories = impact?.categories || {};
  const present = Object.entries(categories).filter(([, category]) => category.count > 0);
  const isArchived = (impact?.employeeStatus || employee.status) === "Archived";
  const direct = impact?.directDelete;
  const chosen = action === "all" ? ALL_ELIGIBLE.filter((id) => categories[id]?.count > 0) : selected;
  const config = action ? ACTIONS[action] : null;
  const wordOk = !config?.needsWord || typed.trim() === CONFIRM_WORD;

  const choose = (next) => {
    setAction(next);
    setError("");
    if (next === "selected") setSelected([]);
    setStep("review");
  };
  const toggle = (id) => setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  const back = () => { setError(""); setTyped(""); setStep(step === "confirm" ? "review" : (initialAction === "delete" ? "choose" : "review")); };

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      let result;
      const pause = ACTIONS[action].button.startsWith("Delete") ? deletePause() : null;
      if (action === "profile") result = await deleteEmployeeProfile(employee.id);
      else if (action === "all") result = await deleteAllEligible(employee.id);
      else if (action === "selected") result = await deleteSelectedData(employee.id, selected);
      else if (action === "archive") result = await archiveEmployee(employee.id, reason);
      else result = await restoreEmployee(employee.id);
      await pause;
      setOutcome({ action, result, lines: outcomeLines(action, result, impact) });
      const partial = result.success === false || result.complete === false;
      const message = action === "profile"
        ? (partial ? `${employee.name}'s profile was deleted, but some clean-up did not finish. See the details.` : `${employee.name}'s profile was deleted.`)
        : action === "archive" ? `${employee.name} was archived.`
          : action === "restore" ? `${employee.name} was restored.`
            : partial ? `Some data for ${employee.name} could not be deleted. See the details.` : `The selected data for ${employee.name} was deleted.`;
      toast[partial ? "warn" : "success"](message);
      await onSuccess?.(result);
    } catch (failure) {
      if (isReauthRequired({ response: { data: failure } })) {
        setAskPassword(true);
      } else if (failure?.code === "LINKED_RECORDS") {
        // Records appeared since the preview: show the real list and take the direct delete away.
        setError(failure.message);
        setTyped("");
        setAction(null);
        setStep("choose");
        load();
      } else setError(errorMessage(failure, "That could not be completed. Nothing was changed. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  const retryAfterPassword = async () => { setAskPassword(false); await run(); };
  // The profile is deleted only after a fresh password check, every time, not just when the session is old.
  const confirmDeletion = () => { setError(""); setAskPassword(true); };

  let footer;
  if (outcome) {
    footer = <button type="button" className={buttonClass()} onClick={onClose}>Close</button>;
  } else if (step === "choose") {
    footer = <button type="button" className={buttonClass("ghost")} onClick={onClose}>Cancel</button>;
  } else if (step === "review") {
    footer = (
      <>
        <button type="button" className={buttonClass("ghost")} onClick={initialAction === "delete" ? () => { setStep("choose"); setAction(null); } : onClose}>
          {initialAction === "delete" ? "Back" : "Cancel"}
        </button>
        <button type="button" className={buttonClass(config?.tone === "danger" ? "primary" : config?.tone)} disabled={action !== "profile" && action !== "archive" && action !== "restore" && !chosen.length} onClick={() => { setError(""); setStep("confirm"); }}>
          Continue
        </button>
      </>
    );
  } else {
    footer = (
      <>
        <button type="button" className={buttonClass("ghost")} disabled={busy} onClick={back}>Back</button>
        {/* Only the deleting actions are purple with the bin; archive and restore keep their own look. */}
        <button type="button" className={config.button.startsWith("Delete") ? buttonClass("delete") : buttonClass(config.tone)} disabled={busy || !wordOk} onClick={action === "profile" ? confirmDeletion : run}>
          {busy && !config.button.startsWith("Delete") && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}{config.button.startsWith("Delete") ? <DeleteLabel text={config.button} playing={busy} busyText="Deleting…" /> : config.button}
        </button>
      </>
    );
  }

  return (
    <>
      <Modal
        title={outcome ? "Done" : config ? `${config.title}: ${employee.name}` : `Delete data: ${employee.name}`}
        description={employee.email}
        size="lg"
        busy={busy}
        onClose={onClose}
        footer={footer}
      >
        {loadError ? (
          <div role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800">
            <p>{loadError}</p>
            <button type="button" className={`${buttonClass("ghost")} mt-2`} onClick={load}>Try again</button>
          </div>
        ) : !impact ? (
          <Loading label="Checking this employee's records…" />
        ) : outcome ? (
          <div className="space-y-3" role="status">
            <p className="flex items-center gap-2 font-semibold text-slate-800"><ShieldCheck size={18} className="text-teal-700" aria-hidden="true" />{ACTIONS[outcome.action].title} finished.</p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">{outcome.lines.map((line) => <li key={line}>{line}</li>)}</ul>
            <p className="text-xs text-slate-500">This action was recorded in the employee audit log.</p>
          </div>
        ) : step === "choose" ? (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">Payroll, attendance, leave, contracts, identity documents, tickets and work reports are always kept. Choose what to do with the rest.</p>
            {direct?.allowed ? (
              <button type="button" onClick={() => choose("profile")} className="flex w-full items-start gap-3 rounded-xl border border-red-200 p-4 text-left hover:border-red-400 hover:bg-red-50">
                <UserX size={20} className="mt-0.5 shrink-0 text-red-600" aria-hidden="true" />
                <span><strong className="block text-slate-800">Delete employee profile</strong><span className="text-sm text-slate-600">No linked records were found, so the profile can be deleted directly without archiving it first.</span></span>
              </button>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4" data-testid="profile-delete-unavailable">
                <p className="flex items-start gap-3 text-sm">
                  <UserX size={20} className="mt-0.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span><strong className="block text-slate-600">Delete employee profile is not available</strong><span className="text-slate-600">{direct?.reason}</span></span>
                </p>
                {direct?.blockers?.length > 0 && (
                  <ul className="ml-8 mt-2 list-disc space-y-0.5 text-xs text-slate-700">
                    {direct.blockers.map((blocker) => <li key={blocker.id}>{blocker.name}: {plural(blocker.count, "record")}</li>)}
                  </ul>
                )}
              </div>
            )}
            <button type="button" onClick={() => choose("all")} className="flex w-full items-start gap-3 rounded-xl border border-slate-200 p-4 text-left hover:border-red-300 hover:bg-red-50">
              <Trash2 size={20} className="mt-0.5 shrink-0 text-red-600" aria-hidden="true" />
              <span><strong className="block text-slate-800">Delete all eligible data</strong><span className="text-sm text-slate-600">Removes the profile photo, personnel documents and notifications, and switches off sign-in access.</span></span>
            </button>
            <button type="button" onClick={() => choose("selected")} className="flex w-full items-start gap-3 rounded-xl border border-slate-200 p-4 text-left hover:border-orange-300 hover:bg-orange-50">
              <CheckSquare size={20} className="mt-0.5 shrink-0 text-orange-600" aria-hidden="true" />
              <span><strong className="block text-slate-800">Delete selected data</strong><span className="text-sm text-slate-600">Choose exactly which data to delete.</span></span>
            </button>
            {!isArchived && (
              <button type="button" onClick={() => choose("archive")} className="flex w-full items-start gap-3 rounded-xl border border-slate-200 p-4 text-left hover:border-amber-300 hover:bg-amber-50">
                <Archive size={20} className="mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
                <span><strong className="block text-slate-800">Archive instead</strong><span className="text-sm text-slate-600">Keeps every record and can be undone.</span></span>
              </button>
            )}
          </div>
        ) : step === "review" ? (
          action === "profile" ? (
            <div className="space-y-3">
              <dl className="rounded-xl border border-slate-200 p-4 text-sm">
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Name</dt><dd className="font-semibold text-slate-800">{impact.employeeName}</dd></div>
                <div className="mt-1 flex justify-between gap-3"><dt className="text-slate-500">Email</dt><dd className="break-all font-semibold text-slate-800">{impact.employeeEmail}</dd></div>
              </dl>
              <p className="flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-900"><AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />The profile, its profile photo and notifications, and the sign-in account are permanently deleted. No payroll, attendance, leave, contract, identity-document, ticket or work-report records exist for this employee.</p>
            </div>
          ) : action === "archive" ? (
            <div className="space-y-4">
              <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"><Info size={18} className="mt-0.5 shrink-0" aria-hidden="true" />The employee is marked Archived and their sign-in access is switched off. All records, including payroll, are kept. You can restore them later.</p>
              <p className="text-sm text-slate-600">The employment end date is set to the latest attendance day, or to today if there is no attendance. A last working day already entered is kept. You can change it afterwards.</p>
              <label className="block text-sm font-semibold text-slate-700">
                Reason (optional)
                <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={3} placeholder="For example: left the company" className="mt-1 w-full rounded-xl border border-slate-200 p-3 text-sm font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100" />
              </label>
            </div>
          ) : action === "restore" ? (
            <p className="flex items-start gap-2 rounded-xl bg-teal-50 p-3 text-sm text-teal-900"><RotateCcw size={18} className="mt-0.5 shrink-0" aria-hidden="true" />{employee.name} becomes active again and their sign-in access is switched back on. An employment end date set by archiving is removed.</p>
          ) : (
            <div className="space-y-3">
              {action === "selected" && (
                <div className="flex gap-2">
                  <button type="button" className={buttonClass("ghost")} onClick={() => setSelected(present.filter(([, category]) => category.deletable).map(([id]) => id))}>Select all eligible</button>
                  <button type="button" className={buttonClass("ghost")} onClick={() => setSelected([])}>Clear selection</button>
                </div>
              )}
              <ul className="space-y-2">
                {present.map(([id, category]) => {
                  const willDelete = action === "all" ? ALL_ELIGIBLE.includes(id) && category.deletable : selected.includes(id);
                  const selectable = category.deletable && (action === "selected" || ALL_ELIGIBLE.includes(id));
                  const profileKept = id === "PROFILE" && action === "all";
                  return (
                    <li key={id} className={`rounded-xl border p-3 ${willDelete ? "border-red-300 bg-red-50" : category.deletable && !profileKept ? "border-slate-200" : "border-amber-300 bg-amber-50"}`}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          {action === "selected" && category.deletable ? (
                            <label className="flex items-start gap-2 text-sm font-semibold text-slate-800">
                              <input type="checkbox" checked={selected.includes(id)} onChange={() => toggle(id)} className="mt-0.5 h-4 w-4" />
                              <span>{category.name}<span className="block text-xs font-normal text-slate-600">{category.description}</span></span>
                            </label>
                          ) : (
                            <p className="text-sm font-semibold text-slate-800">{category.name}<span className="block text-xs font-normal text-slate-600">{category.description}</span></p>
                          )}
                          {(!category.deletable || profileKept) && (
                            <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-900"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />{profileKept ? "The profile stays. Delete it separately once it is archived." : category.reason}</p>
                          )}
                        </div>
                        <div className="shrink-0 text-right text-xs">
                          <p className="font-semibold text-slate-700">{plural(category.count, "record")}</p>
                          <p className={`mt-0.5 font-bold ${willDelete ? "text-red-700" : selectable ? "text-slate-500" : "text-amber-800"}`}>{willDelete ? (id === "LOGIN_ACCESS" ? "WILL SWITCH OFF" : "WILL DELETE") : selectable ? "Not selected" : "KEPT"}</p>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {action === "all" && !chosen.length && <p className="text-sm text-slate-500">There is nothing eligible to delete for this employee.</p>}
            </div>
          )
        ) : (
          <div className="space-y-4">
            <p className={`flex items-start gap-2 rounded-xl p-3 text-sm ${config.tone === "danger" ? "bg-red-50 text-red-900" : "bg-slate-50 text-slate-800"}`}>
              <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                {action === "profile" ? `${impact.employeeName} (${impact.employeeEmail}) will be permanently deleted. This cannot be undone.`
                  : action === "archive" ? `${employee.name} will be archived. Records are kept and this can be undone.`
                  : action === "restore" ? `${employee.name} will be restored.`
                    : `This permanently deletes: ${chosen.map((id) => categories[id]?.name).join(", ")}. It cannot be undone.`}
              </span>
            </p>
            {config.needsWord && (
              <label className="block text-sm font-semibold text-slate-700">
                Type {CONFIRM_WORD} to confirm
                <input value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" spellCheck={false} className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-normal outline-none focus:border-red-500 focus:ring-2 focus:ring-red-100" />
              </label>
            )}
            <p className="text-xs text-slate-500">{action === "profile" ? "You will be asked to enter your password next. " : "You may be asked to confirm your password. "}The action is recorded in the audit log.</p>
          </div>
        )}
        {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      </Modal>
      {askPassword && (
        <PasswordConfirmDialog
          description={action === "profile" ? `Enter your password to delete ${employee.name}'s profile. Nothing has been deleted yet.` : "For security, confirm your password to continue. Nothing has been changed yet."}
          onClose={() => setAskPassword(false)}
          onConfirmed={retryAfterPassword}
        />
      )}
    </>
  );
}
