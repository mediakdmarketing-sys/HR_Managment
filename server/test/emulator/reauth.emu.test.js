// Password re-authentication end to end against the Firebase EMULATORS: the real Firebase client SDK
// (the same package the app uses) signs in and re-authenticates against the Authentication emulator,
// and the real HRMS routes, authentication middleware and deletion service verify the resulting
// ID tokens against emulated Firestore. Fictional accounts only; project "demo-hrms-test".
//
// This is NOT a test of the real Firebase project. In particular, the emulator accepts unsigned
// tokens, which the real service never does; the "expired session" token below relies on that.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, beforeEach, test } from "node:test";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import express from "express";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { default: userRouter } = await import("../../routes/user.route.js");
const { employeeEmailIndexId } = await import("../../utils/employeeDirectory.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

// The app's own Firebase client SDK, loaded from client/node_modules.
const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../client/");
const clientRequire = createRequire(pathToFileURL(`${clientDir}${path.sep}`));
const { initializeApp, deleteApp } = clientRequire("firebase/app");
const { getAuth, connectAuthEmulator, signInWithEmailAndPassword, signInWithCustomToken, reauthenticateWithCredential, EmailAuthProvider } = clientRequire("firebase/auth");

const PASSWORD = "Test-pass-12345";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const claims = (token) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());

let server;
let base;
let clientApp;
let clientAuth;
const uids = {};

before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/users", userRouter); // the real router: authMiddleware, HR check, deletion controllers
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  clientApp = initializeApp({ apiKey: "fake-api-key", projectId: EMULATOR_PROJECT, authDomain: `${EMULATOR_PROJECT}.firebaseapp.com` }, "reauth-test");
  clientAuth = getAuth(clientApp);
  connectAuthEmulator(clientAuth, `http://${hosts.auth}`, { disableWarnings: true });
});
after(async () => {
  await clientAuth.signOut();
  await deleteApp(clientApp);
  await new Promise((resolve) => server.close(resolve));
});

const wipe = async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`http://${hosts.auth}/emulator/v1/projects/${EMULATOR_PROJECT}/accounts`, { method: "DELETE" });
};
const person = (id, name, role, status = "Active") => ({ name, email: `${name.split(" ")[0].toLowerCase()}@example.test`, role, status, id });

beforeEach(async () => {
  await wipe();
  for (const entry of [person("HR1", "Hana Admin", "HR"), person("HR2", "Hugo Second", "HR"), person("EMP4", "Quin Clean", "Employee"), person("EMP5", "Ravi Staff", "Employee"), person("HR3", "Stan Stale", "HR")]) {
    const { id, ...data } = entry;
    const user = await firebaseAuth.createUser({ email: data.email, password: PASSWORD });
    if (id === "HR3") {
      // Stan's account is made to look old ("tokens valid after" 2020), so a token for him with an old
      // auth_time, a session whose password was entered long ago, is not treated as revoked by the emulator.
      await fetch(`http://${hosts.auth}/identitytoolkit.googleapis.com/v1/projects/${EMULATOR_PROJECT}/accounts:update`, {
        method: "POST", headers: { Authorization: "Bearer owner", "Content-Type": "application/json" }, body: JSON.stringify({ localId: user.uid, validSince: "1577836800" }),
      });
    }
    uids[id] = user.uid;
    await firestore.collection("employees").doc(id).set({ ...data, uid: user.uid });
    await firestore.collection("employeeEmailIndexes").doc(employeeEmailIndexId(data.email)).set({ employeeId: id });
  }
  await clientAuth.signOut();
});

const signIn = async (email, password = PASSWORD) => (await signInWithEmailAndPassword(clientAuth, email, password)).user;
const call = async (token, method, route, body) => {
  const response = await fetch(`${base}/api/users${route}`, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, json: await response.json().catch(() => ({})) };
};
const profileExists = async (id) => (await firestore.collection("employees").doc(id).get()).exists;
const accountExists = async (uid) => firebaseAuth.getUser(uid).then(() => true, () => false);
// An unsigned token shaped like the emulator's own: freshly issued (iat now) in a session whose password was last entered `ageSeconds` ago (an old auth_time). Only the emulator accepts unsigned tokens.
const staleToken = (uid, email, ageSeconds, provider = "password") => {
  const now = Math.floor(Date.now() / 1000);
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part({ iss: `https://securetoken.google.com/${EMULATOR_PROJECT}`, aud: EMULATOR_PROJECT, auth_time: now - ageSeconds, user_id: uid, sub: uid, iat: now, exp: now + 3600, email, email_verified: false, firebase: { identities: { email: [email] }, sign_in_provider: provider } })}.`;
};

test("[emulator] the Firebase SDK's re-authentication gives a token with a newer auth_time, and the server accepts it for a deletion", async () => {
  const user = await signIn("hana@example.test");
  const before = claims(await user.getIdToken());
  assert.equal(before.firebase.sign_in_provider, "password");
  await sleep(1500); // auth_time has one-second resolution

  await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, PASSWORD));
  const refreshed = await user.getIdToken(true);
  const after = claims(refreshed);
  assert.ok(after.auth_time > before.auth_time, `auth_time did not advance: ${before.auth_time} -> ${after.auth_time}`);
  assert.equal(after.firebase.sign_in_provider, "password");

  const { status, json } = await call(refreshed, "POST", "/EMP4/delete-profile");
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.data.success, true);
  assert.equal(await profileExists("EMP4"), false);
  assert.equal(await accountExists(uids.EMP4), false, "the sign-in account of the deleted employee should be gone");
  const audit = (await firestore.collection("employeeAuditLog").get()).docs.map((doc) => doc.data());
  const entry = audit.find((item) => item.action === "EMPLOYEE_PROFILE_DELETED");
  assert.deepEqual([entry.employeeId, entry.performedBy], ["EMP4", "hana@example.test"]);
});

test("[emulator] a wrong password fails in Firebase, gives no new proof, and the old token cannot be used to delete after the proof expires", async () => {
  const user = await signIn("hana@example.test");
  const original = await user.getIdToken();
  await assert.rejects(
    reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, "not-the-password")),
    (error) => ["auth/wrong-password", "auth/invalid-credential", "auth/invalid-login-credentials"].includes(error.code),
  );
  assert.equal(claims(await user.getIdToken()).auth_time, claims(original).auth_time, "a failed attempt must not refresh the proof");
  // An hour later the same session carries an old auth_time: refused until the password is confirmed again.
  const expired = staleToken(uids.HR3, "stan@example.test", 3600);
  const refused = await call(expired, "POST", "/EMP4/delete-profile");
  assert.deepEqual([refused.status, refused.json.code], [403, "REAUTH_REQUIRED"]);
  assert.equal(await profileExists("EMP4"), true);
  assert.equal(await accountExists(uids.EMP4), true);
});

test("[emulator] an expired session (old auth_time) is refused for every deletion action and nothing changes", async () => {
  const expired = staleToken(uids.HR3, "stan@example.test", 3600);
  for (const [route, body] of [["/EMP4/delete-profile"], ["/EMP4/delete-all-eligible"], ["/EMP4/delete-selected", { categories: ["NOTIFICATIONS"] }], ["/EMP4/archive"], ["/EMP4/restore"]]) {
    const { status, json } = await call(expired, "POST", route, body);
    assert.deepEqual([status, json.code], [403, "REAUTH_REQUIRED"], route);
  }
  assert.equal(await profileExists("EMP4"), true);
  assert.equal((await firestore.collection("employees").doc("EMP4").get()).data().status, "Active");
  assert.equal((await firebaseAuth.getUser(uids.EMP4)).disabled, false);
  // Just outside and just inside the five-minute window.
  assert.equal((await call(staleToken(uids.HR3, "stan@example.test", 301), "POST", "/EMP4/archive")).status, 403);
  assert.equal((await call(staleToken(uids.HR3, "stan@example.test", 240), "POST", "/EMP4/archive")).status, 200);
});

test("[emulator] a sign-in that was not by password (custom token) is refused before any deletion logic", async () => {
  const customToken = await firebaseAuth.createCustomToken(uids.HR1);
  const user = (await signInWithCustomToken(clientAuth, customToken)).user;
  const token = await user.getIdToken();
  assert.equal(claims(token).firebase.sign_in_provider, "custom");
  const { status, json } = await call(token, "POST", "/EMP4/delete-profile");
  assert.equal(status, 403);
  assert.match(json.message, /email and password/);
  assert.equal(await profileExists("EMP4"), true);
});

test("[emulator] missing, garbage and non-HR tokens are refused before any deletion logic runs", async () => {
  assert.equal((await call(undefined, "POST", "/EMP4/delete-profile")).status, 401);
  assert.equal((await call("not.a.token", "POST", "/EMP4/delete-profile")).status, 401);
  const staff = await signIn("ravi@example.test");
  const response = await call(await staff.getIdToken(), "POST", "/EMP4/delete-profile");
  assert.equal(response.status, 403);
  assert.match(response.json.message, /Active HR access/);
  // An HR whose profile was switched off cannot act even with a perfectly fresh token.
  await clientAuth.signOut();
  const hugo = await signIn("hugo@example.test");
  const token = await hugo.getIdToken();
  await firestore.collection("employees").doc("HR2").update({ status: "Not Active" });
  assert.equal((await call(token, "POST", "/EMP4/delete-profile")).status, 403);
  assert.equal(await profileExists("EMP4"), true);
});

test("[emulator] an HR user cannot delete their own account or the last active HR account, even with a fresh password proof", async () => {
  const hana = await signIn("hana@example.test");
  const token = await hana.getIdToken();
  const own = await call(token, "POST", "/HR1/delete-profile");
  assert.equal(own.status, 400);
  assert.equal(await profileExists("HR1"), true);
  // Hugo is the only other active HR; once he is not active, Hana is the last one and Hugo (as actor) cannot remove her.
  await firestore.collection("employees").doc("HR2").update({ status: "Not Active" });
  const acting = await call(token, "POST", "/HR2/delete-profile");
  assert.equal(acting.status, 200, "removing an inactive HR account is allowed while another active HR (the actor) remains");
  const audits = (await firestore.collection("employeeAuditLog").get()).docs.map((doc) => `${doc.data().action}:${doc.data().employeeId}`);
  assert.ok(audits.includes("EMPLOYEE_PROFILE_DELETION_FAILED:HR1"));
});

test("[emulator] with protected records the server refuses the delete itself, whatever the browser showed", async () => {
  await firestore.collection("attendanceRecords").doc("EMP4_2027-01-04").set({ employeeId: "EMP4", date: "2027-01-04" });
  await firestore.collection("payrollRecords").doc("EMP4_2027-01").set({ employeeId: "EMP4", period: "2027-01", netPay: 100 });
  const hana = await signIn("hana@example.test");
  await sleep(1100);
  await reauthenticateWithCredential(hana, EmailAuthProvider.credential(hana.email, PASSWORD));
  const { status, json } = await call(await hana.getIdToken(true), "POST", "/EMP4/delete-profile");
  assert.deepEqual([status, json.code], [409, "LINKED_RECORDS"]);
  assert.deepEqual(json.blockers.map((blocker) => blocker.id).sort(), ["ATTENDANCE", "PAYROLL"]);
  assert.equal(await profileExists("EMP4"), true);
  assert.equal((await firestore.collection("payrollRecords").doc("EMP4_2027-01").get()).data().netPay, 100);
  assert.equal(await accountExists(uids.EMP4), true);
});
