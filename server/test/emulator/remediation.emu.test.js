// Security fixes checked through the real application (index.js) against the emulators: real
// middleware order, real Firestore writes, real sign-in tokens. Fictional data only.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { assertEmulatorOnly, hosts } from "./emulatorEnv.js";

// Nothing from server/.env may reach this process: no mail, AI or messaging settings.
process.env.DOTENV_CONFIG_PATH = "no-such-env-file";
process.env.FUNCTIONS_EMULATOR = "true";
process.env.IDENTITY_ENCRYPTION_KEY = randomBytes(32).toString("base64");

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
await assertEmulatorOnly({ firestore, firebaseAuth });
const { app } = await import("../../index.js");
const { encryptIdentityNumbers, revertIdentityNumbers } = await import("../../scripts/encryptIdentityNumbers.mjs");

const PASSWORD = "Test-pass-12345";
let server;
let base;
let token;
const created = [];

const signIn = async (email) => {
  const response = await fetch(`http://${hosts.auth}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
  });
  return (await response.json()).idToken;
};

const person = async (id, role, extra = {}) => {
  const email = `${id.toLowerCase()}@example.test`;
  const user = await firebaseAuth.createUser({ email, password: PASSWORD });
  created.push(user.uid);
  await firestore.collection("employees").doc(id).set({ name: `Fictional ${id}`, email, role, status: "Active", uid: user.uid, ...extra });
  return email;
};

const call = async (method, path, { body, auth = token } = {}) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, json, text, headers: response.headers };
};

const wipe = () => fetch(`http://${hosts.firestore}/emulator/v1/projects/demo-hrms-test/databases/(default)/documents`, { method: "DELETE" });
const all = async (name) => (await firestore.collection(name).get()).docs.map((document) => ({ id: document.id, ...document.data() }));

before(async () => {
  await wipe();
  token = await signIn(await person("SECHR1", "HR"));
  await person("SECEMP1", "Employee");
  await person("SECEMP2", "Employee");
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await Promise.all(created.map((uid) => firebaseAuth.deleteUser(uid).catch(() => {})));
  await wipe();
});

test("I-12 and F-22: error and unknown responses carry HSTS and answer in JSON", async () => {
  for (const [path, status] of [["/api/users/all", 401], ["/api/does-not-exist", 404], ["/api/health", 200]]) {
    const reply = await call("GET", path, { auth: null });
    assert.equal(reply.status, status, path);
    assert.match(reply.headers.get("strict-transport-security") || "", /max-age=31536000/, path);
    assert.ok(reply.json, `${path} answers in JSON`);
  }
  const broken = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" });
  assert.equal(broken.status, 400);
  assert.ok(!(await broken.text()).includes("at "), "no stack trace");
});

test("a request without a JSON body is refused cleanly, not with a server error", async () => {
  for (const path of ["/api/expenses", "/api/users/SECEMP1/documents", "/api/users/SECEMP1/identity"]) {
    const reply = await call("POST", path);
    assert.ok(reply.status >= 400 && reply.status < 500, `${path} answered ${reply.status}`);
  }
});

test("an unknown payslip link answers in plain text, not as a web page", async () => {
  const reply = await call("GET", "/api/payslips/unknown-token", { auth: null });
  assert.equal(reply.status, 404);
  assert.match(reply.headers.get("content-type") || "", /^text\/plain/);
});

test("F-14: sign-in requests accept only a small body", async () => {
  const reply = await call("POST", "/api/auth/login", { auth: null, body: { idToken: "x".repeat(100_000) } });
  assert.equal(reply.status, 413);
});

test("F-07 and F-18: identity numbers are encrypted in Firestore and bound to their employee", async () => {
  const number = "199012345678";
  const added = await call("POST", "/api/users/SECEMP1/identity", { body: { type: "LK", fullNumber: number } });
  assert.equal(added.status, 201, added.text);
  const docId = added.json.data.id;
  const stored = (await all("employeeIdentityDocs")).find((row) => row.id === docId);
  assert.ok(stored._fullNumber.startsWith("enc:v1:") && !JSON.stringify(stored).includes(number));
  const revealed = await call("GET", `/api/users/SECEMP1/identity/${docId}/full`);
  assert.equal(revealed.json.data.fullNumber, number);
  for (const [method, path, body] of [
    ["GET", `/api/users/SECEMP2/identity/${docId}/full`], ["GET", `/api/users/SECEMP2/identity/${docId}/download`],
    ["PATCH", `/api/users/SECEMP2/identity/${docId}/verify`, { verificationStatus: "Verified" }], ["DELETE", `/api/users/SECEMP2/identity/${docId}`],
  ]) {
    assert.equal((await call(method, path, { body })).status, 404, `${method} ${path}`);
  }
  const logs = JSON.stringify([...(await all("employeeAuditLog")), ...(await all("adminAuditLog"))]);
  assert.ok(logs.includes("IDENTITY_NUMBER_REVEALED") && !logs.includes(number));
});

test("F-07: the migration encrypts old plain-text numbers, and only when asked to", async () => {
  await firestore.collection("employeeIdentityDocs").doc("legacy1").set({ employeeId: "SECEMP2", type: "NIC", _fullNumber: "901234567V" });
  const dry = await encryptIdentityNumbers({ firestore });
  assert.equal(dry.toEncrypt, 1);
  assert.equal((await firestore.collection("employeeIdentityDocs").doc("legacy1").get()).data()._fullNumber, "901234567V");
  assert.equal((await encryptIdentityNumbers({ firestore, apply: true })).encrypted, 1);
  assert.ok((await firestore.collection("employeeIdentityDocs").doc("legacy1").get()).data()._fullNumber.startsWith("enc:v1:"));
  assert.equal((await call("GET", "/api/users/SECEMP2/identity/legacy1/full")).json.data.fullNumber, "901234567V");
  assert.ok((await revertIdentityNumbers({ firestore, apply: true })).decrypted >= 1, "rollback restores plain text");
  assert.equal((await firestore.collection("employeeIdentityDocs").doc("legacy1").get()).data()._fullNumber, "901234567V");
});

test("F-18: a personnel document is only reachable under its own employee", async () => {
  await firestore.collection("personnelDocuments").doc("pd1").set({ employeeId: "SECEMP1", title: "Offer", fileData: "data:application/pdf;base64,JVBERg==" });
  assert.equal((await call("GET", "/api/users/SECEMP2/documents/pd1/download")).status, 404);
  assert.equal((await call("DELETE", "/api/users/SECEMP2/documents/pd1")).status, 404);
  assert.equal((await call("GET", "/api/users/SECEMP1/documents/pd1/download")).status, 200);
  assert.equal((await firestore.collection("personnelDocuments").doc("pd1").get()).exists, true);
});

test("F-10 and F-21: approving without a comment is recorded, and drafts cannot be approved", async () => {
  const report = await call("POST", "/api/work-reports", { body: { employeeId: "SECEMP1", month: 3, year: 2026, summary: "March work" } });
  assert.equal(report.status, 201, report.text);
  const id = report.json.data.id;
  assert.equal((await call("PATCH", `/api/work-reports/${id}/review`, { body: { status: "Approved" } })).status, 400);
  assert.equal((await call("PATCH", `/api/work-reports/${id}/submit`)).status, 200);
  assert.equal((await call("PATCH", `/api/work-reports/${id}/review`, { body: { status: "Approved" } })).status, 200);
  const entry = (await all("employeeAuditLog")).find((row) => row.action === "WORK_REPORT_APPROVED");
  assert.ok(entry, "the approval is in the audit log");
  assert.equal(entry.details.reviewComments, null);
  const admin = (await all("adminAuditLog")).filter((row) => row.target?.id === id);
  assert.ok(admin.some((row) => row.decision?.status === "Approved" && row.actorUid), "who approved is recorded");
});

test("F-08: a limited HR account is refused outside its areas", async () => {
  const limited = await signIn(await person("SECHR2", "HR", { permissions: ["employees"] }));
  assert.equal((await call("GET", "/api/users/all", { auth: limited })).status, 200);
  for (const [method, path, body] of [
    ["GET", "/api/payroll?period=2026-03"], ["GET", "/api/expenses"], ["GET", "/api/users/SECEMP1/identity"],
    ["PATCH", "/api/users/SECEMP1/disable"], ["PUT", "/api/templates/company", {}], ["PATCH", "/api/users/SECHR1", { role: "Employee" }],
    ["PATCH", "/api/users/SECEMP1", { status: "Not Active" }], ["PUT", "/api/recruitment/reminders/settings", {}],
  ]) {
    const reply = await call(method, path, { auth: limited, body });
    assert.equal(reply.status, 403, `${method} ${path} ${reply.text}`);
    assert.equal(reply.json.code, "PERMISSION_REQUIRED", `${method} ${path}`);
  }
  assert.equal((await call("GET", "/api/payroll?period=2026-03")).status, 200, "a full HR account is unaffected");
});
