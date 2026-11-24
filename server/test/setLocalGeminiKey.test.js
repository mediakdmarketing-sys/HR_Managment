import assert from "node:assert/strict";
import test from "node:test";
import { keyProblem, withGeminiKey } from "../scripts/set-local-gemini-key.mjs";

const KEY = "fake-new-key-000000000000000000000000";

test("only the Gemini key and the safety switch change; every other line is kept", () => {
  const before = "FIREBASE_PROJECT_ID=p\r\n# comment\r\nGHL_TOKEN=t\r\nGEMINI_API_KEY=old\r\nGEMINI_API_KEY=older\r\n";
  const after = withGeminiKey(before, KEY);
  assert.equal(after, `FIREBASE_PROJECT_ID=p\r\n# comment\r\nGHL_TOKEN=t\r\nGEMINI_API_KEY=${KEY}\r\nAI_AUTO_ANALYSIS=false\r\n`);
  assert.ok(!after.includes("GROQ"), "Groq is not touched or added");
});

test("a missing line is added and an existing choice about automatic analysis is respected", () => {
  assert.equal(withGeminiKey("A=1\n", KEY), `A=1\nGEMINI_API_KEY=${KEY}\nAI_AUTO_ANALYSIS=false\n`);
  assert.match(withGeminiKey("AI_AUTO_ANALYSIS=true\n", KEY), /AI_AUTO_ANALYSIS=true/);
});

test("obviously wrong input is refused", () => {
  for (const bad of ["", "short", `${KEY} extra`, `"${KEY}"`, `GEMINI_API_KEY=${KEY}`]) assert.ok(keyProblem(bad), bad);
  assert.equal(keyProblem(KEY), null);
});

test("a key pasted several times, or another kind of credential, is refused without quoting it", () => {
  const single = `AQ.${"x".repeat(50)}`;
  assert.equal(keyProblem(single), null);
  assert.equal(keyProblem(`AIza${"y".repeat(35)}`), null);
  assert.match(keyProblem(single.repeat(9)), /contains a key 9 times/);
  for (const bad of [`ya29.${"a".repeat(60)}`, `GOCSPX-${"a".repeat(30)}`, `gsk_${"a".repeat(50)}`, "gen-lang-client-0000000000", "z".repeat(200)]) {
    const problem = keyProblem(bad);
    assert.ok(problem, bad.slice(0, 6));
    assert.ok(!problem.includes(bad), "the value is not repeated in the message");
  }
});
