// The company's official working time zone and the conversions around it.
//
// New York time (IANA "America/New_York", daylight saving included) decides which working day a
// shift belongs to, which day is a Sunday and which month a day is in. Sri Lanka time
// ("Asia/Colombo") is only a way to display or import times. Offsets are never hard-coded (no
// "GMT-4" or "GMT-5"): they come from the time zone database for each instant.
//
// A moment is an instant (milliseconds since 1970 UTC). Wall-clock text ("8:00 AM" on a date) is
// only meaningful together with its time zone, so conversions go instant <-> zone, never text <->
// text.

export const OFFICIAL_TIME_ZONE = "America/New_York";
export const SRI_LANKA_TIME_ZONE = "Asia/Colombo";
export const SUPPORTED_TIME_ZONES = Object.freeze([OFFICIAL_TIME_ZONE, SRI_LANKA_TIME_ZONE]);
export const TIME_ZONE_LABELS = Object.freeze({
  [OFFICIAL_TIME_ZONE]: "New York time",
  [SRI_LANKA_TIME_ZONE]: "Sri Lanka time",
});

const DAY_MS = 24 * 60 * 60 * 1000;
const formatters = new Map();
const formatterFor = (timeZone) => {
  if (!formatters.has(timeZone)) {
    formatters.set(
      timeZone,
      new Intl.DateTimeFormat("en-US", {
        timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
      }),
    );
  }
  return formatters.get(timeZone);
};

const localFields = (instant, timeZone) => {
  const parts = Object.fromEntries(formatterFor(timeZone).formatToParts(new Date(instant)).map((part) => [part.type, part.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour) % 24, minute: Number(parts.minute), second: Number(parts.second) };
};

// Milliseconds to add to an instant to get that zone's wall-clock time (read as if it were UTC).
const offsetAt = (instant, timeZone) => {
  const fields = localFields(instant, timeZone);
  return Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute, fields.second) - Math.floor(instant / 1000) * 1000;
};

const pad = (value) => String(value).padStart(2, "0");

/** The calendar date, minutes after midnight and weekday (0 = Sunday) of an instant in a zone. */
export const zonedParts = (instant, timeZone = OFFICIAL_TIME_ZONE) => {
  const fields = localFields(instant, timeZone);
  const date = `${fields.year}-${pad(fields.month)}-${pad(fields.day)}`;
  return { date, minutes: fields.hour * 60 + fields.minute, weekday: new Date(`${date}T00:00:00Z`).getUTCDay() };
};

/**
 * The instants at which a zone's wall clock shows `minutes` after midnight on `date` (YYYY-MM-DD).
 * Normally one. None when the time does not exist (the hour skipped when clocks go forward) and
 * two when it happens twice (the hour repeated when clocks go back): callers must not pick.
 */
export const zonedInstants = (date, minutes, timeZone = OFFICIAL_TIME_ZONE) => {
  const [year, month, day] = date.split("-").map(Number);
  const wall = Date.UTC(year, month - 1, day, 0, minutes);
  const found = new Set();
  // Daylight-saving changes are months apart, so the offsets a day either side are the two that can apply.
  for (const probe of [wall - DAY_MS, wall + DAY_MS]) {
    const candidate = wall - offsetAt(probe, timeZone);
    if (offsetAt(candidate, timeZone) === wall - candidate) found.add(candidate);
  }
  return [...found].sort((left, right) => left - right);
};

export const addDays = (date, days) => {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
};

/** 0 = Sunday ... 6 = Saturday, for a calendar date. A date has the same weekday in every zone. */
export const weekdayOf = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const isSundayDate = (date) => weekdayOf(date) === 0;

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const shortWeekday = (date) => WEEKDAY_NAMES[weekdayOf(date)];

/** 480 -> "8:00 AM", 1050 -> "5:30 PM". */
export const formatClockMinutes = (minutes) => {
  const hour = Math.floor(minutes / 60) % 24;
  return `${hour % 12 || 12}:${pad(minutes % 60)} ${hour < 12 ? "AM" : "PM"}`;
};

/** The official (New York) calendar date of an instant. */
export const officialDateOf = (instant) => zonedParts(instant, OFFICIAL_TIME_ZONE).date;

/** Today's date in New York, whatever time zone this server or the user's browser is in. */
export const officialToday = (now = new Date()) => officialDateOf(now.getTime());

export const isSupportedTimeZone = (value) => SUPPORTED_TIME_ZONES.includes(value);
