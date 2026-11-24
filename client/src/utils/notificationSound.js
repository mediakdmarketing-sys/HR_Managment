// A short, quiet chime for new notifications. It is generated in the browser (no audio file).
//
// A notification is new for this person on this device when it is unread and its ID (with its
// creation time) has not been handled here before, however long ago it was created. Handled ones
// are remembered across refreshes, reconnects and tabs, so each chimes once; several arriving
// together give one chime. A read notification never chimes.
//
// Browsers only allow sound after the person has clicked or typed on the page. Until then nothing
// is marked as handled, and the chime plays as soon as the page is used.

const SETTING = "hrms:notificationSound";
const HEARD = "hrms:soundedNotifications";
// Far more than the notification list ever returns, so nothing still listed is forgotten.
const KEEP = 3000;

const store = () => { try { return window.localStorage; } catch { return null; } };

export const isSoundEnabled = () => store()?.getItem(SETTING) !== "off";
export const setSoundEnabled = (on) => {
  try { store()?.setItem(SETTING, on ? "on" : "off"); } catch { /* private window: the choice lasts until the tab closes */ }
};

let context = null;
const audioContext = () => {
  if (context) return context;
  const Audio = window.AudioContext || window.webkitAudioContext;
  context = Audio ? new Audio() : null;
  return context;
};

/** "off" | "ready" | "needs-click" | "unsupported" */
export const soundStatus = () => {
  if (!isSoundEnabled()) return "off";
  if (!(window.AudioContext || window.webkitAudioContext)) return "unsupported";
  return context?.state === "running" ? "ready" : "needs-click";
};

/** Call from a click or key press: that is what lets the browser play sound later. */
export const unlockSound = async () => {
  const audio = audioContext();
  if (audio && audio.state !== "running") {
    try { await audio.resume(); } catch { /* still blocked */ }
  }
  return soundStatus();
};

const readyListeners = new Set();
/** Called after a click or key press once sound is allowed. Returns a function that stops it. */
export const onSoundReady = (listener) => {
  readyListeners.add(listener);
  return () => readyListeners.delete(listener);
};

let listening = false;
export const listenForFirstAction = () => {
  if (listening || typeof window === "undefined") return;
  listening = true;
  const unlock = async () => {
    if (isSoundEnabled() && (await unlockSound()) === "ready") for (const listener of readyListeners) listener();
  };
  for (const event of ["pointerdown", "keydown", "touchend"]) window.addEventListener(event, unlock, { passive: true });
};

/** Plays the chime. Returns "played", "off" or "blocked". */
export const playChime = async () => {
  if (!isSoundEnabled()) return "off";
  const audio = context;
  if (!audio) return "blocked";
  if (audio.state !== "running") {
    // A resume without a click can stay pending for ever in some browsers, so it is not awaited.
    audio.resume?.().catch?.(() => {});
    return "blocked";
  }
  const start = audio.currentTime;
  [[880, 0], [1174.66, 0.13]].forEach(([frequency, delay]) => {
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.type = "sine";
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, start + delay);
    volume.gain.exponentialRampToValueAtTime(0.07, start + delay + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + delay + 0.28);
    tone.connect(volume).connect(audio.destination);
    tone.start(start + delay);
    tone.stop(start + delay + 0.3);
  });
  return "played";
};

// The creation time is part of the key: the same ID raised again later counts as new.
const keyOf = (item) => `${item.id}@${item.createdAt || ""}`;

/** Unread notifications this device has not handled yet. */
export const soundable = (notifications, heard = new Set()) =>
  (notifications || []).filter((item) => item?.id && !item.isRead && !heard.has(keyOf(item)));

// Kept in memory too, so a browser that refuses storage does not chime on every refresh.
const inMemory = new Map();
const storageKey = (userId) => `${HEARD}:${userId || "unknown"}`;
const recall = (userId) => {
  let stored = [];
  try { stored = JSON.parse(store()?.getItem(storageKey(userId)) || "[]"); } catch { /* unreadable: start again */ }
  return new Set([...(Array.isArray(stored) ? stored : []), ...(inMemory.get(storageKey(userId)) || [])]);
};
const remember = (userId, heard, listed, fresh) => {
  // What is still listed moves to the end, so it is the last to be dropped.
  for (const item of listed) if (heard.delete(keyOf(item))) heard.add(keyOf(item));
  for (const item of fresh) heard.add(keyOf(item));
  const kept = [...heard].slice(-KEEP);
  inMemory.set(storageKey(userId), kept);
  try { store()?.setItem(storageKey(userId), JSON.stringify(kept)); } catch { /* memory only */ }
};

/**
 * Chimes once for whatever in the list is new. Returns "played", "blocked" (waiting for a click;
 * nothing is marked), "off" (marked, so turning sound on does not replay them) or "nothing-new".
 */
export const chimeFor = async (notifications, { userId } = {}) => {
  // Someone who has already clicked on this page (to sign in, say) need not click again. The wait is
  // capped because a browser that still refuses can leave the request unanswered.
  if (isSoundEnabled() && context?.state !== "running" && globalThis.navigator?.userActivation?.hasBeenActive) {
    await Promise.race([unlockSound(), new Promise((resolve) => setTimeout(resolve, 500))]);
  }
  const heard = recall(userId);
  const fresh = soundable(notifications, heard);
  if (!fresh.length) return "nothing-new";
  if (isSoundEnabled() && context?.state !== "running") {
    context?.resume?.()?.catch?.(() => {});
    return "blocked";
  }
  // Marked before playing, so another tab or the next refresh does not repeat it.
  remember(userId, heard, notifications, fresh);
  return playChime();
};
