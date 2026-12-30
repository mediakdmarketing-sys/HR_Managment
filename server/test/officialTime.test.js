// New York as the official time zone: conversions, daylight saving, and independence from the
// time zone of the machine running the code. No database.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  OFFICIAL_TIME_ZONE, SRI_LANKA_TIME_ZONE, addDays, formatClockMinutes, isSundayDate, officialDateOf, officialToday, zonedInstants, zonedParts,
} from "../utils/officialTime.js";

const NY = OFFICIAL_TIME_ZONE;
const LK = SRI_LANKA_TIME_ZONE;
const iso = (instants) => instants.map((instant) => new Date(instant).toISOString());
const inNewYork = (instant) => { const { date, minutes } = zonedParts(instant, NY); return `${date} ${formatClockMinutes(minutes)}`; };
const inColombo = (instant) => { const { date, minutes } = zonedParts(instant, LK); return `${date} ${formatClockMinutes(minutes)}`; };

test("the official zone is the IANA New York zone, not a fixed offset", () => {
  assert.equal(NY, "America/New_York");
  // The same 8:00 AM New York shift start is a different UTC instant in winter and in summer.
  assert.deepEqual(iso(zonedInstants("2026-12-01", 8 * 60, NY)), ["2026-12-01T13:00:00.000Z"]);
  assert.deepEqual(iso(zonedInstants("2026-07-01", 8 * 60, NY)), ["2026-07-01T12:00:00.000Z"]);
});

test("Sri Lanka time converts to New York time and back, in winter and in summer", () => {
  const [winter] = zonedInstants("2026-12-01", 18 * 60 + 30, LK);
  assert.equal(inNewYork(winter), "2026-12-01 8:00 AM");
  const [summer] = zonedInstants("2026-07-01", 17 * 60 + 30, LK);
  assert.equal(inNewYork(summer), "2026-07-01 8:00 AM", "Sri Lanka has no daylight saving, so the gap to New York moves an hour");
  assert.equal(inColombo(winter), "2026-12-01 6:30 PM");
});

test("a Sri Lanka date can be a different New York date", () => {
  const [early] = zonedInstants("2026-12-02", 60, LK); // 1:00 AM on the 2nd in Sri Lanka
  assert.equal(inNewYork(early), "2026-12-01 2:30 PM");
  assert.equal(officialDateOf(early), "2026-12-01");
});

test("a time that does not exist when the clocks go forward has no instant", () => {
  assert.deepEqual(zonedInstants("2026-03-08", 2 * 60 + 30, NY), []);
  assert.equal(zonedInstants("2026-03-08", 3 * 60 + 30, NY).length, 1);
});

test("a time that happens twice when the clocks go back has two instants, which are not guessed between", () => {
  const instants = zonedInstants("2026-11-01", 60 + 30, NY);
  assert.deepEqual(iso(instants), ["2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z"]);
  assert.equal(zonedInstants("2026-11-01", 2 * 60 + 30, NY).length, 1);
});

test("the real time between two moments survives a clock change", () => {
  const [start] = zonedInstants("2026-03-07", 20 * 60, NY); // 8:00 PM Saturday
  const [end] = zonedInstants("2026-03-08", 5 * 60, NY); // 5:00 AM Sunday, after the hour that was skipped
  assert.equal((end - start) / 3600000, 8, "nine clock hours, but only eight really passed");
  const [back] = zonedInstants("2026-10-31", 20 * 60, NY);
  const [done] = zonedInstants("2026-11-01", 5 * 60, NY);
  assert.equal((done - back) / 3600000, 10, "the repeated hour really passed");
});

test("Sunday is decided by the date, and the official date by New York", () => {
  assert.equal(isSundayDate("2026-12-20"), true);
  assert.equal(isSundayDate("2026-12-21"), false);
  // 9:00 PM Saturday in New York is already Sunday morning in Sri Lanka.
  const [instant] = zonedInstants("2026-12-05", 21 * 60, NY);
  assert.equal(officialDateOf(instant), "2026-12-05");
  assert.equal(zonedParts(instant, LK).date, "2026-12-06");
  assert.equal(officialToday(new Date("2026-12-06T02:00:00Z")), "2026-12-05", "still Saturday in New York");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(formatClockMinutes(0), "12:00 AM");
  assert.equal(formatClockMinutes(12 * 60), "12:00 PM");
});

test("results do not depend on the time zone of the machine", () => {
  const script = `
    import(${JSON.stringify(new URL("../utils/officialTime.js", import.meta.url).href)}).then((t) => {
      const [a] = t.zonedInstants("2026-12-01", 18 * 60 + 30, "Asia/Colombo");
      const [b] = t.zonedInstants("2026-03-08", 3 * 60 + 30, "America/New_York");
      console.log(JSON.stringify([new Date(a).toISOString(), new Date(b).toISOString(), t.officialToday(new Date("2026-12-06T02:00:00Z")), t.addDays("2026-02-28", 1)]));
    });`;
  const outputs = ["UTC", "Asia/Colombo", "Pacific/Auckland", "America/Los_Angeles"].map((TZ) => {
    const run = spawnSync(process.execPath, ["-e", script], { env: { ...process.env, TZ }, encoding: "utf8", cwd: fileURLToPath(new URL("..", import.meta.url)) });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  });
  assert.equal(new Set(outputs).size, 1, outputs.join(" | "));
  assert.deepEqual(JSON.parse(outputs[0]), ["2026-12-01T13:00:00.000Z", "2026-03-08T07:30:00.000Z", "2026-12-05", "2026-03-01"]);
});
