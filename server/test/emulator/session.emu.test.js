// Session revocation and upload checks end to end against the Firebase EMULATORS: the real client
// SDK signs in, and the real routes, middleware and services run. Fictional accounts only.
//
// Note: the Admin SDK always checks revocation when it talks to the emulator, so this file proves
// behaviour; test/sessionRevocation.test.js proves the server asks for that check in production.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, beforeEach, test } from "node:test";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import express from "express";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth, storageBucket } = await import("../../config/firebase.js");
const { default: authRouter } = await import("../../routes/auth.route.js");
const { default: userRouter } = await import("../../routes/user.route.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../client/");
const clientRequire = createRequire(pathToFileURL(`${clientDir}${path.sep}`));
const { initializeApp, deleteApp } = clientRequire("firebase/app");
const { getAuth, connectAuthEmulator, signInWithEmailAndPassword, updatePassword, reauthenticateWithCredential, EmailAuthProvider } = clientRequire("firebase/auth");

const PASSWORD = "Test-pass-12345";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const apps = [];
let server;
let base;
let uid;

const device = async (password = PASSWORD) => {
  const app = initializeApp({ apiKey: "fake-api-key", projectId: EMULATOR_PROJECT, authDomain: `${EMULATOR_PROJECT}.firebaseapp.com` }, `device-${apps.length}`);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${hosts.auth}`, { disableWarnings: true });
  const { user } = await signInWithEmailAndPassword(auth, "hana@example.test", password);
  return { user, token: await user.getIdToken() };
};
const call = async (method, url, token, body) => {
  const reply = await fetch(base + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: reply.status, json: await reply.json().catch(() => null) };
};
const status = async (token) => (await call("GET", "/api/users/all", token)).status;
// Revocation times are whole seconds: leave one between signing in and ending the session.
const nextSecond = () => sleep(1100);

before(async () => {
  const app = express();
  app.use(express.json({ limit: "8mb" }));
  app.use("/api/auth", authRouter);
  app.use("/api/users", userRouter);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await Promise.all(apps.map((app) => deleteApp(app)));
  await new Promise((resolve) => server.close(resolve));
});
beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`http://${hosts.auth}/emulator/v1/projects/${EMULATOR_PROJECT}/accounts`, { method: "DELETE" });
  uid = (await firebaseAuth.createUser({ email: "hana@example.test", password: PASSWORD })).uid;
  await firestore.collection("employees").doc("HR1").set({ uid, name: "Hana", email: "hana@example.test", role: "HR", status: "Active", department: "Admin" });
});

test("sign out ends this and every other session at once; signing in again works", async () => {
  const laptop = await device();
  const phone = await device();
  assert.deepEqual([await status(laptop.token), await status(phone.token)], [200, 200]);
  await nextSecond();
  assert.equal((await call("POST", "/api/auth/logout", laptop.token, {})).status, 200);
  assert.deepEqual([await status(laptop.token), await status(phone.token)], [401, 401]);
  assert.equal((await call("POST", "/api/auth/login", null, { idToken: phone.token })).status, 401);
  assert.equal(await status((await device()).token), 200);
});

test("a disabled account is refused with its unexpired token", async () => {
  const { token } = await device();
  await firebaseAuth.updateUser(uid, { disabled: true });
  assert.equal(await status(token), 401);
});

test("an expired token is refused and an active session is not", async () => {
  const { token } = await device();
  const [header, payload, signature = ""] = token.split(".");
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  // The emulator issues unsigned tokens, so an expired one can be made by hand.
  const expired = [header, Buffer.from(JSON.stringify({ ...claims, iat: claims.iat - 7200, auth_time: claims.auth_time - 7200, exp: claims.exp - 7200 })).toString("base64url"), signature].join(".");
  assert.equal(await status(expired), 401);
  assert.equal(await status(token), 200);
});

test("changing the password ends other sessions and keeps the one that changed it", async () => {
  const mine = await device();
  const other = await device();
  await nextSecond();
  // The same steps as the app's Change password dialog.
  const next = "New-pass-67890";
  await updatePassword(mine.user, next);
  await reauthenticateWithCredential(mine.user, EmailAuthProvider.credential("hana@example.test", next));
  assert.equal(await status(await mine.user.getIdToken(true)), 200);
  assert.equal(await status(other.token), 401);
});

test("document upload stores a real PDF and refuses a web page, leaving nothing behind", async () => {
  const { token } = await device();
  const upload = (fileName, fileType, content) => call("POST", "/api/users/HR1/documents", token, { category: "Other HR Documents", title: fileName, fileName, fileType, fileData: `data:${fileType};base64,${Buffer.from(content).toString("base64")}` });
  const accepted = await upload("fictional.pdf", "application/pdf", "%PDF-1.4 fictional");
  assert.equal(accepted.status, 201, JSON.stringify(accepted.json));
  const [metadata] = await storageBucket.file(accepted.json.data.storagePath).getMetadata();
  assert.equal(metadata.contentType, "application/pdf");

  const refused = await upload("page.html", "text/html", "<html><script>1</script></html>");
  assert.equal(refused.status, 400);
  const [files] = await storageBucket.getFiles({ prefix: "employees/HR1/" });
  assert.equal(files.filter((file) => file.name.endsWith("page.html")).length, 0);
  assert.equal((await firestore.collection("personnelDocuments").get()).size, 1);
});
