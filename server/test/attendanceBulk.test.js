// Deleting attendance (chosen records, a date, a month), importing again, and applying one edit to
// other dates. Real services and the real attendance route on an in-memory database; fictional people.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import express from "express";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const TOKENS = { "token-hr": "u-hr", "token-finance": "u-finance", "token-employee": "u-employee" };
const person = (name) => ({ name, email: `${name.split(" ")[0].toLowerCase()}@example.test`, department: "SEO", status: "Active", role: "Employee" });
const people = () => ({
  EX1: person("Quin Clean"), EX2: person("Nila Fictional"),
  S1: { uid: "u-hr", name: "Hana Admin", role: "HR", status: "Active" },
  S2: { uid: "u-finance", name: "Fay Finance", role: "Finance", status: "Active" },
  S3: { uid: "u-employee", name: "Eli Example", role: "Employee", status: "Active" },
});

let database = createFakeFirestore();
// A collection whose writes are refused: the whole transaction then writes nothing, as in Firestore.
let failWritesTo = "";
const firestore = {
  collection: (name) => ({
    doc: (id) => ({ ...database.collection(name).doc(id), collectionName: name }),
    get: () => database.collection(name).get(),
    where: (...args) => database.collection(name).where(...args),
  }),
  runTransaction: (work) => database.runTransaction(async (transaction) => {
    const writes = [];
    const queue = (method) => (reference, data) => { writes.push({ method, reference, data }); };
    const output = await work({ get: transaction.get, set: queue("set"), create: queue("create"), delete: queue("delete") });
    if (writes.some((write) => write.reference.collectionName === failWritesTo)) throw new Error("write refused");
    for (const { method, reference, data } of writes) transaction[method](reference, data);
    return output;
  }),
};
const firebaseAuth = {
  verifyIdToken: async (token) => {
    if (!TOKENS[token]) throw Object.assign(new Error("bad token"), { code: "auth/argument-error" });
    return { uid: TOKENS[token], auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: "password" } };
  },
};
mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore, firebaseAuth, storageBucket: {}, admin: {} } });

const { importAttendanceRecords } = await import("../services/attendanceService.js");
const records = await import("../services/attendanceRecordService.js");
const { default: router } = await import("../routes/attendance.route.js");

const HR = { id: "u-hr", name: "Hana Admin" };
const WHY = "The wrong sheet was imported for these days.";
const weekday = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
const row = (date, extra = {}) => ({
  recordType: "dailyDetailed", rowNumber: 2, employeeId: "EX1", date, day: weekday(date),
  clockIn: "8:00 AM", clockOut: "6:00 PM", attendanceStatus: "Present", leave: "", hoursSource: "", breakSource: "1", productiveSource: "", ...extra,
});
const add = async (...rows) => importAttendanceRecords(rows, HR.id, { actorName: HR.name, sourceTimeZone: "America/New_York" });
const stored = () => database.dump("attendanceRecords");
const ids = () => Object.keys(stored()).sort();
const audit = () => Object.values(database.dump("attendanceAuditLog"));
const reviewed = (preview) => preview.records.map(({ id, version }) => ({ id, version }));
const PAYROLL = {
  "EX1_2026-11": { employeeId: "EX1", period: "2026-11", paymentStatus: "Paid", total: 24000, attendanceSnapshot: { fingerprint: "a" } },
  "EX1_2026-12": { employeeId: "EX1", period: "2026-12", paymentStatus: "Pending", total: 100, attendanceSnapshot: { fingerprint: "b" } },
};

// Figures and status are never written by an attendance change; an unpaid month is only marked for review.
const figures = () => Object.fromEntries(Object.entries(database.dump("payrollRecords")).map(([id, { recalculationRequired, ...rest }]) => {
  if (rest.paymentStatus === "Paid") assert.equal(recalculationRequired, undefined, "a paid month is not marked");
  return [id, rest];
}));

beforeEach(async () => {
  failWritesTo = "";
  database = createFakeFirestore({ employees: people(), payrollRecords: structuredClone(PAYROLL) });
  await add(row("2026-11-02"), row("2026-11-03"), row("2026-11-04"), row("2026-12-01"), row("2026-11-02", { employeeId: "EX2" }));
});

test("a month delete removes exactly that employee's month, with an audit entry for each record", async () => {
  const scope = { type: "month", employeeId: "EX1", month: "2026-11" };
  const preview = await records.previewDelete({ scope });
  assert.equal(preview.count, 3);
  assert.deepEqual(preview.records.map((item) => item.date), ["2026-11-02", "2026-11-03", "2026-11-04"]);
  assert.deepEqual(preview.payroll, [{ employeeId: "EX1", month: "2026-11", status: "paid" }]);
  assert.equal(ids().length, 5, "a preview deletes nothing");

  const result = await records.deleteRecords({ scope, records: reviewed(preview), reason: WHY }, HR);
  assert.equal(result.deleted, 3);
  assert.deepEqual(ids(), ["EX1_2026-12-01", "EX2_2026-11-02"]);
  assert.deepEqual(figures(), PAYROLL, "payroll figures are never written");
  assert.equal(database.dump("payrollRecords")["EX1_2026-12"].recalculationRequired.reason, "Attendance changed", "the import into a saved month marked it");
  const deleted = audit().filter((entry) => entry.action === "deleted");
  assert.equal(deleted.length, 3);
  assert.equal(new Set(deleted.map((entry) => entry.batch.id)).size, 1);
  for (const entry of deleted) {
    assert.deepEqual([entry.by, entry.employeeId, entry.reason, entry.before.clockIn, entry.after], [HR, "EX1", WHY, "8:00 AM", null]);
    assert.deepEqual([entry.batch.operation, entry.batch.recordsAffected, entry.batch.month], ["delete_month", 3, "2026-11"]);
    assert.ok(entry.date.startsWith("2026-11-") && !Number.isNaN(Date.parse(entry.at)));
  }
});

test("a date delete and a selected-records delete leave every other record alone", async () => {
  const scope = { type: "date", employeeId: "EX1", date: "2026-11-02" };
  const preview = await records.previewDelete({ scope });
  assert.equal(preview.count, 1);
  await records.deleteRecords({ scope, records: reviewed(preview), reason: WHY }, HR);
  assert.deepEqual(ids(), ["EX1_2026-11-03", "EX1_2026-11-04", "EX1_2026-12-01", "EX2_2026-11-02"]);

  const chosen = await records.previewDelete({ scope: { type: "records" }, ids: ["EX1_2026-11-04", "EX2_2026-11-02"] });
  assert.equal(chosen.count, 2);
  await records.deleteRecords({ scope: { type: "records" }, records: reviewed(chosen), reason: WHY }, HR);
  assert.deepEqual(ids(), ["EX1_2026-11-03", "EX1_2026-12-01"]);
});

test("a deleted day can be imported again, and is a duplicate only while it exists", async () => {
  const corrected = row("2026-11-02", { clockOut: "5:00 PM" });
  assert.equal((await add(corrected)).duplicates, 1);
  assert.equal(stored()["EX1_2026-11-02"].clockOut, "6:00 PM", "an existing day is never overwritten");
  await records.deleteRecord("EX1_2026-11-02", { version: 0, reason: WHY }, HR);
  const check = await importAttendanceRecords([corrected], HR.id, { dryRun: true, sourceTimeZone: "America/New_York" });
  assert.deepEqual([check.ready, check.duplicates], [1, 0]);
  assert.equal((await add(corrected)).imported, 1);
  assert.equal(stored()["EX1_2026-11-02"].clockOut, "5:00 PM");
  assert.equal((await add(corrected)).duplicates, 1);
});

test("a delete is refused, and nothing is removed, when it is incomplete or out of date", async () => {
  const scope = { type: "month", employeeId: "EX1", month: "2026-11" };
  const list = reviewed(await records.previewDelete({ scope }));
  const refuse = (body, statusCode) => assert.rejects(records.deleteRecords(body, HR), { statusCode });

  await refuse({ scope, records: list, reason: "short" }, 400);
  await refuse({ scope, records: list }, 400);
  await refuse({ scope, records: [], reason: WHY }, 400);
  await refuse({ scope: { type: "month", employeeId: "EX1", month: "2026-13" }, records: list, reason: WHY }, 400);
  await refuse({ scope: { type: "month", employeeId: "", month: "2026-11" }, records: list, reason: WHY }, 400);
  await refuse({ scope: { type: "date", employeeId: "EX1", date: "2026-02-30" }, records: list, reason: WHY }, 400);
  await refuse({ scope: { type: "everything" }, records: list, reason: WHY }, 400);
  // The reviewed list does not match what the scope holds: another employee, fewer, or a stale version.
  await refuse({ scope, records: [...list, { id: "EX2_2026-11-02", version: 0 }], reason: WHY }, 409);
  await refuse({ scope, records: list.slice(1), reason: WHY }, 409);
  await refuse({ scope, records: list.map((item) => ({ ...item, version: 4 })), reason: WHY }, 409);
  // A day added after HR looked at the list.
  await add(row("2026-11-05"));
  await refuse({ scope, records: list, reason: WHY }, 409);
  assert.equal(ids().length, 6);
  assert.equal(audit().filter((entry) => entry.action === "deleted").length, 0);
});

test("a delete that cannot write its audit entries removes nothing", async () => {
  const scope = { type: "month", employeeId: "EX1", month: "2026-11" };
  const list = reviewed(await records.previewDelete({ scope }));
  failWritesTo = "attendanceAuditLog";
  await assert.rejects(records.deleteRecords({ scope, records: list, reason: WHY }, HR), /write refused/);
  assert.equal(ids().length, 5);
});

const apply = (body) => records.applyToDates("EX1_2026-11-02", body, HR);
const edit = (dates, values = { clockOut: "5:00 PM" }) => ({ values, version: 0, dates });
const checked = (plan) => plan.targets.map(({ date, version }) => ({ date, version }));

test("an ordinary edit changes only the edited day", async () => {
  const before = stored();
  await records.updateRecord("EX1_2026-11-02", { values: { clockOut: "5:00 PM" }, version: 0 }, HR);
  const now = stored();
  assert.equal(now["EX1_2026-11-02"].clockOut, "5:00 PM");
  for (const id of ids().filter((item) => item !== "EX1_2026-11-02")) assert.deepEqual(now[id], before[id]);
});

test("apply to other dates changes the chosen dates only, keeping what was not changed", async () => {
  await records.updateRecord("EX1_2026-11-03", { values: { clockIn: "9:00 AM" }, version: 0 }, HR);
  const before = stored();
  const body = edit(["2026-11-03", "2026-11-05"]);
  const plan = await records.previewApply("EX1_2026-11-02", body, HR);
  assert.deepEqual(plan.changes, { clockOut: "5:00 PM" });
  assert.deepEqual(plan.targets.map((item) => [item.date, item.action]), [["2026-11-03", "update"], ["2026-11-05", "create"]]);
  assert.deepEqual(plan.payroll, [{ employeeId: "EX1", month: "2026-11", status: "paid" }]);
  assert.deepEqual(stored(), before, "a preview saves nothing");

  const result = await apply({ ...body, reason: WHY, overwrite: true, reviewed: checked(plan) });
  assert.deepEqual([result.updated, result.created, result.unchanged], [2, 1, 0]);
  const now = stored();
  assert.deepEqual([now["EX1_2026-11-02"].clockIn, now["EX1_2026-11-02"].clockOut], ["8:00 AM", "5:00 PM"]);
  assert.deepEqual([now["EX1_2026-11-03"].clockIn, now["EX1_2026-11-03"].clockOut], ["9:00 AM", "5:00 PM"]);
  assert.deepEqual([now["EX1_2026-11-05"].clockIn, now["EX1_2026-11-05"].clockOut, now["EX1_2026-11-05"].employeeId], ["8:00 AM", "5:00 PM", "EX1"]);
  for (const id of ["EX1_2026-11-04", "EX1_2026-12-01", "EX2_2026-11-02"]) assert.deepEqual(now[id], before[id], `${id} was not chosen`);
  assert.deepEqual(figures(), PAYROLL);

  const bulk = audit().filter((entry) => entry.batch?.operation === "bulk_edit");
  assert.deepEqual(bulk.map((entry) => [entry.date, entry.action]).sort(), [["2026-11-02", "updated"], ["2026-11-03", "updated"], ["2026-11-05", "created"]]);
  for (const entry of bulk) assert.deepEqual([entry.by, entry.reason, entry.batch.recordsAffected, entry.batch.sourceDate], [HR, WHY, 3, "2026-11-02"]);
  const third = bulk.find((entry) => entry.date === "2026-11-03");
  assert.deepEqual([third.before.clockOut, third.after.clockOut], ["6:00 PM", "5:00 PM"]);
});

test("apply to other dates needs a reason, a current review and permission to overwrite", async () => {
  const body = edit(["2026-11-03"]);
  const plan = await records.previewApply("EX1_2026-11-02", body, HR);
  const before = stored();
  const good = { ...body, reason: WHY, overwrite: true, reviewed: checked(plan) };
  await assert.rejects(apply({ ...good, reason: "" }), { statusCode: 400 });
  await assert.rejects(apply({ ...good, overwrite: false }), { statusCode: 400 });
  await assert.rejects(apply({ ...good, reviewed: [] }), { statusCode: 409 });
  await assert.rejects(apply({ ...good, reviewed: [{ date: "2026-11-03", version: 7 }] }), { statusCode: 409 });
  await assert.rejects(apply({ ...good, version: 9 }), { statusCode: 409 });
  for (const dates of [[], ["2026-11-02"], ["2026-11-31"], Array.from({ length: 32 }, (_, index) => `2026-10-${String(index + 1).padStart(2, "0")}`)]) {
    await assert.rejects(apply({ ...good, dates }), { statusCode: 400 });
  }
  await assert.rejects(apply({ ...good, values: {} }), { statusCode: 400 });
  await assert.rejects(apply({ ...good, values: { date: "2026-11-09", clockOut: "5:00 PM" } }), { statusCode: 400 });
  assert.deepEqual(stored(), before);
});

test("one date that cannot take the change stops the whole operation", async () => {
  await add(row("2026-11-06", { attendanceStatus: "Absent" }));
  const before = stored();
  const body = edit(["2026-11-03", "2026-11-06", "2099-01-05"]);
  const plan = await records.previewApply("EX1_2026-11-02", body, HR);
  assert.deepEqual(plan.targets.map((item) => item.action), ["update", "blocked", "blocked"]);
  await assert.rejects(apply({ ...body, reason: WHY, overwrite: true, reviewed: checked(plan) }), { statusCode: 409 });
  assert.deepEqual(stored(), before);
});

test("a failed write during apply to other dates leaves every record as it was", async () => {
  const body = edit(["2026-11-03"]);
  const plan = await records.previewApply("EX1_2026-11-02", body, HR);
  const before = stored();
  failWritesTo = "attendanceAuditLog";
  await assert.rejects(apply({ ...body, reason: WHY, overwrite: true, reviewed: checked(plan) }), /write refused/);
  assert.deepEqual(stored(), before);
});

let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/attendance", router);
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api/attendance`;
});
after(() => server.close());
const call = (path, body, token, method = "POST") => fetch(`${base}${path}`, {
  method,
  headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
});

test("only HR can preview, delete or apply, and the server checks what it is sent", async () => {
  const scope = { type: "month", employeeId: "EX1", month: "2026-11" };
  const paths = ["/delete-preview", "/delete", "/EX1_2026-11-02/apply-preview", "/EX1_2026-11-02/apply"];
  for (const path of paths) {
    assert.equal((await call(path, { scope })).status, 401, `${path} signed out`);
    for (const token of ["token-finance", "token-employee"]) assert.equal((await call(path, { scope }, token)).status, 403, `${path} ${token}`);
  }
  assert.equal((await call("/EX1_2026-11-02", { version: 0, reason: WHY }, "token-employee", "DELETE")).status, 403);
  assert.equal(ids().length, 5);

  const preview = await (await call("/delete-preview", { scope }, "token-hr")).json();
  assert.equal(preview.data.count, 3);
  const missingReason = await call("/delete", { scope, records: reviewed(preview.data) }, "token-hr");
  assert.equal(missingReason.status, 400);
  const done = await call("/delete", { scope, records: reviewed(preview.data), reason: WHY }, "token-hr");
  assert.deepEqual([done.status, (await done.json()).data.deleted], [200, 3]);
  assert.deepEqual(ids(), ["EX1_2026-12-01", "EX2_2026-11-02"]);
});
