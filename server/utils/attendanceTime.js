// From the clock times as a file or form wrote them to the official record.
//
// A sheet carries only wall-clock text ("5:30 PM") for a date. That text means nothing without a
// time zone, so every row is placed in New York time (the official zone) from the time zone the
// sheet was exported in:
//   - the original text, date and zone are kept (`source`), so nothing about the import is lost;
//   - the moments are stored as instants (`clockInAt`, `clockOutAt`), which never change when a
//     screen shows them in another zone;
//   - `date` is the New York working day: the New York date of Clock In. A shift may end on a
//     later date, which is stored as `clockOutDate`; Clock Out is never assumed to share Clock
//     In's calendar date.
// When the zone is not known, or a time cannot be placed without guessing (a time that does not
// exist, or happens twice, when clocks change), nothing is converted. The row is saved as written,
// marked `timeZoneStatus: "unconfirmed"`, and left for HR to review.
import { clockMinutes } from "./attendanceCalculation.js";
import {
  OFFICIAL_TIME_ZONE, TIME_ZONE_LABELS, addDays, formatClockMinutes, isSupportedTimeZone, shortWeekday, zonedInstants, zonedParts,
} from "./officialTime.js";

export const TIME_ZONE_FIELDS = ["timeZone", "timeZoneStatus", "timeZoneReview", "clockInAt", "clockOutAt", "clockOutDate", "clockOutNextDayInferred"];

/** The zone a sheet says it was exported in: { zone } (null when unknown) or { error }. */
export const resolveSourceTimeZone = (value) => {
  const text = String(value ?? "").trim();
  if (!text || text.toLowerCase() === "unknown") return { zone: null };
  if (isSupportedTimeZone(text)) return { zone: text };
  return { error: `Time zone "${text}" is not supported. Use America/New_York or Asia/Colombo, or leave it unknown to flag the records for HR review.` };
};

const unconfirmed = (record, reason) => ({ ...record, timeZoneStatus: "unconfirmed", timeZoneReview: [reason] });

const placed = (date, minutes, zone, label) => {
  const instants = zonedInstants(date, minutes, zone);
  if (instants.length === 1) return { instant: instants[0] };
  const at = `${formatClockMinutes(minutes)} on ${date}`;
  return {
    problem: instants.length === 0
      ? `${label} ${at} does not exist in ${TIME_ZONE_LABELS[zone]} (the clocks change that day), so it was not converted. HR to confirm the time.`
      : `${label} ${at} happens twice in ${TIME_ZONE_LABELS[zone]} (the clocks change that day), so it was not converted. HR to confirm the time.`,
  };
};

/**
 * `record`: one validated daily record as written (its date and clock text are in `zone`).
 * `zone`: the zone those values are in, or null when that is not known.
 * Returns the record to save. Its calculation is made separately from these fields.
 */
export const normalizeAttendanceTimes = (record, zone) => {
  if (!zone) {
    return unconfirmed(record, "The time zone of these times was not confirmed, so the date and times were saved as written and not calculated. HR to confirm the time zone.");
  }
  const start = clockMinutes(record.clockIn);
  const end = clockMinutes(record.clockOut);
  const stamp = { timeZone: OFFICIAL_TIME_ZONE, timeZoneStatus: "official", sourceTimeZone: zone };
  // Nothing to convert (Absent, Leave): the date stays as written.
  if (start === null && end === null) return { ...record, ...stamp };
  if (start === null) {
    return unconfirmed(record, "Clock Out is filled in but Clock In is missing, so the day cannot be placed in New York time.");
  }

  const clockIn = placed(record.date, start, zone, "Clock In");
  if (clockIn.problem) return unconfirmed(record, clockIn.problem);
  const inParts = zonedParts(clockIn.instant, OFFICIAL_TIME_ZONE);

  // Clock Out is the next time after Clock In that shows this time on the clock. An earlier (or
  // equal) time of day is the next calendar day, in the zone the times were written in.
  let clockOut = null;
  let nextDay = false;
  if (end !== null) {
    nextDay = end < start;
    clockOut = placed(nextDay ? addDays(record.date, 1) : record.date, end, zone, "Clock Out");
    if (clockOut.problem) return unconfirmed(record, clockOut.problem);
  }
  const outParts = clockOut ? zonedParts(clockOut.instant, OFFICIAL_TIME_ZONE) : null;

  const written = zone === OFFICIAL_TIME_ZONE;
  const { dateSource, ...rest } = record;
  return {
    // New York sheets keep their text exactly as written. Other zones are shown in New York time,
    // with the original text kept under `source`.
    ...(written ? record : {
      ...rest,
      date: inParts.date,
      day: shortWeekday(inParts.date),
      clockIn: formatClockMinutes(inParts.minutes),
      clockOut: outParts ? formatClockMinutes(outParts.minutes) : record.clockOut,
    }),
    ...stamp,
    source: {
      timeZone: zone,
      date: record.date,
      day: record.day,
      clockIn: record.clockIn,
      clockOut: record.clockOut,
      ...(dateSource ? { dateSource } : {}),
    },
    clockInAt: new Date(clockIn.instant).toISOString(),
    ...(clockOut ? { clockOutAt: new Date(clockOut.instant).toISOString(), clockOutDate: outParts.date } : {}),
    clockOutNextDayInferred: nextDay,
  };
};

/** A short description of how a row was placed, for the import preview. */
export const describePlacement = (original, placedRecord) => {
  if (placedRecord.timeZoneStatus !== "official" || !placedRecord.source || placedRecord.sourceTimeZone === OFFICIAL_TIME_ZONE) return "";
  const times = (clockIn, clockOut) => [clockIn, clockOut].filter(Boolean).join(" to ");
  return `${TIME_ZONE_LABELS[placedRecord.sourceTimeZone]} ${original.date} ${times(original.clockIn, original.clockOut)} is ${placedRecord.date} ${times(placedRecord.clockIn, placedRecord.clockOut)} in New York time.`;
};
