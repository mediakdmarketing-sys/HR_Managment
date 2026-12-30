// QA I-3 / I-4: leave for the same employee on the same days is refused (import and manual), and the
// import has a check step that saves nothing. Firebase Emulator only; synthetic data.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

process.env.DOTENV_CONFIG_PATH = "no-such-env-file";
process.env.FUNCTIONS_EMULATOR = "true";
process.env.NODE_ENV = "test";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
await assertEmulatorOnly({ firestore, firebaseAuth });
const leave = await import("../../services/leaveService.js");

const wipe = () => fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
const seed = async () => {
  await firestore.collection("employees").doc("QA1").set({ name: "Quinn Test", email: "quinn@example.test", status: "Active", role: "Employee" });
  await firestore.collection("employees").doc("QA2").set({ name: "Robin Test", email: "robin@example.test", status: "Active", role: "Employee" });
};
const csv = (rows) => ["employeeId,leaveType,startDate,endDate,days,reason", ...rows].join("\n");
const importFile = (content, extra = {}) => leave.importLeaveRequests({ content, sourceType: "csv", sourceName: "qa.csv", dateFormat: "auto", createdBy: "qa", ...extra });
const count = async () => (await firestore.collection("leaveRequests").get()).size;

before(wipe);
beforeEach(async () => { await wipe(); await seed(); });

test("I-3: two rows for the same employee on the same days import once; the other is refused with the reason", async () => {
  const result = await importFile(csv([
    "QA1,Personal Leave,2026-12-21,2026-12-22,2,Trip",
    "QA1,Personal Leave,2026-12-22,2026-12-23,2,Unwell",
    "QA2,Personal Leave,2026-12-22,2026-12-23,2,Unwell",
  ]));
  assert.equal(result.imported, 2);
  assert.equal(result.failed, 1);
  const failed = result.rows.find((row) => row.status === "failed");
  assert.equal(failed.rowNumber, 3);
  assert.match(failed.message, /overlaps leave .*2026-12-21 to 2026-12-22/);
  assert.equal(await count(), 2);
});

test("I-3: a request that overlaps leave already on file is refused, a rejected one does not block", async () => {
  await importFile(csv(["QA1,Personal Leave,2026-12-21,2026-12-22,2,Trip"]));
  const again = await importFile(csv(["QA1,Personal Leave,2026-12-22,2026-12-24,3,Unwell"]));
  assert.equal(again.failed, 1);
  const [request] = (await firestore.collection("leaveRequests").get()).docs;
  await request.ref.update({ status: "Rejected" });
  const later = await importFile(csv(["QA1,Personal Leave,2026-12-22,2026-12-24,3,Unwell"]));
  assert.equal(later.imported, 1);
});

test("I-4: the check step reports ready, duplicate and overlapping rows and saves nothing", async () => {
  await importFile(csv(["QA1,Personal Leave,2026-12-21,2026-12-22,2,Trip"]));
  const before = await count();
  const check = await importFile(csv([
    "QA1,Personal Leave,2026-12-21,2026-12-22,2,Trip",
    "QA1,Personal Leave,2026-12-22,2026-12-23,2,Unwell",
    "QA2,Personal Leave,2026-12-22,2026-12-23,2,Unwell",
    "QA2,Personal Leave,2026-12-23,2026-12-24,2,Trip",
  ]), { dryRun: true });
  assert.equal(check.dryRun, true);
  assert.equal(check.duplicated, 1);
  assert.equal(check.failed, 2, "the second QA2 row overlaps the first row of the same file");
  assert.equal(check.ready, 1);
  assert.equal(check.imported, 0);
  assert.equal(await count(), before, "nothing was saved");
  const real = await importFile(csv(["QA2,Personal Leave,2026-12-22,2026-12-23,2,Unwell"]));
  assert.equal(real.imported, 1, "the check did not block the real import");
});
