import assert from "node:assert/strict";
import test from "node:test";
import { chimeFor, isSoundEnabled, setSoundEnabled, soundable, unlockSound } from "../src/utils/notificationSound.js";

const memory = new Map();
let tones = 0;
// A stand-in for the browser's audio: held until "clicked", and it counts the notes started.
class FakeAudio {
  state = "suspended";
  currentTime = 0;
  destination = {};
  async resume() { this.state = "running"; }
  createOscillator() { return { frequency: {}, connect: (next) => next, start: () => { tones += 1; }, stop: () => {} }; }
  createGain() { return { gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: () => {} }; }
}
globalThis.window = { AudioContext: FakeAudio, localStorage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, String(value)) } };

const item = (id, type, createdAt, extra = {}) => ({ id, type, createdAt, isRead: false, ...extra });
const user = { userId: "hr-1" };
const notes = async (list, options = user) => { const before = tones; const result = await chimeFor(list, options); return [result, tones - before]; };

test("until the page is clicked nothing plays and nothing is marked as heard", async () => {
  const old = [item("a", "new_cv", "2026-01-05T10:00:00Z")];
  assert.deepEqual(await notes(old), ["blocked", 0]);
  assert.deepEqual(await notes(old), ["blocked", 0], "still waiting");
  await unlockSound();
  assert.deepEqual(await notes(old), ["played", 2], "an old unread notification chimes once the browser allows it");
  assert.deepEqual(await notes(old), ["nothing-new", 0]);
});

test("every kind of notification chimes, one chime for several arriving together, never twice", async () => {
  let list = [item("a", "new_cv", "2026-01-05T10:00:00Z")];
  for (const type of ["interview_scheduled", "interview_rescheduled", "interview_cancelled", "interview_reminder", "interview_invitation_failed", "leave_approved", "leave_rejected", "birthday_reminder", "something_new"]) {
    list = [item(type, type, "2026-12-04T10:00:00Z"), ...list];
    assert.deepEqual(await notes(list), ["played", 2], type);
    assert.deepEqual(await notes(list), ["nothing-new", 0], `${type} after a refresh or reconnect`);
  }
  const together = [item("x", "new_cv", "2026-12-04T11:00:00Z"), item("y", "leave_approved", "2025-03-01T00:00:00Z"), item("z", "interview_reminder", null), ...list];
  assert.deepEqual(await notes(together), ["played", 2]);
  assert.deepEqual(await notes([]), ["nothing-new", 0], "a failed or empty read forgets nothing");
  assert.deepEqual(await notes(together), ["nothing-new", 0]);
});

test("read notifications never chime; the same ID raised again later does; each person is separate", async () => {
  assert.deepEqual(await notes([item("r", "new_cv", "2026-12-04T12:00:00Z", { isRead: true })]), ["nothing-new", 0]);
  assert.deepEqual(await notes([item("a", "new_cv", "2026-12-05T00:00:00Z")]), ["played", 2]);
  assert.deepEqual(await notes([item("a", "new_cv", "2026-12-05T00:00:00Z")], { userId: "hr-2" }), ["played", 2]);
  assert.deepEqual(soundable([item("q", "new_cv", "", { isRead: true }), { isRead: false }]), []);
});

test("after a click made earlier on the page (signing in), no second click is asked for", async () => {
  const page = await import("../src/utils/notificationSound.js?after-sign-in");
  Object.defineProperty(globalThis, "navigator", { value: { userActivation: { hasBeenActive: true } }, configurable: true });
  const before = tones;
  assert.equal(await page.chimeFor([item("s1", "new_cv", "2026-12-07T00:00:00Z")], { userId: "hr-3" }), "played");
  assert.equal(tones - before, 2);
  Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
});

test("with sound off nothing plays, and turning it on does not replay what already arrived", async () => {
  assert.equal(isSoundEnabled(), true);
  setSoundEnabled(false);
  const arrived = [item("quiet", "new_cv", "2026-12-06T00:00:00Z")];
  assert.deepEqual(await notes(arrived), ["off", 0]);
  setSoundEnabled(true);
  assert.deepEqual(await notes(arrived), ["nothing-new", 0]);
});
