// The HR side of the attendance review: the short-day decisions, the verified counts and the confirmation.
import { useState } from "react";
import { countReviewDays, needsAttention } from "../../utils/attendanceReview";

export default function useAttendanceReview(days, saved) {
  const [classes, setClasses] = useState(() => saved?.classifications || {});
  // null follows the automatic figure.
  const [typedFull, setTypedFull] = useState(() => (saved && saved.fullDays !== saved.autoFullDays ? String(saved.fullDays) : null));
  const [typedHalf, setTypedHalf] = useState(() => (saved && saved.halfDays !== Object.values(saved.classifications || {}).filter((value) => value === "half_day").length ? String(saved.halfDays) : null));
  const [confirmed, setConfirmed] = useState(false);

  const counts = countReviewDays(days);
  const shortDays = days.filter((day) => day.type === "short");
  const pending = shortDays.filter((day) => !classes[day.date]).length;
  const halfDays = shortDays.filter((day) => classes[day.date] === "half_day").length;
  const fullValue = typedFull ?? String(counts.full);
  const halfValue = typedHalf ?? String(halfDays);
  const countsChanged = Number(fullValue) !== counts.full || Number(halfValue) !== halfDays;
  const valid = [fullValue, halfValue].every((value) => value !== "" && Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 31);
  // A later change to a decision or a count needs confirming again.
  const touch = (update) => (value) => { setConfirmed(false); update(value); };
  const status = confirmed && !pending ? "verified" : needsAttention(counts) ? "review" : "auto";

  return {
    days, counts, shortDays, classes, pending, halfDays, fullValue, halfValue, countsChanged, confirmed, status, valid,
    ready: confirmed && !pending && valid,
    setConfirmed,
    classify: (date, value) => touch(setClasses)((current) => ({ ...current, [date]: value })),
    setFull: touch(setTypedFull),
    setHalf: touch(setTypedHalf),
    useAutomatic: () => { setConfirmed(false); setTypedFull(null); setTypedHalf(null); },
    payload: () => ({
      confirmed,
      classifications: Object.fromEntries(shortDays.filter((day) => classes[day.date]).map((day) => [day.date, classes[day.date]])),
      fullDays: Number(fullValue),
      halfDays: Number(halfValue),
    }),
  };
}
