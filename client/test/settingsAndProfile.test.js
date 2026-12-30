import assert from "node:assert/strict";
import test from "node:test";
import { OLD_SETTINGS_IDS, findSettingsSection, settingsGroupsFor } from "../src/utils/settingsSections.js";
import { profileDraftOf, profileErrors } from "../src/utils/candidateProfile.js";

test("settings categories follow the role and each appears once", () => {
  const ids = settingsGroupsFor("HR").flatMap((group) => group.sections.map((section) => section.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, ["general", "security", "employees", "departments", "leave", "email", "automation", "interview-scheduling", "reminders", "ai"]);
  assert.deepEqual(settingsGroupsFor("Finance"), []);
  // The technical page is not listed, but its address still works for HR and nobody else.
  assert.equal(findSettingsSection("integrations", "HR").id, "integrations");
  assert.equal(findSettingsSection("integrations", "Employee"), null);
  for (const target of Object.values(OLD_SETTINGS_IDS)) assert.ok(!target || ids.includes(target), target);
  assert.deepEqual(settingsGroupsFor("Employee"), []);
  assert.equal(findSettingsSection("security", "Employee"), null);
  assert.equal(findSettingsSection("nope", "HR"), null);
});

test("a candidate edit needs a name and a sensible email", () => {
  assert.deepEqual(profileErrors(profileDraftOf({ name: "A", email: "a@example.test" })), {});
  assert.ok(profileErrors({ name: " ", email: "" }).name);
  assert.ok(profileErrors({ name: "A", email: "wrong" }).email);
});
