import assert from "node:assert/strict";
import test from "node:test";
import {
  readSidebarCollapsed,
  SIDEBAR_COLLAPSED_KEY,
  writeSidebarCollapsed,
} from "../src/utils/sidebarPreference.js";

const memoryStorage = () => {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
  };
};

test("sidebar starts expanded when nothing is stored", () => {
  assert.equal(readSidebarCollapsed(memoryStorage()), false);
});

test("collapsed choice round-trips through storage", () => {
  const storage = memoryStorage();
  writeSidebarCollapsed(true, storage);
  assert.equal(storage.getItem(SIDEBAR_COLLAPSED_KEY), "1");
  assert.equal(readSidebarCollapsed(storage), true);
  writeSidebarCollapsed(false, storage);
  assert.equal(readSidebarCollapsed(storage), false);
});

test("unexpected stored values read as expanded", () => {
  const storage = memoryStorage();
  storage.setItem(SIDEBAR_COLLAPSED_KEY, "true");
  assert.equal(readSidebarCollapsed(storage), false);
});

test("blocked or missing storage never throws", () => {
  const blocked = {
    getItem: () => { throw new Error("SecurityError"); },
    setItem: () => { throw new Error("QuotaExceededError"); },
  };
  assert.equal(readSidebarCollapsed(blocked), false);
  assert.doesNotThrow(() => writeSidebarCollapsed(true, blocked));
  assert.equal(readSidebarCollapsed(undefined), false);
  assert.doesNotThrow(() => writeSidebarCollapsed(true, undefined));
});

test("QA U-11: with no saved choice the sidebar starts as icons on a narrow desktop window; a saved choice wins", () => {
  assert.equal(readSidebarCollapsed(memoryStorage(), 656), true);
  assert.equal(readSidebarCollapsed(memoryStorage(), 1280), false);
  const saved = memoryStorage();
  writeSidebarCollapsed(false, saved);
  assert.equal(readSidebarCollapsed(saved, 656), false);
  writeSidebarCollapsed(true, saved);
  assert.equal(readSidebarCollapsed(saved, 1920), true);
});
