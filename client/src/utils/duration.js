// Working time as HR reads it: hours and minutes ("3 h 10 min"), with seconds only when there are
// some ("3 h 25 min 12 s"). The server's whole-second values are shown; decimal hours stay in the
// exports. Pure and without floating point: whole seconds in, text out.

/** Whole seconds -> "3 h 10 min"; a missing or invalid value -> "—". */
export const formatDuration = (seconds) => {
  if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 0) return "—";
  if (seconds === 0) return "0 min";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return [hours && `${hours} h`, minutes && `${minutes} min`, rest && `${rest} s`].filter(Boolean).join(" ");
};

/** Sums the whole-second values that exist; null when none exist. Seconds are added, never rounded hours. */
export const sumSeconds = (values) => {
  const present = values.filter((value) => typeof value === "number" && Number.isInteger(value));
  return present.length ? present.reduce((sum, value) => sum + value, 0) : null;
};
