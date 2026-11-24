// HR's review of a month's attendance, saved beside the payroll figures. It records what HR checked: how each short
// day is classified and the full and half day counts. It never changes an attendance record, and it never changes
// an amount: pay stays the verified hours worked.
export const SHORT_DAY_CLASSES = ["half_day", "short_day"];
const failure = (message) => Object.assign(new Error(message), { statusCode: 400 });

const count = (value, fallback, label) => {
  if (value === undefined || value === null || value === "") return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 31) throw failure(`${label} must be a whole number from 0 to 31`);
  return number;
};

/**
 * `shortDates` and `fullDays` come from attendance, never from the browser. Returns what is stored, and
 * `countsChanged` when HR's counts differ from what attendance and the classifications give (a reason is then needed).
 */
export const cleanVerification = (input, { shortDates, fullDays, by, at }) => {
  if (!input || typeof input !== "object" || input.confirmed !== true) {
    throw failure("Confirm that you have checked the attendance for this month before saving.");
  }
  const classifications = {};
  for (const [date, value] of Object.entries(input.classifications || {})) {
    if (!shortDates.includes(date)) throw failure(`${date} is not a short day in the attendance records.`);
    if (!SHORT_DAY_CLASSES.includes(value)) throw failure(`Choose half day or short day for ${date}.`);
    classifications[date] = value;
  }
  const pending = shortDates.filter((date) => !classifications[date]);
  if (pending.length) throw failure(`Classify every short day first (${pending.join(", ")}).`);
  const autoHalfDays = Object.values(classifications).filter((value) => value === "half_day").length;
  const verifiedFull = count(input.fullDays, fullDays, "Full days");
  const verifiedHalf = count(input.halfDays, autoHalfDays, "Half days");
  return {
    stored: { classifications, fullDays: verifiedFull, halfDays: verifiedHalf, autoFullDays: fullDays, autoShortDays: shortDates.length, confirmedBy: by, confirmedAt: at },
    countsChanged: verifiedFull !== fullDays || verifiedHalf !== autoHalfDays,
  };
};
