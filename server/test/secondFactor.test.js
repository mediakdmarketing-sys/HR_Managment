// With REQUIRE_MFA=true only a sign-in that used a second step is accepted. Fake sign-in and
// database only.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createFirebaseHrAuthenticator } from "../middleware/authMiddlewareFactory.js";

const run = async (claims) => {
  const authenticate = createFirebaseHrAuthenticator({
    firebaseAuth: { verifyIdToken: async () => ({ uid: "u1", auth_time: 1, firebase: { sign_in_provider: "password", ...claims } }) },
    firestore: { collection: () => ({ where: () => ({ limit: () => ({ get: async () => ({ empty: false, docs: [{ id: "HR1", data: () => ({ role: "HR", status: "Active" }) }] }) }) }) }) },
    isActiveHrRecord: () => true,
  });
  const answer = { status: 200, body: null, passed: false };
  const res = { status(code) { answer.status = code; return this; }, json(body) { answer.body = body; return this; } };
  await authenticate({ headers: { authorization: "Bearer token" } }, res, () => { answer.passed = true; });
  return answer;
};
afterEach(() => { delete process.env.REQUIRE_MFA; });

test("without the setting a password sign-in is enough", async () => {
  assert.equal((await run()).passed, true);
});

test("with the setting a second step is required", async () => {
  process.env.REQUIRE_MFA = "true";
  const refused = await run();
  assert.equal(refused.passed, false);
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, "MFA_REQUIRED");
  assert.equal((await run({ sign_in_second_factor: "totp" })).passed, true);
});
