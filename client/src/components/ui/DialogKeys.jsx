// Keyboard use of every dialog in one place: while one is open, Tab stays inside the top-most one.
import { useEffect } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export default function DialogKeys() {
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== "Tab") return;
      const dialog = [...document.querySelectorAll('[aria-modal="true"]')].pop();
      if (!dialog) return;
      const items = [...dialog.querySelectorAll(FOCUSABLE)].filter((item) => item.getClientRects().length);
      if (!items.length) return;
      const first = items[0];
      const last = items.at(-1);
      const inside = dialog.contains(document.activeElement);
      const target = event.shiftKey ? (!inside || document.activeElement === first ? last : null) : (!inside || document.activeElement === last ? first : null);
      if (!target) return;
      event.preventDefault();
      target.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
