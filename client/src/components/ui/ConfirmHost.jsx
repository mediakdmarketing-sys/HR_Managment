// The confirmation dialog behind confirmAction (utils/confirm). Escape, the backdrop and Cancel
// all mean "no"; focus starts on Cancel for destructive questions and returns where it was.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, HelpCircle } from "lucide-react";
import Button from "./Button";
import { DELETE_ANIMATION_MS, DeleteLabel } from "./Art";
import { reducedMotion } from "./deleteAnimation";
import { registerConfirmHost } from "../../utils/confirm";

export default function ConfirmHost() {
  const [question, setQuestion] = useState(null);
  const pending = useRef(null);
  const accept = useRef(null);
  const cancel = useRef(null);
  const titleId = useId();
  const textId = useId();

  const [eating, setEating] = useState(false);
  const timer = useRef(null);

  const answer = useCallback((value) => {
    clearTimeout(timer.current);
    timer.current = null;
    setEating(false);
    const resolve = pending.current;
    pending.current = null;
    setQuestion(null);
    resolve?.(value);
  }, []);

  // "Delete…" is answered after the bin has eaten the word. Escape or Cancel in that moment still
  // cancels, so nothing is deleted.
  const confirm = () => {
    if (timer.current) return;
    if (!deletes || reducedMotion()) { answer(true); return; }
    setEating(true);
    timer.current = setTimeout(() => answer(true), DELETE_ANIMATION_MS);
  };
  const deletes = Boolean(question?.confirmLabel?.startsWith("Delete"));

  useEffect(() => registerConfirmHost((next) => new Promise((resolve) => {
    clearTimeout(timer.current);
    timer.current = null;
    setEating(false);
    // Only one question at a time: an unanswered one counts as "no".
    pending.current?.(false);
    pending.current = resolve;
    setQuestion(next);
  })), []);

  useEffect(() => {
    if (!question) return undefined;
    const previous = document.activeElement;
    (question.tone === "danger" ? cancel : accept).current?.querySelector("button")?.focus();
    const onKey = (event) => {
      if (event.key === "Escape") { event.preventDefault(); answer(false); }
      // Keep the keyboard inside the question.
      if (event.key === "Tab") {
        event.preventDefault();
        const buttons = [cancel.current?.querySelector("button"), accept.current?.querySelector("button")];
        buttons[document.activeElement === buttons[0] ? 1 : 0]?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); previous?.focus?.(); };
  }, [question, answer]);

  if (!question) return null;
  const danger = question.tone === "danger";
  const Icon = danger ? AlertTriangle : HelpCircle;
  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center sm:p-4" role="presentation">
      <div className="modal-backdrop absolute inset-0 bg-slate-900/55" onClick={() => answer(false)} aria-hidden="true" />
      <div role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={textId} className="modal-panel relative flex max-h-[90dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl ring-1 ring-slate-200/70 sm:max-w-md sm:rounded-2xl">
        <div className="flex gap-3 overflow-y-auto px-5 pb-4 pt-5">
          <span aria-hidden="true" className={`grid h-10 w-10 shrink-0 place-content-center rounded-full ${danger ? "chip-rose" : "chip-teal"}`}><Icon size={20} /></span>
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-bold text-slate-800">{question.title}</h2>
            <p id={textId} className="mt-1 whitespace-pre-line break-words text-sm leading-6 text-slate-600">{question.message}</p>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <span ref={cancel}><Button variant="secondary" data-testid="confirm-cancel" onClick={() => answer(false)}>{question.cancelLabel}</Button></span>
          <span ref={accept}><Button variant={deletes ? "delete" : danger ? "danger" : "primary"} data-testid="confirm-accept" onClick={confirm}>{deletes ? <DeleteLabel text={question.confirmLabel} playing={eating} /> : question.confirmLabel}</Button></span>
        </div>
      </div>
    </div>
  );
}
