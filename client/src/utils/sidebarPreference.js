// Whether the desktop sidebar is collapsed to icons. Remembered in this browser only;
// storage can be unavailable (private mode, blocked site data), so every access is guarded.
export const SIDEBAR_COLLAPSED_KEY = "sidebar-collapsed";

const defaultStorage = () => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

// Below this width the full sidebar takes too much of the screen (about 40 % at 656 px, QA U-11), so with no
// saved choice it starts as icons only. A saved choice, either way, always wins.
export const NARROW_DESKTOP_PX = 1024;

export const readSidebarCollapsed = (storage = defaultStorage(), width = globalThis.innerWidth) => {
  try {
    const saved = storage?.getItem(SIDEBAR_COLLAPSED_KEY);
    if (saved === "1") return true;
    if (saved === "0") return false;
    return Number.isFinite(width) && width < NARROW_DESKTOP_PX;
  } catch {
    return false;
  }
};

export const writeSidebarCollapsed = (collapsed, storage = defaultStorage()) => {
  try {
    storage?.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    // The choice still applies for this visit.
  }
};
