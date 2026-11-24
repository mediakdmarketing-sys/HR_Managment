// Right-hand side drawer for short forms (Add candidate, Create application). Closes with
// Escape, the close button or the backdrop; focus moves into it and returns afterwards.
import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { useDiscardGuard } from "./useDiscardGuard";

export default function Drawer({ open, title, description, onClose, children }) {
  const titleId = useId();
  const panel = useRef(null);
  const returnTo = useRef(null);
  const { mayDiscard, panelProps } = useDiscardGuard(open);
  const close = async () => { if (await mayDiscard()) onClose(); };
  // Keep the latest close without re-running the focus logic on every render.
  const closeRef = useRef(close);
  useEffect(() => { closeRef.current = close; });

  useEffect(() => {
    if (!open) return undefined;
    returnTo.current = document.activeElement;
    const onKey = (event) => { if (event.key === "Escape") closeRef.current(); };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    const first = panel.current?.querySelector("input, select, textarea, button");
    first?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      returnTo.current?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[80] flex justify-end" role="presentation">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-[1px]" onClick={close} aria-hidden="true" />
      <aside ref={panel} {...panelProps} role="dialog" aria-modal="true" aria-labelledby={titleId} className="relative flex h-full w-full max-w-md flex-col bg-white shadow-2xl ring-1 ring-slate-200/70">
        <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 id={titleId} className="text-lg font-bold text-slate-800">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
          </div>
          <button type="button" onClick={close} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </aside>
    </div>
  );
}
