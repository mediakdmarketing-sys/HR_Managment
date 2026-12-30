import assert from "node:assert/strict";
import { mock, test } from "node:test";

// The login handler must not pass the identity provider's error text (token details, project
// ids) on to the browser.
mock.module("../config/firebase.js", {
  namedExports: {
    firebaseAuth: { verifyIdToken: async () => { throw new Error("Firebase ID token has expired. Project hrms-65efa secret-detail"); } },
    firestore: { collection: () => ({ where() { return this; }, limit() { return this; }, get: async () => ({ empty: true, docs: [] }) }) },
  },
});
const { login } = await import("../controllers/auth.controller.js");

const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });

test("a rejected token gets a generic 401 with no provider details", async () => {
  const res = response();
  await login({ body: { idToken: "expired-token" } }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.success, false);
  assert.doesNotMatch(JSON.stringify(res.body), /hrms-65efa|secret-detail|expired/i);
});

test("a missing token is a plain 400", async () => {
  const res = response();
  await login({ body: {} }, res);
  assert.equal(res.statusCode, 400);
});

test("QA P-1: an active account that is not HR is told it has no access to the system", async () => {
  mock.reset();
  const record = { role: "Employee", status: "Active" };
  mock.module("../config/firebase.js", {
    namedExports: {
      firebaseAuth: { verifyIdToken: async () => ({ uid: "u1", firebase: { sign_in_provider: "password" }, email_verified: true }) },
      firestore: { collection: () => ({ where() { return this; }, limit() { return this; }, get: async () => ({ empty: false, docs: [{ id: "e1", data: () => record }] }) }) },
    },
  });
  const { login: freshLogin } = await import("../controllers/auth.controller.js?p1");
  const res = response();
  await freshLogin({ body: { idToken: "good-token" } }, res);
  assert.equal(res.statusCode, 403);
  assert.match(res.body.message, /does not have access to the HR system/);
  record.status = "Inactive";
  const inactive = response();
  await freshLogin({ body: { idToken: "good-token" } }, inactive);
  assert.equal(inactive.statusCode, 401);
  assert.equal(inactive.body.message, "User not found or inactive");
});

test("QA P-2: /auth/me tells the browser who the server says the person is, role included", async () => {
  const { me } = await import("../controllers/auth.controller.js");
  const res = response();
  me({ user: { id: "e1", name: "Helen HR", email: "helen@example.test", role: "HR", password: "never-sent", uid: "u" } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.user, { id: "e1", name: "Helen HR", email: "helen@example.test", role: "HR", timeZone: "America/New_York" });
});
