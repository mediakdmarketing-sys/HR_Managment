import assert from "node:assert/strict";
import { test } from "node:test";
import { LEAVE_TYPES, isCulturalLeave, normalizeLeavePolicyName } from "../utils/leavePolicy.js";

test("there are exactly two requestable leave types, and no balances", () => {
  assert.deepEqual(LEAVE_TYPES.map(({ id, name, paid }) => [id, name, paid]), [["personal", "Personal Leave", false], ["cultural", "Cultural holiday", true]]);
  assert.ok(LEAVE_TYPES.every((type) => !("days" in type) && !("carryForward" in type)));
});

test("names are compared ignoring case and extra spaces", () => {
  assert.equal(normalizeLeavePolicyName("  Personal   LEAVE "), "personal leave");
  assert.equal(isCulturalLeave(" cultural  Holiday "), true);
  assert.equal(isCulturalLeave("Personal Leave"), false);
});
