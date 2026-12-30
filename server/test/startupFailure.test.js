import assert from "node:assert/strict";
import test from "node:test";
import { startupFailureHint } from "../utils/runtimeEnvironment.js";

const KEY = "C:/Secrets/hrms-adminsdk-fictional.json";

test("a missing service-account key file is explained in plain words, without any key content", () => {
  const error = Object.assign(new Error(`The file at ${KEY} does not exist, or it is not a file. ENOENT`), { code: "ENOENT", path: KEY.replace(/\//g, "\\") });
  const hint = startupFailureHint(error, { GOOGLE_APPLICATION_CREDENTIALS: KEY });
  assert.match(hint, /service-account key file/);
  assert.match(hint, /nobody can sign in/);
  assert.ok(hint.includes(KEY));
});

test("other startup failures are left to the normal error output", () => {
  assert.equal(startupFailureHint(new Error("Quota exceeded"), { GOOGLE_APPLICATION_CREDENTIALS: KEY }), null);
  assert.equal(startupFailureHint(Object.assign(new Error("x"), { code: "ENOENT", path: "other.json" }), { GOOGLE_APPLICATION_CREDENTIALS: KEY }), null);
  assert.equal(startupFailureHint(Object.assign(new Error("x"), { code: "ENOENT", path: KEY }), {}), null);
});
