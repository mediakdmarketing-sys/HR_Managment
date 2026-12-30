// The signed-in user's own time zone, and every way the screens turn a moment into a date or time.
//
// The choice is saved against the user's account on the server and kept with the signed-in user in
// this browser. It changes DISPLAY only: timestamps are stored in UTC, and attendance, leave and pay
// rules keep using the official New York calendar (utils/officialTime.js). Pages reached without an
// HR sign-in (leave portal, assessments, report upload) keep the visitor's own device time.
import { useSyncExternalStore } from "react";
import {
  DISPLAY_TIME_ZONES, OFFICIAL_TIME_ZONE, instantDate, isDisplayTimeZone, officialToday, timeZoneLabel, zonedInputValue, zonedInstant,
} from "./officialTime.js";

export { DISPLAY_TIME_ZONES, timeZoneLabel };

// Read directly, so that plain utility modules can use this without loading Firebase.
const getUser = () => {
  try { return JSON.parse(localStorage.getItem("user") || "null"); } catch { return null; }
};

/** The signed-in user's zone, or undefined (the device's own) when nobody is signed in. */
export const getUserZone = () => {
  const user = getUser();
  if (!user) return undefined;
  return isDisplayTimeZone(user.timeZone) ? user.timeZone : OFFICIAL_TIME_ZONE;
};

let version = 0;
const listeners = new Set();
const changed = () => { version += 1; listeners.forEach((listener) => listener()); };
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Keeps a zone with the signed-in user and redraws the app with it. */
export const applyUserZone = (zone) => {
  const user = getUser();
  if (!user || !isDisplayTimeZone(zone) || user.timeZone === zone) return;
  localStorage.setItem("user", JSON.stringify({ ...user, timeZone: zone }));
  changed();
};

// The same user changing the zone in another tab.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== "user") return;
    const zoneIn = (text) => { try { return JSON.parse(text || "null")?.timeZone; } catch { return undefined; } };
    if (zoneIn(event.oldValue) !== zoneIn(event.newValue)) changed();
  });
}

/** Changes on every change of zone: used as a key so that open pages redraw. */
export const useZoneVersion = () => useSyncExternalStore(subscribe, () => version);
export const useUserZone = () => useSyncExternalStore(subscribe, getUserZone);

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
// A date without a time (joining date, leave day) is that calendar date everywhere: never shifted.
const show = (method, value, options, locale) => {
  const dateOnly = typeof value === "string" && DATE_ONLY.test(value);
  const date = new Date(dateOnly ? `${value}T00:00:00Z` : value);
  return date[method](locale, { ...options, timeZone: dateOnly ? "UTC" : getUserZone() });
};
export const formatDateTime = (value, options, locale) => show("toLocaleString", value, options, locale);
export const formatDate = (value, options, locale) => show("toLocaleDateString", value, options, locale);
export const formatTime = (value, options, locale) => show("toLocaleTimeString", value, options, locale);

/** The calendar date (YYYY-MM-DD) a moment falls on for this user. */
export const userDateOf = (instant) => {
  const zone = getUserZone();
  return zone ? instantDate(new Date(instant).getTime(), zone) : officialToday(new Date(instant));
};
export const userToday = (now = new Date()) => userDateOf(now);
/** A local Date on this user's calendar day, for date pickers and year or month defaults. */
export const userNow = () => {
  const [year, month, day] = userToday().split("-").map(Number);
  return new Date(year, month - 1, day, 12);
};

/** The hour (0-23) on this user's clock. */
export const userHour = (now = new Date()) => Number(zonedInputValue(now.getTime(), getUserZone() || OFFICIAL_TIME_ZONE).slice(11, 13));

/** Value of a date-and-time input for a saved moment, on this user's clock. */
export const toInputValue = (value) => {
  const time = Date.parse(value || "");
  if (Number.isNaN(time)) return "";
  const zone = getUserZone();
  return zone ? zonedInputValue(time, zone) : zonedInputValue(time, Intl.DateTimeFormat().resolvedOptions().timeZone);
};
/** The saved moment (ISO) for what was typed in a date-and-time input on this user's clock, or null. */
export const fromInputValue = (value) => {
  if (!value) return null;
  const zone = getUserZone();
  const instant = zone ? zonedInstant(value, zone) : Date.parse(value);
  return instant === null || Number.isNaN(instant) ? null : new Date(instant).toISOString();
};
