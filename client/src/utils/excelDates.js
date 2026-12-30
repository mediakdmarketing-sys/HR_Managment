// An Excel date cell holds only a day number. If Excel read "01-12" month-first while the sheet was
// typed, the file says 12 January when 1 December was meant, and nothing in the file shows it. So
// whenever day and month could be the other way round, HR says which was meant before anything is
// imported. A Day column that fits only the stored date settles it without asking.

const realDate = (year, month, day) => {
  const text = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text ? "" : text;
};

export const weekdayOf = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short" });

/** The same date with day and month the other way round, or "" when that is not another real date. */
export const swappedDate = (iso) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
  if (!match || match[2] === match[3]) return "";
  return realDate(match[1], Number(match[3]), Number(match[2]));
};

const names = (day, iso) => String(day || "").trim().slice(0, 3).toLowerCase() === weekdayOf(iso).toLowerCase();

/** The question for one converted date cell, or null when there is nothing to ask. */
export const excelDateQuestion = (stored, day = "") => {
  const swapped = swappedDate(stored);
  if (!swapped || (names(day, stored) && !names(day, swapped))) return null;
  return { stored, swapped };
};
