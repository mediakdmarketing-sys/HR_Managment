// The client's joining-date source rules: the same shared fixture the server runs, and a check that
// the rule table has not drifted from the server's copy. Fictional data only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { emptySource, sourceIsBlank, validateJoiningDateSource } from "../src/utils/joiningDateSource.js";

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
const fixture = JSON.parse(read("../../server/test/fixtures/joiningDateSource.cases.json"));

const expand = (source) => {
  if (!source || typeof source !== "object" || Array.isArray(source)) return source;
  const out = {};
  for (const [key, value] of Object.entries(source)) {
    if (key.endsWith("Repeat")) out[key.slice(0, -"Repeat".length)] = value[0].repeat(value[1]);
    else out[key] = value;
  }
  return out;
};

for (const item of fixture.cases) {
  test(`joining date source (client): ${item.name}`, () => {
    const checked = validateJoiningDateSource(expand(item.source), { mode: item.mode, today: fixture.today });
    assert.equal(checked.ok, item.ok, JSON.stringify(checked));
    if (!item.ok) assert.ok(checked.error.includes(item.error), `"${checked.error}" should include "${item.error}"`);
  });
}

test("the client rule table is identical to the server's, so they cannot drift", () => {
  const section = (text) => text.slice(text.indexOf("export const SOURCE_TYPES"), text.indexOf("const statusError") > 0 ? text.indexOf("const statusError") : text.indexOf("/** An empty source")).trim();
  assert.equal(section(read("../src/utils/joiningDateSource.js")), section(read("../../server/utils/joiningDateSource.js")));
});

test("an empty source is blank, and typing anything makes it not blank", () => {
  assert.equal(sourceIsBlank(emptySource()), true);
  assert.equal(sourceIsBlank(null), true);
  assert.equal(sourceIsBlank({ ...emptySource(), reference: " x " }), false);
  assert.equal(sourceIsBlank({ ...emptySource(), reason: "   " }), true);
});
