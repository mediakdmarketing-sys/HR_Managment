// useState that is remembered for this tab: a list's search and filters are still there after
// opening a record and coming Back.
import { useState } from "react";

export const useSessionState = (key, initial) => {
  const [value, setValue] = useState(() => {
    try {
      const saved = sessionStorage.getItem(`view:${key}`);
      return saved === null ? initial : JSON.parse(saved);
    } catch { return initial; }
  });
  const update = (next) => {
    setValue((current) => {
      const resolved = typeof next === "function" ? next(current) : next;
      try { sessionStorage.setItem(`view:${key}`, JSON.stringify(resolved)); } catch { /* private window */ }
      return resolved;
    });
  };
  return [value, update];
};
