// Importing attendance for archived employees: accepted up to the last working date, skipped after
// it, and saved with a warning when no date is recorded. Fictional people, in-memory database.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const person = (name, extra = {}) => ({ name, email: `${name.split(" ")[0].toLowerCase()}@example.test`, department: "SEO", status: "Active", role: "Employee", ...extra });
const people = () => ({
  EX1: person("Quin Current", { lastWorkingDate: "2026-11-30" }),
  EX2: person("Lee Leaver", { status: "Archived", lastWorkingDate: "2026-12-15" }),
  EX3: person("Nia Nodate", { status: "Archived" }),
});

let database = createFakeFirestore();
const firestore = {
  // Looked up on each call: the services keep the collection they were given at import.
  collection: (name) => ({
    doc: (id) => database.collection(name).doc(id),
    get: () => database.collection(name).get(),
    where: (...args) => database.collection(name).where(...args),
  }),
  runTransaction: (work) => database.runTransaction(work),
};
mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore, firebaseAuth: {}, storageBucket: {}, admin: {} } });
const { importAttendanceRecords } = await import("../services/attendanceService.js");

const weekday = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
const row = (employeeId, date, rowNumber = 2) => ({
  recordType: "dailyDetailed", rowNumber, employeeId, date, day: weekday(date),
  clockIn: "8:00 AM", clockOut: "6:00 PM", attendanceStatus: "Present", leave: "", hoursSource: "", breakSource: "1", productiveSource: "",
});
const run = (rows, dryRun = false) => importAttendanceRecords(rows, "HR1", { actorName: "Hana Admin", sourceTimeZone: "America/New_York", dryRun });

beforeEach(() => {
  database = createFakeFirestore({ employees: people() });
});

test("an archived employee's days are accepted up to the last working date and skipped after it", async () => {
  const rows = [row("EX2", "2026-12-14", 2), row("EX2", "2026-12-15", 3), row("EX2", "2026-12-16", 4)];
  const check = await run(rows, true);
  assert.equal(check.ready, 2);
  assert.equal(check.failed, 1);
  assert.match(check.rows[2].message, /archived and their last working date is 2026-12-15/);
  assert.equal(check.rows[1].warning, undefined);

  const saved = await run(rows);
  assert.equal(saved.imported, 2);
  assert.equal(saved.skipped, 1);
  assert.deepEqual(Object.keys(database.dump("attendanceRecords")).sort(), ["EX2_2026-12-14", "EX2_2026-12-15"]);
});

test("with no last working date the row is saved, and HR is warned", async () => {
  const check = await run([row("EX3", "2026-12-16")], true);
  assert.equal(check.ready, 1);
  assert.match(check.rows[0].warning, /no last working date/);
  assert.match(check.rows[0].message, /no last working date/);

  const saved = await run([row("EX3", "2026-12-16")]);
  assert.equal(saved.imported, 1);
  assert.match(saved.results[0].warning, /no last working date/);
});

test("the rule applies only to archived employees", async () => {
  const check = await run([row("EX1", "2026-12-16")], true);
  assert.equal(check.ready, 1);
  assert.equal(check.rows[0].warning, undefined);
});
