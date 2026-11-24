import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

// A stand-in for the browser's storage: userTime reads the signed-in user from it.
const store = new Map();
globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: (key) => store.delete(key) };
const signIn = (timeZone, id = "u1") => store.set("user", JSON.stringify({ id, role: "HR", ...(timeZone ? { timeZone } : {}) }));

const { applyUserZone, formatDate, formatDateTime, fromInputValue, getUserZone, toInputValue, userDateOf, userHour, userToday } = await import("../src/utils/userTime.js");
const { officialToday } = await import("../src/utils/officialTime.js");
const LK = "Asia/Colombo";
const NY = "America/New_York";
beforeEach(() => store.clear());

test("nobody signed in means the device's own time; a signed-in user with no choice gets New York", () => {
  assert.equal(getUserZone(), undefined);
  signIn();
  assert.equal(getUserZone(), NY);
  signIn("Europe/Paris");
  assert.equal(getUserZone(), NY);
});

test("the same moment falls on each user's own calendar day, month and year", () => {
  const moment = "2026-12-31T19:00:00Z"; // 2:00 PM New York, 00:30 on 1 January in Sri Lanka
  signIn(LK);
  assert.equal(userDateOf(moment), "2027-01-01");
  assert.equal(userToday(new Date(moment)), "2027-01-01");
  assert.match(formatDateTime(moment, undefined, "en-US"), /1\/1\/2027, 12:30:00.AM/);
  signIn(NY);
  assert.equal(userDateOf(moment), "2026-12-31");
  assert.match(formatDateTime(moment, undefined, "en-US"), /12\/31\/2026, 2:00:00.PM/);
  // The official date used by pay and leave rules does not follow the choice.
  signIn(LK);
  assert.equal(officialToday(new Date(moment)), "2026-12-31");
});

test("11:30 PM New York and 12:30 AM Sri Lanka", () => {
  signIn(NY);
  assert.equal(userDateOf("2026-07-01T03:30:00Z"), "2026-06-30");
  assert.equal(userHour(new Date("2026-07-01T03:30:00Z")), 23);
  signIn(LK);
  assert.equal(userDateOf("2026-06-30T19:00:00Z"), "2026-07-01");
  assert.equal(userHour(new Date("2026-06-30T19:00:00Z")), 0);
});

test("New York daylight saving: the offset changes with the date, Sri Lanka's does not", () => {
  signIn(NY);
  assert.equal(toInputValue("2026-03-08T06:59:00Z"), "2026-03-08T01:59");
  assert.equal(toInputValue("2026-03-08T07:00:00Z"), "2026-03-08T03:00");
  assert.equal(toInputValue("2026-11-01T05:30:00Z"), "2026-11-01T01:30");
  assert.equal(toInputValue("2026-11-01T06:30:00Z"), "2026-11-01T01:30");
  assert.equal(fromInputValue("2026-03-07T09:00"), "2026-03-07T14:00:00.000Z");
  assert.equal(fromInputValue("2026-03-09T09:00"), "2026-03-09T13:00:00.000Z");
  assert.equal(fromInputValue("2026-03-08T02:30"), null, "a skipped time is refused, not moved");
  signIn(LK);
  assert.equal(fromInputValue("2026-03-07T09:00"), "2026-03-07T03:30:00.000Z");
  assert.equal(fromInputValue("2026-03-09T09:00"), "2026-03-09T03:30:00.000Z");
});

test("a typed date and time is saved as the moment on the user's clock, and reads back unchanged", () => {
  for (const zone of [LK, NY]) {
    signIn(zone);
    for (const typed of ["2026-12-01T18:30", "2027-01-01T00:15", "2026-07-01T23:45"]) assert.equal(toInputValue(fromInputValue(typed)), typed);
  }
});

test("dates without a time are never shifted by either zone", () => {
  for (const zone of [LK, NY]) {
    signIn(zone);
    assert.equal(formatDate("2026-01-01", { month: "short", day: "numeric", year: "numeric" }, "en-US"), "Jan 1, 2026");
    assert.equal(formatDate("2026-12-31", { month: "short", day: "numeric", year: "numeric" }, "en-US"), "Dec 31, 2026");
  }
});

test("changing the choice changes only the signed-in user's copy", () => {
  signIn(NY, "a");
  applyUserZone(LK);
  assert.deepEqual(JSON.parse(store.get("user")), { id: "a", role: "HR", timeZone: LK });
  applyUserZone("Europe/Paris");
  assert.equal(getUserZone(), LK);
  signIn(NY, "b");
  assert.equal(getUserZone(), NY);
});
