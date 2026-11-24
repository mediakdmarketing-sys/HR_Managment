// Centred dialog used for creating and editing records. On a phone it fills the screen from the
// bottom. Escape, the close button or the backdrop close it (not while saving); focus moves in
// and returns to where it was.
import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { useDiscardGuard } from "./useDiscardGuard";

const SIZES = { md: "sm:max-w-lg", lg: "sm:max-w-3xl", xl: "sm:max-w-5xl" };

// `savedKey`: change it after a save inside a popup that stays open, so closing no longer asks.

export default function Modal({ open = true, title, description, size = "md", busy = false, savedKey, onClose, footer, children }) {
  const titleId = useId();
  const panel = useRef(null);
  const { mayDiscard, panelProps } = useDiscardGuard(open, savedKey);
  const close = async () => { if (!busy && await mayDiscard()) onClose(); };
  // Latest props without re-running the focus logic on every render.
  const state = useRef({ close });
  useEffect(() => { state.current = { close }; });

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    // Only the top-most dialog reacts (a password confirmation can sit above a form).
    const isTop = () => [...document.querySelectorAll('[aria-modal="true"]')].pop() === panel.current;
    const onKey = (event) => { if (event.key === "Escape" && isTop()) state.current.close(); };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.querySelector("[data-autofocus], input:not([type=hidden]), select, textarea")?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[75] flex items-end justify-center sm:items-center sm:p-4" role="presentation">
      <div className="modal-backdrop absolute inset-0 bg-slate-900/55" onClick={close} aria-hidden="true" />
      <div ref={panel} {...panelProps} role="dialog" aria-modal="true" aria-labelledby={titleId} className={`modal-panel relative flex max-h-[94dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl ring-1 ring-slate-200/70 sm:rounded-2xl ${SIZES[size]}`}>
        <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-bold text-slate-800">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
          </div>
          <button type="button" onClick={close} disabled={busy} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40"><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-5 py-3">{footer}</footer>}
      </div>
    </div>
  );
}
