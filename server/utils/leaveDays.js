// Date expansion for leave (Phase 3A.4). Pure text-date arithmetic: no database, no balances, no classification.
// Which dates of a request are paid or unpaid is decided by Leave Terms (3B/3C), not here.
import { isSundayDate } from "./officialTime.js";

const REAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const toUtc = (text) => {
  if (!REAL_DATE.test(String(text || ""))) return null;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text ? date : null;
};

/** Every date from start to end, both included; [] for a missing, invalid or reversed range (never guessed). */
export const datesBetween = (start, end) => {
  const from = toUtc(start);
  const to = toUtc(end);
  if (!from || !to || to < from || (to - from) / 86400000 > 731) return [];
  const dates = [];
  for (const day = new Date(from); day <= to; day.setUTCDate(day.getUTCDate() + 1)) dates.push(day.toISOString().slice(0, 10));
  return dates;
};

/** The Monday-to-Saturday dates of a range: Sunday is not a working day. */
export const workingDatesBetween = (start, end) => datesBetween(start, end).filter((date) => !isSundayDate(date));
