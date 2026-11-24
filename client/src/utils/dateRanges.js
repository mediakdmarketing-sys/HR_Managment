import {
  endOfMonth,
  endOfYear,
  format,
  isSameDay,
  startOfMonth,
  startOfYear,
  subDays,
  subMonths,
} from "date-fns";
import { userNow } from "./userTime.js";

export const DATE_PRESETS = [
  ["This month", () => ({ from: startOfMonth(userNow()), to: endOfMonth(userNow()) })],
  ["Last month", () => ({ from: startOfMonth(subMonths(userNow(), 1)), to: endOfMonth(subMonths(userNow(), 1)) })],
  ["Last 30 days", () => ({ from: subDays(userNow(), 29), to: userNow() })],
  ["This year", () => ({ from: startOfYear(userNow()), to: endOfYear(userNow()) })],
  ["All time", () => ({ from: undefined, to: undefined })],
];

export const formatRange = (range) => {
  if (!range?.from) return "All time";
  const to = range.to || range.from;
  if (isSameDay(range.from, to)) return format(range.from, "MMM d, yyyy");
  return `${format(range.from, "MMM d, yyyy")} – ${format(to, "MMM d, yyyy")}`;
};
