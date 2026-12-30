// The scheduling rules on fixed dates. 2026-12-07 is a Monday.
import assert from "node:assert/strict";
import test from "node:test";
import { busyTimes, freeSlots, instantOf, isDateKey, isTimeZone, localPartsOf, planSlots, slotProblem, weekdayOf } from "../utils/interviewSlots.js";

const NOW = Date.parse("2026-12-03T04:00:00Z");
const at = (date, time) => { const [h, m] = time.split(":").map(Number); return new Date(instantOf(date, h * 60 + m)).toISOString(); };
const base = { blockedDates: [], busy: [], now: NOW };
const days = (starts) => starts.map((start) => localPartsOf(start).date);
const times = (starts) => starts.map((start) => { const { minutes } = localPartsOf(start); return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`; });

test("times are in the scheduling time zone whatever the server's zone", () => {
  assert.equal(at("2026-12-07", "19:00"), "2026-12-07T13:30:00.000Z");
  assert.deepEqual(localPartsOf(Date.parse("2026-12-07T19:00:00Z")), { date: "2026-12-08", minutes: 30 });
  assert.equal(new Date(instantOf("2026-07-06", 19 * 60, "Europe/London")).toISOString(), "2026-07-06T18:00:00.000Z");
  assert.equal(new Date(instantOf("2026-12-07", 19 * 60, "Europe/London")).toISOString(), "2026-12-07T19:00:00.000Z");
  assert.equal(weekdayOf("2026-12-07"), 1);
  assert.equal(isDateKey("2026-12-07"), true);
  for (const bad of ["2026-13-01", "2026-02-30", "07-12-2026", "", null]) assert.equal(isDateKey(bad), false, String(bad));
  assert.equal(isTimeZone("Asia/Colombo"), true);
  assert.equal(isTimeZone("Mars/Olympus"), false);
});

test("defaults: 15 minutes with a 10 minute gap, five a day, finishing by 9 PM", () => {
  assert.deepEqual(times(freeSlots({ ...base, date: "2026-12-07" })), ["19:00", "19:25", "19:50", "20:15", "20:40"]);
});

test("duration, gap, capacity and window change the slots", () => {
  assert.deepEqual(times(freeSlots({ ...base, date: "2026-12-07", durationMinutes: 20, gapMinutes: 0 })), ["19:00", "19:20", "19:40", "20:00", "20:20"]);
  assert.deepEqual(times(freeSlots({ ...base, date: "2026-12-07", gapMinutes: 30 })), ["19:00", "19:45", "20:30"]);
  assert.deepEqual(times(freeSlots({ ...base, date: "2026-12-07", dailyCapacity: 3 })), ["19:00", "19:25", "19:50"]);
  assert.deepEqual(times(freeSlots({ ...base, date: "2026-12-07", windowStart: 20 * 60, windowEnd: 20 * 60 + 40 })), ["20:00", "20:25"]);
});

test("Sundays, non-working days and unavailable dates get nothing", () => {
  assert.deepEqual(freeSlots({ ...base, date: "2026-12-06" }), []);
  assert.deepEqual(freeSlots({ ...base, date: "2026-12-07", workDays: [2, 3] }), []);
  assert.deepEqual(freeSlots({ ...base, date: "2026-12-07", blockedDates: [{ date: "2026-12-07", reason: "Holiday" }] }), []);
});

test("existing interviews are kept clear of, including the gap, and count towards the day", () => {
  const busy = busyTimes([
    { scheduledAt: at("2026-12-07", "19:10"), durationMinutes: 20, status: "Scheduled" },
    { scheduledAt: at("2026-12-07", "09:00"), durationMinutes: 30, status: "Completed" },
    { scheduledAt: at("2026-12-07", "20:00"), durationMinutes: 60, status: "Cancelled" },
  ]);
  assert.deepEqual(times(freeSlots({ ...base, busy, date: "2026-12-07" })), ["19:40", "20:05", "20:30"], "two already on the day leave room for three");
  // An older interview without a saved length blocks 45 minutes (plus the gap).
  const old = busyTimes([{ scheduledAt: at("2026-12-07", "19:00") }]);
  assert.equal(times(freeSlots({ ...base, busy: old, date: "2026-12-07" }))[0], "19:55");
});

test("candidates are spread evenly over the fewest days, skipping Sunday", () => {
  const plan = planSlots({ ...base, count: 7, startDate: "2026-12-05" });
  assert.equal(plan.unplaced, 0);
  assert.deepEqual(days(plan.starts), ["2026-12-05", "2026-12-05", "2026-12-05", "2026-12-05", "2026-12-07", "2026-12-07", "2026-12-07"]);
  assert.equal(new Set(plan.starts).size, 7);
});

test("past times are not offered, and what cannot be placed is counted, not forced", () => {
  const evening = Date.parse(at("2026-12-07", "19:30"));
  assert.ok(planSlots({ ...base, count: 2, startDate: "2026-12-01", now: evening }).starts.every((start) => start > evening));
  const full = planSlots({ ...base, count: 20, startDate: "2026-12-07", horizonDays: 2 });
  assert.deepEqual([full.starts.length, full.unplaced], [10, 10]);
});

test("a time given by HR is held to the same rules", () => {
  const check = (date, time, extra = {}) => slotProblem({ ...base, ...extra, scheduledAt: at(date, time) });
  assert.equal(check("2026-12-07", "20:45"), "");
  assert.match(check("2026-12-07", "20:50"), /between 7:00 PM and 9:00 PM/);
  assert.match(check("2026-12-07", "18:59"), /between 7:00 PM/);
  assert.match(check("2026-12-06", "19:00"), /Sundays/);
  assert.match(check("2026-12-01", "19:00"), /past/);
  assert.match(check("2026-12-07", "19:00", { blockedDates: [{ date: "2026-12-07", reason: "Poya" }] }), /unavailable \(Poya\)/);
  const busy = busyTimes([{ scheduledAt: at("2026-12-07", "19:00"), durationMinutes: 15, status: "Scheduled" }]);
  assert.match(check("2026-12-07", "19:10", { busy }), /overlaps/);
  assert.match(check("2026-12-07", "19:20", { busy }), /at least 10 minutes/);
  assert.equal(check("2026-12-07", "19:25", { busy }), "");
  assert.equal(check("2026-12-07", "19:15", { busy, gapMinutes: 0 }), "");
  assert.match(check("2026-12-07", "20:00", { busy, dailyCapacity: 1 }), /already has 1 interviews/);
  assert.match(slotProblem({ ...base, scheduledAt: "nonsense" }), /valid date/);
});
