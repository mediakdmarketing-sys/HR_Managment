// Whole-second productive time and shortfall against the Firebase EMULATORS: a real save and reload
// keeps integer seconds exactly. Project "demo-hrms-test". Nothing is sent. Fictional data only.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EMULATOR_PROJECT, assertEmulatorOnly, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { importAttendanceRecords, getAttendanceRecords } = await import("../../services/attendanceService.js");
const { updateRecord, getRecord } = await import("../../services/attendanceRecordService.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const HR = { id: "HR1", name: "Hana Admin" };
const row = (extra = {}) => ({
  recordType: "dailyDetailed", rowNumber: 2, employeeId: "EX1", date: "2026-12-01", day: "Tue",
  clockIn: "6:00 AM", clockOut: "12:35 PM", attendanceStatus: "Present", leave: "",
  hoursSource: "", breakSource: "1", productiveSource: "5.58", ...extra,
});
const stored = async (collection) => Object.fromEntries((await firestore.collection(collection).get()).docs.map((doc) => [doc.id, doc.data()]));

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("employees").doc("EX1").set({ name: "Quin Clean", email: "quin@example.test", department: "SEO", status: "Active" });
});

test("[emulator] a saved record keeps whole integer seconds across a save and a reload", async () => {
  const result = await importAttendanceRecords([row()], HR.id, { sourceTimeZone: "America/New_York", actorName: HR.name });
  assert.deepEqual([result.imported, result.failed], [1, 0], JSON.stringify(result.results));
  const record = (await stored("attendanceRecords"))["EX1_2026-12-01"];
  assert.deepEqual(
    [record.calculation.productiveSeconds, record.calculation.shortfallSeconds, record.calculation.requiredSeconds, record.calculation.secondsRounded],
    [20088, 12312, 32400, false],
  );
  for (const field of ["productiveSeconds", "shortfallSeconds", "requiredSeconds"]) assert.ok(Number.isInteger(record.calculation[field]), field);
  const [listed] = await getAttendanceRecords();
  assert.equal(listed.calculation.productiveSeconds, 20088);
  assert.equal(listed.calculation.shortfallSeconds, 12312);
});

test("[emulator] an edit recalculates the seconds; a client-supplied shortfall is ignored", async () => {
  await importAttendanceRecords([row()], HR.id, { sourceTimeZone: "America/New_York", actorName: HR.name });
  const values = { date: "2026-12-01", day: "Tue", clockIn: "6:00 AM", clockOut: "3:00 PM", attendanceStatus: "Present", leave: "", hoursSource: "", breakSource: "1", productiveSource: "", shortfallSeconds: 1 };
  const edited = await updateRecord("EX1_2026-12-01", { version: 0, values }, HR);
  assert.equal(edited.calculation.productiveSeconds, 28800);
  assert.equal(edited.calculation.shortfallSeconds, 3600);
  const { record } = await getRecord("EX1_2026-12-01");
  assert.equal(record.calculation.shortfallSeconds, 3600);
  assert.equal((await stored("attendanceRecords"))["EX1_2026-12-01"].shortfallSeconds, undefined);
});

test("[emulator] an older saved record is read with its exact time recomputed and is not rewritten", async () => {
  await importAttendanceRecords([row()], HR.id, { sourceTimeZone: "America/New_York", actorName: HR.name });
  const reference = firestore.collection("attendanceRecords").doc("EX1_2026-12-01");
  const current = (await reference.get()).data();
  const { productiveSeconds, shortfallSeconds, requiredSeconds, secondsRounded, ...legacyCalculation } = current.calculation;
  void [productiveSeconds, shortfallSeconds, requiredSeconds, secondsRounded];
  await reference.set({ ...current, calculation: legacyCalculation });
  const before = JSON.stringify((await reference.get()).data());
  const { record } = await getRecord("EX1_2026-12-01");
  assert.equal(record.calculation.productiveSeconds, 20088);
  assert.equal(record.calculation.actualHours, current.calculation.actualHours);
  assert.equal(JSON.stringify((await reference.get()).data()), before, "reading wrote nothing");
});
