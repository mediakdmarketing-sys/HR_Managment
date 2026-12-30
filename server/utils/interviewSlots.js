// Automatic interview slots. HR configures them inside the approved policy:
//   Monday to Saturday, no earlier than 7:00 PM and no later than 9:00 PM, 15 or 20 minutes,
//   a gap between interviews, 3 to 5 candidates a day. Dates HR marks unavailable are skipped.
// The calendar is shared (the app keeps no separate interviewer calendars), so no interview may
// overlap another or sit closer to it than the gap, and every interview that is not cancelled
// counts towards its day. Pure functions: times in, times out.

export const SCHEDULING_RULES = Object.freeze({
  timeZone: "Asia/Colombo",
  workDays: [1, 2, 3, 4, 5, 6], // Monday (1) to Saturday (6)
  windowStart: 19 * 60, // also the earliest start HR may choose
  windowEnd: 21 * 60, // also the latest end HR may choose
  durations: [15, 20],
  capacities: [3, 4, 5],
  maxGap: 60,
});

export const DEFAULT_RULES = Object.freeze({
  workDays: SCHEDULING_RULES.workDays,
  windowStart: SCHEDULING_RULES.windowStart,
  windowEnd: SCHEDULING_RULES.windowEnd,
  timeZone: SCHEDULING_RULES.timeZone,
  durationMinutes: 15,
  gapMinutes: 10,
  dailyCapacity: 5,
});

// An older interview saved without a length is assumed to take the scheduler's usual 45 minutes.
export const ASSUMED_MINUTES = 45;
export const HORIZON_DAYS = 90;

const MINUTE = 60_000;
const DAY = 86_400_000;
const pad = (value) => String(value).padStart(2, "0");

export const isDateKey = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};

export const isTimeZone = (value) => {
  try { new Intl.DateTimeFormat("en-GB", { timeZone: String(value) }); return Boolean(value); } catch { return false; }
};

const formatters = new Map();
const wallClock = (instant, timeZone) => {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }));
  }
  const part = Object.fromEntries(formatters.get(timeZone).formatToParts(new Date(instant)).map((item) => [item.type, item.value]));
  return { date: `${part.year}-${part.month}-${part.day}`, minutes: Number(part.hour) * 60 + Number(part.minute) };
};
const dayStartUtc = (date) => Date.parse(`${date}T00:00:00Z`);
const offsetAt = (instant, timeZone) => {
  const clock = wallClock(instant, timeZone);
  return dayStartUtc(clock.date) + clock.minutes * MINUTE - Math.floor(instant / MINUTE) * MINUTE;
};

export const addDays = (date, days) => new Date(dayStartUtc(date) + days * DAY).toISOString().slice(0, 10);
export const weekdayOf = (date) => new Date(dayStartUtc(date)).getUTCDay();

/** The instant for a local date and minutes after midnight in the scheduling time zone. */
export const instantOf = (date, minutes, timeZone = SCHEDULING_RULES.timeZone) => {
  const wall = dayStartUtc(date) + minutes * MINUTE;
  const guess = wall - offsetAt(wall, timeZone);
  return wall - offsetAt(guess, timeZone);
};

/** The local date and minutes after midnight of an instant. */
export const localPartsOf = (instant, timeZone = SCHEDULING_RULES.timeZone) => wallClock(instant, timeZone);

export const timeText = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
export const minutesOfText = (text) => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(text || ""));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
export const clockLabel = (minutes) => {
  const hours = Math.floor(minutes / 60);
  return `${hours % 12 || 12}:${pad(minutes % 60)} ${hours < 12 ? "AM" : "PM"}`;
};

/** Every interview that still occupies time: anything with a valid time that is not cancelled. */
export const busyTimes = (interviews) => (interviews || [])
  .filter((item) => item.status !== "Cancelled")
  .map((item) => {
    const start = Date.parse(item.scheduledAt || item.interview_date || "");
    return { start, end: start + (Number(item.durationMinutes) || ASSUMED_MINUTES) * MINUTE };
  })
  .filter((item) => Number.isFinite(item.start));

// The first interview that [start, end) overlaps or comes closer to than the gap.
const clashWith = (busy, start, end, gap) => busy.find((item) => start < item.end + gap && end + gap > item.start);
const loadOf = (busy, date, timeZone) => busy.filter((item) => localPartsOf(item.start, timeZone).date === date).length;
const rulesOf = (options) => ({ ...DEFAULT_RULES, ...options });

export const dayProblem = (date, blockedDates = [], workDays = DEFAULT_RULES.workDays) => {
  if (weekdayOf(date) === 0) return "Interviews are not held on Sundays";
  if (!workDays.includes(weekdayOf(date))) return "That day of the week is not a working day for interviews";
  const blocked = blockedDates.find((item) => item.date === date);
  if (blocked) return `This date is marked unavailable${blocked.reason ? ` (${blocked.reason})` : ""}`;
  return "";
};

/** Why this slot cannot be used, or "" when it can. */
export const slotProblem = (options) => {
  const { scheduledAt, durationMinutes, gapMinutes, dailyCapacity, workDays, windowStart, windowEnd, timeZone, blockedDates = [], busy = [], now = Date.now() } = rulesOf(options);
  const start = Date.parse(scheduledAt);
  if (!Number.isFinite(start)) return "A valid date and time is required";
  if (start <= now) return "This time is in the past";
  const { date, minutes } = localPartsOf(start, timeZone);
  const day = dayProblem(date, blockedDates, workDays);
  if (day) return day;
  if (minutes < windowStart || minutes + durationMinutes > windowEnd) {
    return `Interviews must start and finish between ${clockLabel(windowStart)} and ${clockLabel(windowEnd)} (${timeZone})`;
  }
  const end = start + durationMinutes * MINUTE;
  if (clashWith(busy, start, end, 0)) return "This time overlaps another interview";
  if (clashWith(busy, start, end, gapMinutes * MINUTE)) return `Leave at least ${gapMinutes} minutes between interviews`;
  if (loadOf(busy, date, timeZone) >= dailyCapacity) return `That day already has ${dailyCapacity} interviews`;
  return "";
};

/** Free start times on one date, earliest first, leaving existing interviews untouched. */
export const freeSlots = (options) => {
  const { date, durationMinutes, gapMinutes, dailyCapacity, workDays, windowStart, windowEnd, timeZone, blockedDates = [], busy = [], now = Date.now() } = rulesOf(options);
  if (dayProblem(date, blockedDates, workDays)) return [];
  const room = dailyCapacity - loadOf(busy, date, timeZone);
  const slots = [];
  const length = durationMinutes * MINUTE;
  const gap = gapMinutes * MINUTE;
  const last = instantOf(date, windowEnd, timeZone);
  let start = instantOf(date, windowStart, timeZone);
  while (slots.length < room && start + length <= last) {
    const clash = clashWith(busy, start, start + length, gap);
    if (clash) { start = Math.ceil((clash.end + gap) / MINUTE) * MINUTE; continue; }
    if (start > now) slots.push(start);
    start += length + gap;
  }
  return slots;
};

/**
 * Places `count` interviews on the earliest days that can hold them all, then spreads them
 * evenly over those days (so 7 candidates with 5 a day become 4 and 3, not 5 and 2).
 * Returns the start instants in time order and how many could not be placed.
 */
export const planSlots = (options) => {
  const rules = rulesOf(options);
  const { count, startDate, busy = [], now = Date.now(), horizonDays = HORIZON_DAYS, timeZone } = rules;
  const today = localPartsOf(now, timeZone).date;
  const first = startDate && startDate > today ? startDate : today;
  const days = [];
  let room = 0;
  for (let offset = 0; offset < horizonDays && room < count; offset += 1) {
    const date = addDays(first, offset);
    const slots = freeSlots({ ...rules, date, busy, now });
    if (!slots.length) continue;
    days.push({ slots, existing: loadOf(busy, date, timeZone), taken: 0 });
    room += slots.length;
  }
  for (let placed = 0; placed < Math.min(count, room); placed += 1) {
    // The day with the fewest interviews so far that still has a free slot; earliest on a tie.
    const day = days.filter((item) => item.taken < item.slots.length)
      .reduce((best, item) => (item.existing + item.taken < best.existing + best.taken ? item : best));
    day.taken += 1;
  }
  const starts = days.flatMap((day) => day.slots.slice(0, day.taken)).sort((a, b) => a - b);
  return { starts, unplaced: Math.max(0, count - starts.length) };
};
