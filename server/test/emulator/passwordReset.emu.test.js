// F-05 the whole reset workflow against the Authentication emulator: request, the emailed link,
// choosing a new password, and the old sessions ending. The mail itself is captured, not sent.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import { assertEmulatorOnly, hosts } from "./emulatorEnv.js";

process.env.DOTENV_CONFIG_PATH = "no-such-env-file";
process.env.APP_URL = "https://hrms.example.test";

const sent = [];
mock.module(new URL("../../services/mailService.js", import.meta.url).href, {
  namedExports: { isMailConfigured: () => true, scrubSmtpError: String, sendPasswordResetMail: async (mail) => { sent.push(mail); } },
});
const { firestore, firebaseAuth } = await import("../../config/firebase.js");
await assertEmulatorOnly({ firestore, firebaseAuth });
const { requestPasswordReset } = await import("../../controllers/passwordReset.controller.js");
const { createFirebaseHrAuthenticator } = await import("../../middleware/authMiddlewareFactory.js");
const { isActiveHrRecord } = await import("../../utils/employeeDirectory.js");

const EMAIL = "reset.hr@example.test";
let uid;
before(async () => {
  uid = (await firebaseAuth.createUser({ email: EMAIL, password: "Old-pass-12345" })).uid;
  await firestore.collection("employees").doc("RESET1").set({ uid, email: EMAIL, role: "HR", status: "Active" });
});
after(async () => {
  await firebaseAuth.deleteUser(uid).catch(() => {});
  await firestore.collection("employees").doc("RESET1").delete();
});

const rest = async (action, body) => {
  const response = await fetch(`http://${hosts.auth}/identitytoolkit.googleapis.com/v1/accounts:${action}?key=fake`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return { ok: response.ok, body: await response.json() };
};
const signIn = (password) => rest("signInWithPassword", { email: EMAIL, password, returnSecureToken: true });

// A request as it arrives on the live server, with an Origin chosen by whoever sent it.
const requestReset = async (email, origin, ip) => {
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
  process.env.K_SERVICE = "api";
  try { await requestPasswordReset({ body: { email }, ip, get: () => origin }, res); }
  finally { delete process.env.K_SERVICE; }
  return res;
};

const allowed = async (token) => {
  const authenticate = createFirebaseHrAuthenticator({ firebaseAuth, firestore, isActiveHrRecord });
  const res = { status() { return this; }, json() { return this; } };
  let passed = false;
  await authenticate({ headers: { authorization: `Bearer ${token}` } }, res, () => { passed = true; });
  return passed;
};

test("reset: the link goes to the app's own address and changes the password once", async () => {
  const oldSession = (await signIn("Old-pass-12345")).body.idToken;
  assert.equal(await allowed(oldSession), true);

  const reply = await requestReset(EMAIL, "https://attacker.example", "10.1.1.1");
  assert.deepEqual([reply.statusCode, reply.body], [200, { success: true }]);
  assert.equal(sent.length, 1);
  const link = new URL(sent[0].link);
  assert.equal(`${link.origin}${link.pathname}`, "https://hrms.example.test/reset-password");

  const oobCode = link.searchParams.get("oobCode");
  await new Promise((resolve) => setTimeout(resolve, 1100)); // revocation times are whole seconds
  assert.equal((await rest("resetPassword", { oobCode, newPassword: "New-pass-67890" })).ok, true);
  assert.equal((await rest("resetPassword", { oobCode, newPassword: "Other-pass-11111" })).ok, false, "a link works once");
  assert.equal((await signIn("Old-pass-12345")).ok, false);
  assert.equal((await signIn("New-pass-67890")).ok, true);
  assert.equal(await allowed(oldSession), false, "the session from before the reset has ended");
});

test("reset: an unknown address gets the same reply and no email", async () => {
  const count = sent.length;
  const reply = await requestReset("nobody@example.test", "https://hrms.example.test", "10.2.2.2");
  assert.deepEqual([reply.statusCode, reply.body], [200, { success: true }]);
  assert.equal(sent.length, count);
});

test("reset: repeated requests for one address are limited", async () => {
  const statuses = [];
  for (let i = 0; i < 4; i += 1) statuses.push((await requestReset("limited@example.test", undefined, `10.3.3.${i}`)).statusCode);
  assert.deepEqual(statuses, [200, 200, 200, 429]);
});
