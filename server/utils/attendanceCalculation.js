import { dateQuestionOf } from "./attendanceDateQuestion.js";
// The one working-hours rule for attendance, used for Daily and Monthly views alike.
//
// Monday to Saturday are working days and need 9 productive hours: the company's shift is 10 hours
// with a 1-hour break. Productive hours are Clock Out minus Clock In minus the break; when HR
// supplies Productivity and it agrees, HR's figure is used. 9 or more is a Full Day, less is Short
// by the difference (8 productive hours is 1 hour short). Hours above 9 earn nothing extra: no
// overtime or pay is derived here. Sunday is a holiday, so it has no result or shortfall. Nothing
// is assumed: missing or contradicting information is not calculated and is marked for HR review.
// HR's Status is never changed.
//
// Dates and Sunday are New York dates. A record placed in New York time (see attendanceTime.js)
// carries its Clock In and Clock Out as instants, so a shift that crosses midnight, or the day
// the clocks change, is measured as the real time between the two. Records saved before that have
// no time zone: they keep their original rule and version and are not reinterpreted.

// The rule for records saved without a time zone; unchanged so their results stay exactly as they were.
export const RULE_VERSION = "9h-productive-v3";
// The same 9-hour rule for records placed in New York time.
export const TIME_ZONE_RULE_VERSION = "9h-productive-nytz-v1";
export const REQUIRED_MINUTES = 9 * 60;
// Phase 3 works in whole seconds so a deduction never depends on hours rounded to two decimals.
export const REQUIRED_SECONDS = REQUIRED_MINUTES * 60;
/** Which calculation a record is held to: records with a time zone status use the time-zone rule. */
export const ruleVersionOf = (record) => (record?.timeZoneStatus ? TIME_ZONE_RULE_VERSION : RULE_VERSION);
// HR's Hours and Productivity values are rounded (and may be taken from seconds): about two
// minutes of slack when comparing them with the clock times.
const TOLERANCE_MINUTES = 1.8;

export const ATTENDANCE_STATUSES = ["Present", "Half day", "Absent", "Leave", "No clock out"];
const squash = (value) => String(value ?? "").toLowerCase().replace(/\s+/g, "");
const STATUS_BY_KEY = new Map(ATTENDANCE_STATUSES.map((status) => [squash(status), status]));

/** "half  DAY " -> "Half day"; anything else -> null. */
export const canonicalStatus = (value) => STATUS_BY_KEY.get(squash(value)) || null;

/** "13:21", "1:21 PM" or "1.21 PM" -> minutes after midnight; otherwise null. */
export const clockMinutes = (value) => {
  const text = String(value ?? "").trim();
  const match = /^(\d{1,2})([:.])([0-5]\d)(?:\s?(AM|PM))?$/i.exec(text);
  if (!match) return null;
  const [, rawHour, separator, minute, meridiem] = match;
  let hour = Number(rawHour);
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (meridiem.toUpperCase() === "PM" ? 12 : 0);
  } else if (hour > 23 || separator === ".") {
    return null;
  }
  return hour * 60 + Number(minute);
};

/** Decimal hours ("5.58"), "H:MM", "8h 30m", "45m" or "30s" -> minutes; otherwise null. */
export const durationMinutes = (value) => {
  const text = String(value ?? "").trim();
  let match = /^(\d+(?:\.\d+)?)$/.exec(text);
  if (match) return Number(match[1]) * 60;
  match = /^(\d{1,3}):([0-5]\d)$/.exec(text);
  if (match) return Number(match[1]) * 60 + Number(match[2]);
  match = /^(\d+)\s*h(?:\s*(\d+)\s*m)?$/i.exec(text);
  if (match) return Number(match[1]) * 60 + Number(match[2] || 0);
  match = /^(\d+)\s*m$/i.exec(text);
  if (match) return Number(match[1]);
  match = /^(\d+)\s*s$/i.exec(text);
  return match ? Number(match[1]) / 60 : null;
};

/**
 * The same values as durationMinutes, as whole seconds: { seconds, rounded } or null.
 * "H:MM", "8h 30m", "45m", "30s" and decimal hours convert exactly (decimal hours with up to two
 * decimals are always whole seconds). Anything finer than one second is rounded half up once and
 * reported as rounded, never silently dropped. No floating point is used.
 */
export const durationSeconds = (value) => {
  const text = String(value ?? "").trim();
  const whole = (seconds) => ({ seconds, rounded: false });
  let match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (match) {
    const fraction = match[2] || "";
    const numerator = BigInt(match[1] + fraction) * 3600n;
    const denominator = 10n ** BigInt(fraction.length);
    const seconds = (2n * numerator + denominator) / (2n * denominator);
    return { seconds: Number(seconds), rounded: numerator % denominator !== 0n };
  }
  match = /^(\d{1,3}):([0-5]\d)$/.exec(text);
  if (match) return whole(Number(match[1]) * 3600 + Number(match[2]) * 60);
  match = /^(\d+)\s*h(?:\s*(\d+)\s*m)?$/i.exec(text);
  if (match) return whole(Number(match[1]) * 3600 + Number(match[2] || 0) * 60);
  match = /^(\d+)\s*m$/i.exec(text);
  if (match) return whole(Number(match[1]) * 60);
  match = /^(\d+)\s*s$/i.exec(text);
  return match ? whole(Number(match[1])) : null;
};

/** Milliseconds -> whole seconds, half up; { seconds, rounded }. */
const secondsOfMilliseconds = (milliseconds) => ({
  seconds: Math.floor((milliseconds + 500) / 1000),
  rounded: milliseconds % 1000 !== 0,
});

const toHours = (minutes) => Math.round((minutes / 60) * 100 + 1e-7) / 100;

// `productive` and the break are in minutes. A holiday keeps its hours but has no shortfall.
const result = ({ productive = null, breakTime = null, note = "", review = [], holiday = false, ruleVersion = RULE_VERSION, exact = null }) => {
  const decided = productive !== null && !holiday;
  const full = decided && productive >= REQUIRED_MINUTES - 1e-6;
  // A Sunday keeps the time worked (like actualHours) but, being a holiday, has no shortfall.
  const seconds = productive !== null && exact ? exact.seconds : null;
  return {
    ruleVersion,
    actualHours: productive === null ? null : toHours(productive),
    shortfallHours: decided ? toHours(Math.max(0, REQUIRED_MINUTES - productive)) : null,
    breakHours: breakTime === null ? null : toHours(breakTime),
    result: !decided ? "not_calculated" : full ? "full_day" : "short",
    note,
    review,
    // Whole integer seconds. Productive time exists wherever actualHours does; a shortfall only where the day has a result.
    productiveSeconds: seconds,
    shortfallSeconds: decided && seconds !== null ? Math.max(0, REQUIRED_SECONDS - seconds) : null,
    requiredSeconds: REQUIRED_SECONDS,
    secondsRounded: seconds !== null && exact.rounded === true,
  };
};

const weekdayOf = (isoDate) => new Date(`${isoDate}T00:00:00Z`).getUTCDay();

const filled = (value) => String(value ?? "").trim() !== "";
const instantOf = (value) => {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? null : time;
};

export const ABSENT_CONFLICT_MESSAGE = "Attendance Conflict – Absent status with recorded working hours.";

/**
 * A day HR recorded as Absent that also has a Clock In or Clock Out is a conflict: null when there is
 * none, otherwise "unresolved" until HR confirms Absent for exactly these values ("confirmed_absent").
 * Confirming Worked changes the status, so the day stops being a conflict at all.
 */
export const absentConflictOf = (record = {}) => {
  if (canonicalStatus(record.attendanceStatus) !== "Absent") return null;
  if (!filled(record.clockIn) && !filled(record.clockOut)) return null;
  const review = record.conflictReview;
  const confirmed = review?.decision === "absent" && review.date === record.date
    && review.clockIn === (record.clockIn || "") && review.clockOut === (record.clockOut || "");
  return { state: confirmed ? "confirmed_absent" : "unresolved" };
};

/** Calculated values for one stored daily record. The record's own values are never changed. */
export const calculateAttendance = (record = {}) => {
  const ruleVersion = ruleVersionOf(record);
  const breakTime = durationMinutes(record.breakSource);
  const start = clockMinutes(record.clockIn);
  const end = clockMinutes(record.clockOut);
  const status = canonicalStatus(record.attendanceStatus) || String(record.attendanceStatus || "").trim();
  // `date` is the New York working date for a record with a time zone.
  const holiday = Boolean(record.date) && weekdayOf(record.date) === 0;
  const question = dateQuestionOf(record);
  const dateReview = question ? [`Date ${question.written} was read as ${question.readAs}, but could also be ${question.other}; HR to confirm`] : [];
  const zoneReview = record.timeZoneStatus === "unconfirmed"
    ? (Array.isArray(record.timeZoneReview) && record.timeZoneReview.length ? record.timeZoneReview : ["The time zone of these times was not confirmed. HR to confirm."])
    : [];
  const skip = (note, review = []) => result({ breakTime, note, review: [...dateReview, ...zoneReview, ...review], ruleVersion });

  const conflict = absentConflictOf(record);
  if (conflict) {
    const confirmed = conflict.state === "confirmed_absent";
    return skip(confirmed ? "Absent day (confirmed by HR)" : "Absent day", confirmed ? [] : [ABSENT_CONFLICT_MESSAGE]);
  }
  if (status === "Absent" || status === "Leave") {
    return skip(`${status} day`, start !== null || end !== null ? [`Clock times are recorded on a day marked ${status}`] : []);
  }
  // Records from the earlier monthly CSV carry hours only.
  if (record.recordType !== "dailyDetailed") return skip("Imported without clock times", ["Clock In and Clock Out are missing (older import)"]);
  if (status === "No clock out") {
    return skip("No clock out", [filled(record.clockOut) ? "Clock Out is filled in, but Status is No clock out" : "Clock Out is missing"]);
  }
  // Without a confirmed time zone the clock text cannot be turned into working time.
  if (record.timeZoneStatus === "unconfirmed") return skip("Time zone not confirmed");

  // A record placed in New York time is measured between its two instants, whatever calendar
  // dates they fall on. Others use the clock text on one date.
  const clockInAt = record.timeZoneStatus === "official" ? instantOf(record.clockInAt) : null;
  const clockOutAt = record.timeZoneStatus === "official" ? instantOf(record.clockOutAt) : null;
  const measured = clockInAt !== null && clockOutAt !== null;
  if (!measured) {
    const invalid = [["Clock In", record.clockIn, start], ["Clock Out", record.clockOut, end]].filter(([, raw, parsed]) => filled(raw) && parsed === null);
    if (invalid.length) return skip("Clock time is not valid", invalid.map(([name, raw]) => `${name} "${raw}" is not a valid time`));
    if (start === null || end === null) {
      const missing = start === null && end === null ? "Clock In and Clock Out are" : start === null ? "Clock In is" : "Clock Out is";
      return skip(`${missing} missing`, [`${missing} missing`]);
    }
  }
  const span = measured ? (clockOutAt - clockInAt) / 60000 : end - start;
  if (span <= 0) {
    return skip("Clock Out is not after Clock In", [measured ? "Clock Out is not after Clock In" : "Clock Out is not after Clock In. If this is an overnight shift, there is no approved rule for it yet"]);
  }
  if (breakTime === null) return skip("Break not recorded", ["Break is not recorded, so productive hours cannot be confirmed"]);
  if (breakTime > span) return skip("Break is longer than the day", ["Break is longer than the time between Clock In and Clock Out"]);

  const calculated = span - breakTime;
  const hours = durationMinutes(record.hoursSource);
  const reported = durationMinutes(record.productiveSource);
  const conflicts = [];
  // Hours is Clock In to Clock Out, before the break comes off.
  if (hours !== null && Math.abs(hours - span) > TOLERANCE_MINUTES) {
    conflicts.push(`Hours ${record.hoursSource} does not match Clock In to Clock Out (${toHours(span)} h)`);
  }
  if (reported !== null && Math.abs(reported - calculated) > TOLERANCE_MINUTES) {
    conflicts.push(`Productivity ${record.productiveSource} does not match Clock In to Clock Out less the break (${toHours(calculated)} h)`);
  }
  if (conflicts.length) return skip("Imported values conflict with the clock times", conflicts);

  // Clock Out earlier in the day than Clock In was read as the next day. With Hours given that
  // reading is checked above; without it nothing confirms it.
  const overnight = measured && record.clockOutNextDayInferred === true && !filled(record.hoursSource)
    ? ["Clock Out is earlier in the day than Clock In, so it was read as the next day. Hours is blank, so this could not be checked; HR to confirm"]
    : [];
  // The same figures in whole seconds: HR's Productivity when given, otherwise Clock Out less Clock In less the break.
  const reportedSeconds = durationSeconds(record.productiveSource);
  let exact;
  if (reportedSeconds) exact = reportedSeconds;
  else {
    const spanSeconds = measured ? secondsOfMilliseconds(clockOutAt - clockInAt) : { seconds: (end - start) * 60, rounded: false };
    const breakSeconds = durationSeconds(record.breakSource);
    exact = { seconds: Math.max(0, spanSeconds.seconds - breakSeconds.seconds), rounded: spanSeconds.rounded || breakSeconds.rounded };
  }
  return result({
    productive: reported ?? calculated, breakTime, holiday, ruleVersion, exact,
    note: holiday ? "Sunday is a holiday" : "", review: [...dateReview, ...overnight],
  });
};

/**
 * The exact time of a record as it stands, recomputed from its stored source fields, never stored
 * by this function. Records saved before whole seconds existed carry none; this gives them the same
 * values a new save would, without rewriting them.
 */
export const exactTimeOf = (record) => {
  const { productiveSeconds, shortfallSeconds, requiredSeconds, secondsRounded } = calculateAttendance(record);
  return { productiveSeconds, shortfallSeconds, requiredSeconds, secondsRounded };
};
