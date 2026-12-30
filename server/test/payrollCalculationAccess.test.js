// Who may see or change an automatic payroll calculation, through the real payroll route file.
// Requires --experimental-test-module-mocks (npm test sets it). Fictional data only.
import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import express from "express";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const TOKENS = {
  "token-hr": { uid: "u-hr" },
  "token-hr-nopayroll": { uid: "u-hr-nopayroll" },
  "token-finance": { uid: "u-finance" },
  "token-employee": { uid: "u-employee" },
};
const database = createFakeFirestore({
  employees: {
    S1: { uid: "u-hr", name: "Fictional HR", role: "HR", status: "Active", permissions: ["payroll"] },
    S2: { uid: "u-hr-nopayroll", name: "Fictional HR (no payroll)", role: "HR", status: "Active", permissions: ["employees"] },
    S3: { uid: "u-finance", name: "Fictional Finance", role: "Finance", status: "Active" },
    S4: { uid: "u-employee", name: "Fictional Employee", role: "Employee", status: "Active" },
    EMP900: { name: "Nila Fictional", role: "Employee", status: "Active", joiningDate: "2026-12-01" },
  },
});
const firebaseAuth = {
  verifyIdToken: async (token) => {
    if (!TOKENS[token]) throw Object.assign(new Error("bad token"), { code: "auth/argument-error" });
    return { ...TOKENS[token], auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: "password" } };
  },
};
mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore: database, firebaseAuth, storageBucket: {}, admin: {} } });

let server;
let base;
before(async () => {
  const { default: router } = await import("../routes/payroll.route.js");
  const app = express();
  app.use(express.json());
  app.use("/api/payroll", router);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/payroll`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const call = async (token, method, path, body) => {
  const headers = { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, text: await response.text() };
};
const routes = [
  ["GET", "/EMP900/2027-01/calculation"],
  ["POST", "/EMP900/2027-01/calculation", { adjustments: [] }],
  ["POST", "/EMP900/leave-conflicts/2027-01-05", { stage: 1, finding: "attendance_genuine", reason: "Checked the door log", evidenceKey: "k" }],
];

test("only HR with the payroll permission reaches the calculation and leave-conflict routes; nobody else changes anything", async () => {
  const stored = () => JSON.stringify(["payrollRecords", "payrollAuditLog", "leaveAttendanceDecisions"].map((name) => database.dump(name) || {}));
  const before_ = stored();
  for (const [method, path, body] of routes) {
    assert.equal((await call(undefined, method, path, body)).status, 401, `no token ${method} ${path}`);
    for (const token of ["token-hr-nopayroll", "token-finance", "token-employee"]) {
      const response = await call(token, method, path, body);
      assert.equal(response.status, 403, `${token} ${method} ${path}: ${response.text}`);
      assert.doesNotMatch(response.text, /Nila|salary|netPay/i);
    }
  }
  assert.equal(stored(), before_);
  // The same read is accepted for HR, so the refusals above came from access.
  assert.equal((await call("token-hr", "GET", "/EMP900/2027-01/calculation")).status, 200);
});
