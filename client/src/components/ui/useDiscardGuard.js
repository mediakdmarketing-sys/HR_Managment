// Popups must not throw away typed changes by accident. Anything changed inside the popup marks
// it as edited; closing it with Escape, the backdrop, the close button or a button marked
// data-dismiss (Cancel) then asks first. Closing after a successful save does not ask.
import { useCallback, useEffect, useRef } from "react";
import { confirmAction } from "../../utils/confirm";

export const DISCARD_QUESTION = "Discard your unsaved changes?";
const askToDiscard = () => confirmAction("Your changes have not been saved.", { title: DISCARD_QUESTION, confirmLabel: "Discard changes", cancelLabel: "Keep editing", tone: "danger" });

export const useDiscardGuard = (open, resetKey) => {
  const edited = useRef(false);
  useEffect(() => { edited.current = false; }, [open, resetKey]);
  /** Resolves true when it is fine to close: nothing typed, or HR chose to discard it. */
  const mayDiscard = useCallback(async () => {
    if (!edited.current) return true;
    if (!(await askToDiscard())) return false;
    edited.current = false;
    return true;
  }, []);
  const panelProps = {
    // Search boxes only filter what is shown, so typing in them is not an unsaved change.
    onChangeCapture: (event) => { if (event.target.type !== "search" && !event.target.dataset?.noGuard) edited.current = true; },
    onClickCapture: (event) => {
      const button = event.target.closest?.("[data-dismiss]");
      if (!button || !edited.current) return;
      // Hold the click while asking, then press the button again once HR has agreed.
      event.preventDefault();
      event.stopPropagation();
      mayDiscard().then((discard) => { if (discard) button.click(); });
    },
  };
  return { mayDiscard, panelProps };
};
