// F-08 optional HR permissions; F-15 only password sign-ins; the permission list is not writable.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFirebaseHrAuthenticator } from "../middleware/authMiddlewareFactory.js";
import requirePermission from "../middleware/permissionMiddleware.js";
import { validateEmployeeUpdate } from "../utils/employeeDirectory.js";
import { hasPermission } from "../utils/permissions.js";
import { setHrPermissions } from "../scripts/setHrPermissions.mjs";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const respond = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });

const signIn = async (provider) => {
  const authenticate = createFirebaseHrAuthenticator({
    firebaseAuth: { verifyIdToken: async () => ({ uid: "u1", ...(provider ? { firebase: { sign_in_provider: provider } } : {}) }) },
    firestore: createFakeFirestore({ employees: { EMP001: { uid: "u1", role: "HR", status: "Active" } } }),
    isActiveHrRecord: (user) => user.role === "HR" && user.status === "Active",
  });
  const res = respond();
  let passed = false;
  await authenticate({ headers: { authorization: "Bearer x" } }, res, () => { passed = true; });
  return passed ? 200 : res.statusCode;
};

test("F-15: only email and password sign-ins reach HR data", async () => {
  assert.equal(await signIn("password"), 200);
  for (const provider of ["google.com", "anonymous", "phone", "custom"]) assert.equal(await signIn(provider), 403, provider);
});

const guard = (user, permission) => {
  const res = respond();
  let passed = false;
  requirePermission(permission)({ user }, res, () => { passed = true; });
  return passed ? 200 : res.statusCode;
};

test("F-08: an HR user without a list keeps full access; a list limits it", () => {
  assert.equal(guard({ role: "HR" }, "payroll"), 200);
  assert.equal(guard({ role: "HR", permissions: ["payroll"] }, "payroll"), 200);
  assert.equal(guard({ role: "HR", permissions: ["employees"] }, "payroll"), 403);
  assert.equal(guard({ role: "HR", permissions: [] }, "settings"), 403);
  assert.equal(hasPermission(undefined, "accounts"), true);
});

test("F-08: no employee update can set permissions", () => {
  const current = { id: "EMP002", name: "Test Person", email: "t@example.com", role: "Employee", department: "IT", status: "Active" };
  let updates = {};
  try { updates = validateEmployeeUpdate(current, { permissions: ["accounts"], name: "Test Person" }); }
  catch (error) { assert.ok(error.statusCode >= 400); }
  assert.equal("permissions" in updates, false);
});

test("F-08: the owner script cannot remove the last account manager", async () => {
  const firestore = createFakeFirestore({ employees: { EMP001: { role: "HR", status: "Active" } } });
  const FieldValue = { delete: () => null };
  await assert.rejects(() => setHrPermissions({ firestore, FieldValue, employeeId: "EMP001", permissions: ["payroll"], apply: true }), /lock everyone out/);
  await assert.rejects(() => setHrPermissions({ firestore, FieldValue, employeeId: "EMP001", permissions: ["root"] }), /Unknown permission/);
});
