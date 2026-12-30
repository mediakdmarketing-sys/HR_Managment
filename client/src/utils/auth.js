import { signOut } from "firebase/auth";
import { firebaseAuth } from "../config/firebase";

// Maximum length of a login session, regardless of activity.
export const SESSION_HOURS = Number(import.meta.env.VITE_SESSION_HOURS) || 12;

export const getUser = () => {
  const user = localStorage.getItem("user");

  return user ? JSON.parse(user) : null;
};

export const getRole = () => {
  const user = getUser();

  return user?.role;
};

export const startSession = (token, user) => {
  localStorage.setItem("token", token);
  localStorage.setItem("user", JSON.stringify(user));
  localStorage.setItem("sessionStartedAt", String(Date.now()));
};

export const isSessionExpired = () => {
  const startedAt = Number(localStorage.getItem("sessionStartedAt"));
  return !startedAt || Date.now() - startedAt > SESSION_HOURS * 3600000;
};

export const isLoggedIn = () =>
  Boolean(localStorage.getItem("token") && getUser()) && !isSessionExpired();

export const clearSession = async () => {
  localStorage.removeItem("token");
  localStorage.removeItem("user");
  localStorage.removeItem("sessionStartedAt");
  try {
    // Nothing kept for this tab may carry over to the next person who logs in: the HR assistant's
    // conversation, remembered filters, pages and drafts (QA S-4).
    sessionStorage.clear();
  } catch {
    // Storage may be unavailable; nothing to clear then.
  }
  try {
    await signOut(firebaseAuth);
  } catch {
    // Local session data is already cleared.
  }
};
