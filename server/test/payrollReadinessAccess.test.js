// Access to GET /api/payroll/readiness through the REAL route file, with its real sign-in, role and permission checks on
// an in-memory database. Only the Firebase connection is replaced. Fictional people and figures only.
import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import express from "express";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const TOKENS = {
  "token-hr": "u-hr", "token-hr-all": "u-hr-all", "token-hr-nopayroll": "u-hr-nopayroll", "token-hr-nothing": "u-hr-nothing",
  "token-hr-inactive": "u-hr-inactive", "token-finance": "u-finance", "token-employee": "u-employee", "token-stranger": "u-none",
};
const staff = (uid, role, over = {}) => ({ uid, name: `Fictional ${uid}`, role, status: "Active", ...over });
const people = {
  S1: staff("u-hr-all", "HR"), S2: staff("u-hr", "HR", { permissions: ["payroll"] }), S3: staff("u-hr-nopayroll", "HR", { permissions: ["employees"] }),
  S4: staff("u-hr-nothing", "HR", { permissions: [] }), S5: staff("u-finance", "Finance"), S6: staff("u-employee", "Employee"),
  S7: staff("u-hr-inactive", "HR", { status: "Inactive", permissions: ["payroll"] }),
  EMP900: { name: "Nila Fictional", role: "Employee", status: "Active", joiningDate: "2026-12-01" },
};
const COLLECTIONS = ["employees", "salaryTerms", "salaryAuditLog", "salaryDocuments", "employmentContracts", "payrollRecords", "attendanceRecords"];

let database;
let server;
let base;
let router;

before(async () => {
  database = createFakeFirestore({ employees: people });
  const firestore = new Proxy({}, { get: (_, key) => database[key] });
  const firebaseAuth = {
    verifyIdToken: async (token) => {
      if (!TOKENS[token]) throw Object.assign(new Error("bad token"), { code: "auth/argument-error" });
      return { uid: TOKENS[token], auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: "password" } };
    },
  };
  mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore, firebaseAuth, storageBucket: {}, admin: {} } });
  ({ default: router } = await import("../routes/payroll.route.js"));
  const app = express();
  app.use(express.json());
  app.use("/api/payroll", router);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/payroll`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const call = async (token, path, method = "GET") => {
  const response = await fetch(`${base}${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, json, text };
};
const snapshot = () => JSON.stringify(COLLECTIONS.map((name) => [name, database.dump(name)]));

test("HR with the payroll permission (or every permission) gets the readiness answer, and nothing is written", async () => {
  const unchanged = snapshot();
  for (const token of ["token-hr", "token-hr-all"]) {
    const response = await call(token, "/readiness?period=2027-01");
    assert.equal(response.status, 200, response.text);
    const nila = response.json.data.employees.find((item) => item.id === "EMP900");
    assert.deepEqual([nila.state, nila.blockers.map((item) => item.code), nila.preview], ["needs_action", ["SALARY_MISSING"], null]);
  }
  assert.equal((await call("token-hr", "/readiness?period=nonsense")).status, 400);
  assert.equal((await call("token-hr", "/readiness")).status, 400);
  assert.equal(snapshot(), unchanged);
});

test("Finance, HR without the permission, a non-Active HR account, an employee and strangers are refused and learn nothing", async () => {
  const unchanged = snapshot();
  for (const token of ["token-finance", "token-hr-nopayroll", "token-hr-nothing", "token-hr-inactive", "token-employee", "token-stranger"]) {
    const response = await call(token, "/readiness?period=2027-01");
    assert.equal(response.status, 403, `${token}: ${response.status} ${response.text}`);
    assert.doesNotMatch(response.text, /Nila|SALARY|preview|blockers/i, token);
  }
  for (const token of [undefined, "forged"]) assert.equal((await call(token, "/readiness?period=2027-01")).status, 401);
  assert.equal(snapshot(), unchanged);
});

test("the readiness path has no write method", async () => {
  const layers = router.stack.filter((layer) => layer.route?.path === "/readiness");
  assert.equal(layers.length, 1);
  assert.deepEqual(Object.keys(layers[0].route.methods), ["get"]);
});
