// A server started on a development machine must not reach the live Firebase project unless that
// is chosen on purpose; the emulators and hosted runtimes are always allowed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { assertFirebaseTargetAllowed, firebaseTarget, LIVE_FIREBASE_FLAG } from "../utils/runtimeEnvironment.js";

const NOTHING = {};

test("a plain local start (no emulator, no opt-in) is refused", () => {
  assert.equal(firebaseTarget(NOTHING, ["node", "index.js"]), "blocked");
  assert.throws(() => assertFirebaseTargetAllowed(NOTHING, ["node", "index.js"]), (error) => error.code === "LIVE_FIREBASE_BLOCKED" && /dev:isolated/.test(error.message));
});

test("a development environment file alone does not open the live project", () => {
  const env = { NODE_ENV: "development", FIREBASE_PROJECT_ID: "hrms-65efa", ALLOW_REAL_MESSAGES: "true", ENABLE_BACKGROUND_JOBS: "true" };
  assert.equal(firebaseTarget(env, ["node", "index.js"]), "blocked");
});

test("the Firebase emulators are always allowed", () => {
  assert.equal(assertFirebaseTargetAllowed({ FIRESTORE_EMULATOR_HOST: "127.0.0.1:8085" }, ["node", "index.js"]), "emulator");
});

test("the live project can be chosen only on purpose: the flag or the explicit variable", () => {
  assert.equal(assertFirebaseTargetAllowed(NOTHING, ["node", "index.js", LIVE_FIREBASE_FLAG]), "live-opted-in");
  assert.equal(assertFirebaseTargetAllowed({ ALLOW_LIVE_FIREBASE_LOCALLY: "true" }, ["node", "index.js"]), "live-opted-in");
  assert.equal(firebaseTarget({ ALLOW_LIVE_FIREBASE_LOCALLY: "false" }, ["node", "index.js"]), "blocked");
});

test("hosted runtimes are not affected", () => {
  for (const env of [{ K_SERVICE: "api" }, { FUNCTION_TARGET: "api" }, { NODE_ENV: "production" }, { RENDER: "true" }, { FUNCTIONS_EMULATOR: "true" }]) {
    assert.equal(firebaseTarget(env, ["node", "index.js"]), "hosted", JSON.stringify(env));
  }
});

test("the emulator wins over a leftover live flag", () => {
  assert.equal(firebaseTarget({ FIRESTORE_EMULATOR_HOST: "127.0.0.1:8085" }, ["node", "index.js", LIVE_FIREBASE_FLAG]), "emulator");
});
