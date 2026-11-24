// The less common actions of a row, behind one "More" button. Escape or a click elsewhere closes it.
import { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";

export default function RowMenu({ label, children }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button ref={trigger} type="button" className="action-btn" aria-label={label} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <MoreHorizontal size={14} aria-hidden="true" />More
      </button>
      {open && (
        // Choosing an action closes the list.
        <div className="absolute left-0 z-20 mt-1 flex w-48 flex-col items-stretch gap-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg md:left-auto md:right-0" onClick={() => {
          // Focus goes back to "More", so a dialog opened from here returns to it on closing.
          trigger.current?.focus();
          setOpen(false);
        }}>
          {children}
        </div>
      )}
    </div>
  );
}
