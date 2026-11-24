import test from "node:test";
import assert from "node:assert/strict";
import { createFirebaseHrAuthenticator } from "../middleware/authMiddlewareFactory.js";
import { newPasswordProblem } from "../utils/firstPassword.js";

const call = async (record, originalUrl) => {
  const authenticate = createFirebaseHrAuthenticator({
    firebaseAuth: { verifyIdToken: async () => ({ uid: "u1", firebase: { sign_in_provider: "password" } }) },
    firestore: { collection: () => ({ where: () => ({ limit: () => ({ get: async () => ({ empty: false, docs: [{ id: "HR9", data: () => record }] }) }) }) }) },
    isActiveHrRecord: () => true,
  });
  const result = { passed: false };
  const res = { status(code) { result.status = code; return this; }, json(body) { result.body = body; return this; } };
  await authenticate({ headers: { authorization: "Bearer x" }, originalUrl }, res, () => { result.passed = true; });
  return result;
};

test("a temporary password opens only the password change", async () => {
  const record = { role: "HR", status: "Active", mustChangePassword: true };
  const refused = await call(record, "/api/users/all");
  assert.deepEqual([refused.passed, refused.status, refused.body.code], [false, 403, "PASSWORD_CHANGE_REQUIRED"]);
  for (const url of ["/api/auth/me", "/api/auth/first-password"]) assert.equal((await call(record, url)).passed, true, url);
  assert.equal((await call(record, "/api/users/all?x=/api/auth/me")).passed, false);
  assert.equal((await call({ role: "HR", status: "Active" }, "/api/users/all")).passed, true);
});

test("the new password must be long enough", () => {
  assert.ok(newPasswordProblem("short1"));
  assert.ok(newPasswordProblem("lettersonlyhere"));
  assert.equal(newPasswordProblem("Fictional-pass-2027"), "");
});
