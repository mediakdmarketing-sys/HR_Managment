// "Mon, 14 Dec 2026" for a calendar date (YYYY-MM-DD), the same on every computer.
export const dayLabel = (date) => {
  const value = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(value.getTime()) ? "" : value.toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" });
};
