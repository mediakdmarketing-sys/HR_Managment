import assert from "node:assert/strict";
import test from "node:test";
import { displaySkillGroups, experienceLine } from "../src/utils/skillGroups.js";

test("older analyses that listed spoken languages as programming languages are shown correctly", () => {
  const groups = displaySkillGroups({ languages: ["Sinhala", "Tamil", "Hindi", "Malayalam", "English (fluent)", "Python"], technical: ["React", "Tamil"] });
  assert.deepEqual(groups.programming, ["Python"]);
  assert.deepEqual(groups.spoken, ["Sinhala", "Tamil", "Hindi", "Malayalam", "English (fluent)"]);
  assert.deepEqual(groups.technical, ["React"]);
});

test("experience says how the number was found, or that it could not be", () => {
  assert.deepEqual(experienceLine({ totalYears: null, yearsBasis: "not_determinable", yearsNote: "n" }), { value: "Not determined", note: "n" });
  assert.equal(experienceLine({ totalYears: 1, yearsBasis: "stated", yearsNote: "Stated in the CV." }).value, "1 year");
  assert.match(experienceLine({ totalYears: 4 }).note, /not checked against the CV/);
  assert.equal(experienceLine({}), null);
});
