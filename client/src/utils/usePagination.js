// Page state for a list. `resetKey` is whatever filters and sorting produced the list: when it
// changes, the list starts again at page 1. With a `storageKey` the page and page size are kept
// for this tab, so coming Back to a list shows the same page.
import { useEffect, useState } from "react";
import { PAGE_SIZES, paginate } from "./pagination";

const read = (key) => {
  if (!key) return null;
  try { return JSON.parse(sessionStorage.getItem(`page:${key}`)); } catch { return null; }
};

export const usePagination = (items, { resetKey = "", storageKey = "", defaultSize = PAGE_SIZES[0] } = {}) => {
  const [state, setState] = useState(() => {
    const saved = read(storageKey);
    return saved && PAGE_SIZES.includes(saved.size) ? saved : { page: 1, size: defaultSize, resetKey };
  });
  // Adjusted during render (not in an effect), so a filtered list never shows a stale page.
  if (state.resetKey !== resetKey) setState({ page: 1, size: state.size, resetKey });
  useEffect(() => {
    if (!storageKey) return;
    try { sessionStorage.setItem(`page:${storageKey}`, JSON.stringify(state)); } catch { /* private window */ }
  }, [state, storageKey]);
  // While a list is still loading the saved page is kept; paginate() clamps what is shown.
  const view = paginate(items, state.resetKey === resetKey ? state.page : 1, state.size);
  return {
    ...view,
    setPage: (page) => setState({ page, size: state.size, resetKey }),
    setSize: (size) => setState({ page: 1, size, resetKey }),
  };
};
