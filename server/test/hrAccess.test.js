import test from "node:test";
import assert from "node:assert/strict";
import { createHrAccessService } from "../services/hrAccessService.js";

const DELETE = Symbol("delete");
const world = ({ records = {}, accounts = {}, ready = true } = {}) => {
  const store = { employees: new Map(Object.entries(records)), notifications: new Map(), employeeEmailIndexes: new Map() };
  let next = 0;
  const doc = (name, id = `new${++next}`) => ({
    id,
    get: async () => ({ exists: store[name].has(id), data: () => store[name].get(id) }),
    set: async (value) => store[name].set(id, value),
    update: async (value) => {
      const merged = { ...store[name].get(id), ...value };
      for (const key of Object.keys(merged)) if (merged[key] === DELETE) delete merged[key];
      store[name].set(id, merged);
    },
  });
  const database = { collection: (name) => ({ doc: (id) => doc(name, id), get: async () => ({ docs: [...store[name]].map(([id, data]) => ({ id, data: () => data })) }) }) };
  const calls = { created: [], updated: [], revoked: [], invites: [], notices: [], audit: [] };
  const auth = {
    getUserByEmail: async (email) => { if (accounts[email]) return accounts[email]; throw Object.assign(new Error("none"), { code: "auth/user-not-found" }); },
    createUser: async (value) => { calls.created.push(value); return { uid: "made" }; },
    updateUser: async (uid, value) => calls.updated.push({ uid, ...value }),
    revokeRefreshTokens: async (uid) => calls.revoked.push(uid),
    generatePasswordResetLink: async () => "https://x.example/a?oobCode=CODE",
  };
  const mail = { ready: () => ready, invite: async (value) => calls.invites.push(value), notice: async (value) => calls.notices.push(value) };
  const service = createHrAccessService({ database, auth, mail, audit: async (entry) => calls.audit.push(entry), deleteField: () => DELETE });
  return { service, store, calls };
};

const HR = (email, extra = {}) => ({ name: email.split("@")[0], email, role: "HR", status: "Active", uid: `u-${email}`, ...extra });
const actor = { id: "a", name: "Asha", email: "asha@example.test" };
const two = () => ({ a: HR("asha@example.test"), b: HR("bala@example.test") });
const ask = (extra = {}) => ({ name: "New Person", email: "new@example.test", permissions: null, ...extra });
const BASE = "https://hr.example.test";

test("a new person gets a login, an emailed link and no password; every HR user is told", async () => {
  const { service, store, calls } = world({ records: two() });
  const result = await service.grant(ask(), actor, BASE);
  const saved = store.employees.get(result.id);
  assert.equal(saved.role, "HR");
  assert.equal(saved.uid, "made");
  assert.equal(saved.permissions, undefined);
  assert.equal(calls.invites[0].link, `${BASE}/reset-password?mode=resetPassword&oobCode=CODE`);
  assert.ok(!JSON.stringify([calls.invites, calls.notices]).includes(calls.created[0].password));
  assert.deepEqual(calls.notices.map((item) => item.to).sort(), ["asha@example.test", "bala@example.test", "new@example.test"]);
  assert.equal(store.notifications.size, 3);
});

test("an existing sign-in for that email has its password replaced and sessions ended", async () => {
  const { service, calls } = world({ records: two(), accounts: { "new@example.test": { uid: "stranger" } } });
  await service.grant(ask(), actor, BASE);
  assert.equal(calls.updated[0].uid, "stranger");
  assert.ok(calls.updated[0].password.length > 20);
  assert.deepEqual(calls.revoked, ["stranger"]);
  assert.equal(calls.created.length, 0);
});

test("nothing changes when email is not set up, the person already has access, or the record is inactive", async () => {
  const off = world({ records: two(), ready: false });
  await assert.rejects(off.service.grant(ask(), actor, BASE), { statusCode: 503 });
  assert.equal(off.calls.created.length, 0);
  const has = world({ records: two(), accounts: { "bala@example.test": { uid: "u-bala@example.test" } } });
  await assert.rejects(has.service.grant(ask({ email: "bala@example.test" }), actor, BASE), { statusCode: 409 });
  assert.equal(has.calls.updated.length, 0);
  const gone = world({ records: { ...two(), c: { email: "new@example.test", status: "Archived", role: "Employee" } } });
  await assert.rejects(gone.service.grant(ask(), actor, BASE), { statusCode: 409 });
});

test("a limited account cannot hand on more than it has, or remove a full account", async () => {
  const { service } = world({ records: two() });
  const limitedActor = { ...actor, permissions: ["accounts"] };
  await assert.rejects(service.grant(ask(), limitedActor, BASE), { statusCode: 403 });
  await assert.rejects(service.grant(ask({ permissions: ["payroll"] }), limitedActor, BASE), { statusCode: 403 });
  await assert.rejects(service.grant(ask({ permissions: ["everything"] }), actor, BASE), { statusCode: 400 });
  await assert.rejects(service.remove("b", limitedActor), { statusCode: 403 });
});

test("removing access ends the sign-in; nobody can remove themselves", async () => {
  const { service, store, calls } = world({ records: two() });
  await assert.rejects(service.remove("a", actor), { statusCode: 409 });
  await service.remove("b", actor);
  assert.equal(store.employees.get("b").role, "Employee");
  assert.equal(calls.updated[0].disabled, true);
  assert.deepEqual(calls.revoked, ["u-bala@example.test"]);
  assert.deepEqual(calls.notices.map((item) => item.to), ["asha@example.test"]);
});

test("the first sign-in of a new HR user is reported once", async () => {
  const { service, store, calls } = world({ records: { ...two(), n: HR("new@example.test", { hrFirstSignInNoticePending: true }) } });
  await service.noticeFirstSignIn({ id: "n", ...store.employees.get("n") });
  await service.noticeFirstSignIn({ id: "n", ...store.employees.get("n") });
  assert.equal(calls.notices.length, 3);
});
