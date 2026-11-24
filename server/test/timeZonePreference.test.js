import assert from "node:assert/strict";
import test from "node:test";
import { TIME_ZONE_PREFERENCE_FIELD, timeZonePreferenceOf } from "../utils/timeZonePreference.js";

test("a user's own choice is used, and New York when there is none or it is not one of the two", () => {
  const zoneOf = (value) => timeZonePreferenceOf({ [TIME_ZONE_PREFERENCE_FIELD]: value });
  assert.equal(zoneOf("Asia/Colombo"), "Asia/Colombo");
  assert.equal(zoneOf("America/New_York"), "America/New_York");
  for (const value of [undefined, null, "", "Europe/Paris", "+05:30", 330, {}]) assert.equal(zoneOf(value), "America/New_York");
  assert.equal(timeZonePreferenceOf(undefined), "America/New_York");
});
