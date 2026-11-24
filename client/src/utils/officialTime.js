// New York is the official time zone for attendance. These helpers only change how a saved moment
// is SHOWN. The moment itself (the stored instant), the status, the calculation and the working
// date never depend on which zone a screen displays.
export const OFFICIAL_TIME_ZONE = "America/New_York";
export const SRI_LANKA_TIME_ZONE = "Asia/Colombo";

export const DISPLAY_TIME_ZONES = [
  { id: OFFICIAL_TIME_ZONE, label: "New York time" },
  { id: SRI_LANKA_TIME_ZONE, label: "Sri Lanka time" },
];
// The zone a file was exported in. Nothing is assumed: "unknown" is the starting choice, and rows
// imported that way are saved flagged for HR review.
export const UNKNOWN_SOURCE_TIME_ZONE = "unknown";
export const SOURCE_TIME_ZONES = [
  { id: UNKNOWN_SOURCE_TIME_ZONE, label: "Not known (save flagged for HR review)" },
  ...DISPLAY_TIME_ZONES,
];

export const timeZoneLabel = (zone) => DISPLAY_TIME_ZONES.find((item) => item.id === zone)?.label || zone;
export const isDisplayTimeZone = (value) => DISPLAY_TIME_ZONES.some((item) => item.id === value);

const formatters = new Map();
const formatterFor = (zone, key, options) => {
  const id = `${zone}|${key}`;
  if (!formatters.has(id)) formatters.set(id, new Intl.DateTimeFormat("en-US", { timeZone: zone, ...options }));
  return formatters.get(id);
};

const partsOf = (instant, zone) =>
  Object.fromEntries(
    formatterFor(zone, "date", { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(instant)).map((part) => [part.type, part.value]),
  );

/** The calendar date (YYYY-MM-DD) an instant falls on in a zone. */
export const instantDate = (instant, zone = OFFICIAL_TIME_ZONE) => {
  const parts = partsOf(instant, zone);
  return `${parts.year}-${parts.month}-${parts.day}`;
};

// Some browsers put a narrow no-break space before AM/PM; the screens and the saved text use a plain space.
const NARROW_NO_BREAK_SPACE = String.fromCharCode(0x202f);

/** "5:30 PM" for an instant in a zone. */
export const instantClock = (instant, zone = OFFICIAL_TIME_ZONE) =>
  formatterFor(zone, "clock", { hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(instant)).replaceAll(NARROW_NO_BREAK_SPACE, " ");

/** Today's date in New York, whatever time zone the browser is set to. */
export const officialToday = (now = new Date()) => instantDate(now.getTime(), OFFICIAL_TIME_ZONE);

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDate = (date) => `${Number(date.slice(8))} ${SHORT_MONTHS[Number(date.slice(5, 7)) - 1]}`;

const time = (iso) => {
  const instant = typeof iso === "string" ? Date.parse(iso) : NaN;
  return Number.isNaN(instant) ? null : instant;
};

/**
 * How one record's Clock In and Clock Out are shown in `zone`.
 * Each is { text, note }: `note` is the date (for example "2 Dec") when, in that zone, the moment
 * falls on a different calendar date from the record's New York working date.
 * `placed` is false for a record with no confirmed zone: its times are shown as saved and cannot be converted.
 */
export const displayClockTimes = (record, zone = OFFICIAL_TIME_ZONE) => {
  const clockInAt = time(record?.clockInAt);
  const clockOutAt = time(record?.clockOutAt);
  const placed = record?.timeZoneStatus === "official";
  const show = (instant, saved) => {
    if (!placed || instant === null) return { text: saved || "—", note: "" };
    const date = instantDate(instant, zone);
    return { text: instantClock(instant, zone), note: date !== record.date ? shortDate(date) : "" };
  };
  return {
    clockIn: show(clockInAt, record?.clockIn),
    clockOut: show(clockOutAt, record?.clockOut),
    placed,
    status: record?.timeZoneStatus === "official" ? "placed" : record?.timeZoneStatus === "unconfirmed" ? "unconfirmed" : "not recorded",
  };
};

const wallMinutes = (instant, zone) => {
  const part = Object.fromEntries(
    formatterFor(zone, "wall", { hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(instant)).map((item) => [item.type, item.value]),
  );
  return Date.UTC(Number(part.year), Number(part.month) - 1, Number(part.day), Number(part.hour) % 24, Number(part.minute));
};
const offsetAt = (instant, zone) => wallMinutes(instant, zone) - Math.floor(instant / 60000) * 60000;

/** "2026-12-01T18:30": an instant as a zone's wall clock shows it, for date-and-time inputs. */
export const zonedInputValue = (instant, zone) => new Date(wallMinutes(instant, zone)).toISOString().slice(0, 16);

/**
 * The instant at which a zone's wall clock shows "YYYY-MM-DDTHH:mm", or null when there is no such
 * time (the hour skipped when clocks go forward). A time that happens twice gives the first one.
 */
export const zonedInstant = (value, zone) => {
  const wall = Date.parse(`${value.slice(0, 16)}:00Z`);
  if (Number.isNaN(wall)) return null;
  const found = [wall - 86400000, wall + 86400000]
    .map((probe) => wall - offsetAt(probe, zone))
    .filter((candidate) => offsetAt(candidate, zone) === wall - candidate);
  return found.length ? Math.min(...found) : null;
};
