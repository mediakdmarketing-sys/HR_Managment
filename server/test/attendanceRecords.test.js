// Viewing, editing and deleting saved attendance, and the audit trail. In-memory database;
// fictional employees only.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

let database = createFakeFirestore();
// Set to a collection name to make a commit that writes to it be rejected. Like Firestore, a
// transaction here applies all of its writes or none of them.
let failWritesTo = "";
mock.module("../config/firebase.js", {
  namedExports: {
    firestore: {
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
    },
  },
});
const { importAttendanceRecords } = await import("../services/attendanceService.js");
const { deleteRecord, getHistory, getRecord, updateRecord } = await import("../services/attendanceRecordService.js");

const HR = { id: "HR1", name: "Hana Admin" };
const WHY = "Wrong sheet was imported for this day.";
// These rows are written in the official time zone; a sheet with no stated zone is flagged instead (see attendanceTimezone.test.js).
const NY = { sourceTimeZone: "America/New_York" };
const ID = "EX1_2026-11-02";
const row = (extra = {}) => ({
  recordType: "dailyDetailed", rowNumber: 2, employeeId: "EX1", date: "2026-11-02", day: "Mon",
  clockIn: "8:00 AM", clockOut: "6:00 PM", attendanceStatus: "Present", leave: "",
  hoursSource: "10.00", breakSource: "1", productiveSource: "", ...extra,
});
const values = (extra = {}) => ({
  date: "2026-11-02", day: "Mon", clockIn: "8:00 AM", clockOut: "6:00 PM", attendanceStatus: "Present", leave: "",
  hoursSource: "10.00", breakSource: "1", productiveSource: "", ...extra,
});
const records = () => database.dump("attendanceRecords");
const audit = () => Object.values(database.dump("attendanceAuditLog"));

beforeEach(async () => {
  failWritesTo = "";
  database = createFakeFirestore({ employees: { EX1: { name: "Quin Clean", email: "quin@example.test", department: "SEO" } } });
  await importAttendanceRecords([row()], "HR1", { actorName: "Hana Admin", ...NY });
});

test("adding a record writes who added it and when, in the same step", async () => {
  const [entry] = audit();
  assert.deepEqual([entry.action, entry.recordId, entry.employeeId, entry.by, entry.source], ["created", ID, "EX1", HR, "import"]);
  assert.ok(!Number.isNaN(Date.parse(entry.at)));
  assert.equal(entry.after.clockIn, "8:00 AM");

  failWritesTo = "attendanceAuditLog";
  const result = await importAttendanceRecords([row({ date: "2026-11-03", day: "Tue" })], "HR1", NY);
  assert.deepEqual([result.imported, result.failed], [0, 1]);
  assert.deepEqual(Object.keys(records()), [ID], "no record may be saved without its audit entry");
});

test("a record in the older hours-only format is audited too", async () => {
  await importAttendanceRecords([{ rowNumber: 2, employeeId: "EX1", date: "2026-11-05", workingHours: 8, totalBreakTime: 1, attendanceStatus: "Present" }], "HR1", { actorName: "Hana Admin" });
  const entry = audit().find((item) => item.date === "2026-11-05");
  assert.deepEqual([entry?.action, entry?.by, entry?.after.hoursSource, entry?.after.breakSource], ["created", HR, "8", "1"]);
  assert.equal((await getRecord("EX1_2026-11-05")).history.length, 1);
});

test("view returns the saved values and the history", async () => {
  const { record, history } = await getRecord(ID);
  assert.deepEqual([record.employeeName, record.clockOut, record.hoursSource, record.version], ["Quin Clean", "6:00 PM", "10.00", 0]);
  assert.equal(record.calculation.result, "full_day");
  assert.equal(history.length, 1);
  await assert.rejects(getRecord("EX1_2026-12-31"), { statusCode: 404 });
  await assert.rejects(getRecord("../x"), { statusCode: 404 });
});

test("an edit is validated, recalculated and audited, and keeps the first saved values", async () => {
  const saved = await updateRecord(ID, { version: 0, values: values({ clockOut: "5:00 PM", hoursSource: "", breakSource: "2" }) }, HR);
  assert.deepEqual([saved.clockOut, saved.version, saved.updatedBy], ["5:00 PM", 1, HR]);
  assert.deepEqual([saved.calculation.result, saved.calculation.shortfallHours], ["short", 2]);
  assert.equal(records()[ID].original.clockOut, "6:00 PM");

  await updateRecord(ID, { version: 1, values: values({ clockOut: "4:00 PM", hoursSource: "" }) }, HR);
  assert.equal(records()[ID].original.clockOut, "6:00 PM", "original stays the first saved value");
  const entries = audit().filter((entry) => entry.action === "updated");
  assert.equal(entries.length, 2);
  assert.deepEqual([records()[ID].calculation.result, records()[ID].calculation.actualHours, records()[ID].calculation.shortfallHours], ["short", 7, 2], "recalculated from the edited values");
  assert.deepEqual(entries.map((entry) => [entry.before.clockOut, entry.after.clockOut]).sort(), [["5:00 PM", "4:00 PM"], ["6:00 PM", "5:00 PM"]]);
});

test("a refused or failed edit changes nothing", async () => {
  const before = records();
  for (const [change, expected] of [
    [{ day: "Fri" }, /is a Monday/],
    [{ attendanceStatus: "Full day" }, /Status must be one of/],
    [{ clockOut: "" }, /No clock out/],
    [{ breakSource: "-1" }, /Break/],
  ]) await assert.rejects(updateRecord(ID, { version: 0, values: values(change) }, HR), { statusCode: 400, message: expected });
  await assert.rejects(updateRecord(ID, { version: 4, values: values() }, HR), { statusCode: 409, message: /changed by someone else/ });

  failWritesTo = "attendanceAuditLog";
  await assert.rejects(updateRecord(ID, { version: 0, values: values({ leave: "x" }) }, HR), /write refused/);
  assert.deepEqual(records(), before);
});

test("moving a record to another date never replaces the day already there", async () => {
  await importAttendanceRecords([row({ date: "2026-11-03", day: "Tue" })], "HR1", NY);
  const before = records();
  await assert.rejects(
    updateRecord(ID, { version: 0, values: values({ date: "2026-11-03", day: "Tue" }) }, HR),
    { statusCode: 409, message: /already has a record for 2026-11-03/ },
  );
  assert.deepEqual(records(), before);

  const moved = await updateRecord(ID, { version: 0, values: values({ date: "2026-11-04", day: "Wed" }) }, HR);
  assert.equal(moved.id, "EX1_2026-11-04");
  assert.deepEqual(Object.keys(records()).sort(), ["EX1_2026-11-03", "EX1_2026-11-04"]);
  const { history } = await getRecord("EX1_2026-11-04");
  assert.deepEqual(history.map((entry) => entry.action), ["created", "updated"], "the history follows the record");
});

test("delete removes the record only, and the history says who removed what", async () => {
  await assert.rejects(deleteRecord(ID, { version: 3, reason: WHY }, HR), { statusCode: 409 });
  failWritesTo = "attendanceAuditLog";
  await assert.rejects(deleteRecord(ID, { version: 0, reason: WHY }, HR), /write refused/);
  assert.ok(records()[ID], "a failed delete must not lose the record");
  failWritesTo = "";

  await deleteRecord(ID, { version: 0, reason: WHY }, HR);
  assert.deepEqual(records(), {});
  const history = await getHistory({ employeeId: "EX1", month: "2026-11" });
  assert.deepEqual(history.map((entry) => entry.action).sort(), ["created", "deleted"]);
  const removed = history.find((entry) => entry.action === "deleted");
  assert.deepEqual([removed.by, removed.before.clockOut, removed.date], [HR, "6:00 PM", "2026-11-02"]);
  await assert.rejects(deleteRecord(ID, { version: 0, reason: WHY }, HR), { statusCode: 404 });
  await assert.rejects(getHistory({ employeeId: "EX1", month: "11-2026" }), { statusCode: 400 });
});

test("importing again after a delete adds a new record with its own history", async () => {
  await deleteRecord(ID, { version: 0, reason: WHY }, HR);
  await importAttendanceRecords([row({ clockOut: "5:00 PM", hoursSource: "" })], "HR1", NY);
  const { history } = await getRecord(ID);
  assert.deepEqual(history.map((entry) => entry.action), ["created"]);
  assert.equal((await getHistory({ employeeId: "EX1", month: "2026-11" })).length, 3);
});
