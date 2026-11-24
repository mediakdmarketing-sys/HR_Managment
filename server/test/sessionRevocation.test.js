// Sessions end the moment an account is disabled, signed out or demoted, instead of when the
// one-hour token expires. Firebase is an in-memory fake here that behaves like the production
// service: the revocation check happens only when it is asked for. The same cases run against the
// Firebase Auth emulator in test/emulator/session.emu.test.js.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

process.env.NODE_ENV = "test";

const authError = (code) => Object.assign(new Error(`${code} secret-detail`), { code });
const nowSeconds = () => Math.floor(Date.now() / 1000);
const accounts = {};
const tokens = {};
const fake = { lookupFailure: null, revoked: [] };
const firebaseAuth = {
  async verifyIdToken(token, checkRevoked = false) {
    const claims = tokens[token];
    if (!claims) throw authError("auth/argument-error");
    if (claims.exp <= nowSeconds()) throw authError("auth/id-token-expired");
    if (checkRevoked) {
      if (fake.lookupFailure) throw authError(fake.lookupFailure);
      const account = await this.getUser(claims.uid);
      if (account.disabled) throw authError("auth/user-disabled");
      if (claims.auth_time * 1000 < Date.parse(account.tokensValidAfterTime)) throw authError("auth/id-token-revoked");
    }
    return { ...claims };
  },
  async getUser(uid) {
    if (!accounts[uid]) throw authError("auth/user-not-found");
    return { ...accounts[uid] };
  },
  async revokeRefreshTokens(uid) {
    if (fake.revokeFails) throw authError("auth/internal-error");
    fake.revoked.push(uid);
    accounts[uid].tokensValidAfterTime = new Date((nowSeconds() + 1) * 1000).toUTCString();
  },
};
const directory = createFakeFirestore({});
const proxy = new Proxy({}, { get: (_, name) => directory[name] });
mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firebaseAuth, firestore: proxy, storageBucket: null, admin: {} } });

const { createFirebaseHrAuthenticator } = await import("../middleware/authMiddlewareFactory.js");
const { isActiveHrRecord } = await import("../utils/employeeDirectory.js");
const { login, logout } = await import("../controllers/auth.controller.js");
const authenticate = createFirebaseHrAuthenticator({ firebaseAuth, firestore: proxy, isActiveHrRecord });

const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; }, clearCookie() {} });
const request = async (token) => {
  const req = { headers: { authorization: `Bearer ${token}` } };
  const res = response();
  let allowed = false;
  await authenticate(req, res, () => { allowed = true; });
  return { status: allowed ? 200 : res.statusCode, req, res };
};
const signIn = (uid, token, { lifetime = 3600 } = {}) => { tokens[token] = { uid, auth_time: nowSeconds(), exp: nowSeconds() + lifetime }; return token; };
const signOut = async (token) => { const res = response(); await logout({ headers: { authorization: `Bearer ${token}` } }, res); return res; };

beforeEach(() => {
  Object.assign(fake, { lookupFailure: null, revokeFails: false, revoked: [] });
  for (const uid of ["uid-hana", "uid-hugo"]) accounts[uid] = { uid, disabled: false, tokensValidAfterTime: new Date(0).toUTCString() };
  directory.put("employees", "HR1", { uid: "uid-hana", name: "Hana", role: "HR", status: "Active" });
  directory.put("employees", "HR2", { uid: "uid-hugo", name: "Hugo", role: "HR", status: "Active" });
});

test("an active HR session is accepted and stays accepted", async () => {
  const token = signIn("uid-hana", "t-active");
  assert.equal((await request(token)).status, 200);
  assert.equal((await request(token)).status, 200);
});

test("a disabled account is refused at once, with its unexpired token", async () => {
  const token = signIn("uid-hana", "t-disabled");
  accounts["uid-hana"].disabled = true;
  const { status, res } = await request(token);
  assert.equal(status, 401);
  assert.doesNotMatch(JSON.stringify(res.body), /secret-detail/);
  const loginResponse = response();
  await login({ body: { idToken: token } }, loginResponse);
  assert.equal(loginResponse.statusCode, 401);
});

test("signing out ends every session of that account and nobody else's", async () => {
  const laptop = signIn("uid-hana", "t-laptop");
  const phone = signIn("uid-hana", "t-phone");
  const other = signIn("uid-hugo", "t-hugo");
  assert.equal((await signOut(laptop)).statusCode, 200);
  assert.deepEqual(fake.revoked, ["uid-hana"]);
  assert.equal((await request(laptop)).status, 401);
  assert.equal((await request(phone)).status, 401);
  assert.equal((await request(other)).status, 200);
});

test("signing in again after signing out works", async () => {
  await signOut(signIn("uid-hana", "t-first"));
  tokens["t-second"] = { uid: "uid-hana", auth_time: nowSeconds() + 2, exp: nowSeconds() + 3600 };
  assert.equal((await request("t-second")).status, 200);
});

test("an expired token and a deleted account are refused", async () => {
  assert.equal((await request(signIn("uid-hana", "t-expired", { lifetime: -1 }))).status, 401);
  const token = signIn("uid-hana", "t-deleted");
  delete accounts["uid-hana"];
  assert.equal((await request(token)).status, 401);
});

test("a revoked, expired or forged token cannot be used to sign the account out again", async () => {
  const old = signIn("uid-hana", "t-old");
  await signOut(old);
  fake.revoked.length = 0;
  for (const token of [old, signIn("uid-hana", "t-gone", { lifetime: -1 }), "forged"]) {
    assert.equal((await signOut(token)).statusCode, 200);
  }
  const bare = response();
  await logout({ headers: {} }, bare);
  assert.equal(bare.statusCode, 200);
  assert.deepEqual(fake.revoked, []);
});

test("when the identity service cannot be reached nobody is signed out", async () => {
  const token = signIn("uid-hana", "t-outage");
  fake.lookupFailure = "app/network-error";
  assert.equal((await request(token)).status, 503);
  fake.lookupFailure = null;
  assert.equal((await request(token)).status, 200);
});

test("sign-out says so when the sessions could not be ended on the server", async () => {
  const token = signIn("uid-hana", "t-fail");
  fake.revokeFails = true;
  const original = console.error;
  console.error = () => {};
  try {
    const res = await signOut(token);
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.success, false);
  } finally { console.error = original; }
});

// ---- The live data stream stays open for hours, so it asks again before every send.
let server;
let base;
before(async () => {
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, { defaultExport: authenticate, namedExports: { verifyToken: authenticate } });
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore: createRecruitmentFirestoreService({ database: createFakeFirestore({}), bucket: null }) } });
  const { default: router } = await import("../routes/recruitment.route.js");
  const express = (await import("express")).default;
  const app = express();
  app.use("/api/recruitment", router);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));

const openStream = async (token) => {
  const reply = await fetch(`${base}/api/recruitment/data/recruitmentMessages/stream`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  const reader = reply.body.getReader();
  await reader.read(); // the first snapshot
  return reader;
};

for (const [label, end] of [
  ["signed out", () => signOut("t-stream")],
  ["disabled", () => { accounts["uid-hana"].disabled = true; }],
  ["no longer active HR", () => directory.put("employees", "HR1", { uid: "uid-hana", name: "Hana", role: "HR", status: "Not Active" })],
]) {
  test(`an open data stream is closed without further data once the user is ${label}`, async () => {
    signIn("uid-hana", "t-stream");
    const reader = await openStream("t-stream");
    await end();
    assert.equal((await reader.read()).done, true);
  });
}

test("an open stream of a valid session keeps sending after its token has expired", async () => {
  signIn("uid-hana", "t-long");
  const reader = await openStream("t-long");
  tokens["t-long"].exp = nowSeconds() - 1;
  const next = await reader.read();
  assert.equal(next.done, false);
  await reader.cancel();
});
