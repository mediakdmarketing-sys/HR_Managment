// Attendance conflicts against the Firebase EMULATORS: real transactions and queries. Project
// "demo-hrms-test". Fictional data only.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EMULATOR_PROJECT, assertEmulatorOnly, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { importAttendanceRecords } = await import("../../services/attendanceService.js");
const records = await import("../../services/attendanceRecordService.js");
const payroll = await import("../../services/payrollService.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const HR = { id: "HR1", name: "Hana Admin" };
const WHY = "Checked with the team lead and the door log.";
const ID = "EX1_2026-12-07";
const entry = {};
const data = async (collection, id) => (await firestore.collection(collection).doc(id).get()).data();

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("employees").doc("EX1").set({ name: "Quin Clean", email: "quin@example.test", department: "SEO", status: "Active" });
  await firestore.collection("payRates").add({ employeeId: "EX1", effectiveFromMonth: "2026-12", fullDayRate: 1000, increment: 0, currency: "LKR", createdAt: "2026-12-01T00:00:00.000Z" });
  const result = await importAttendanceRecords([{
    recordType: "dailyDetailed", rowNumber: 2, employeeId: "EX1", date: "2026-12-07", day: "Mon", clockIn: "8:00 AM", clockOut: "5:00 PM",
    attendanceStatus: "Absent", leave: "", hoursSource: "", breakSource: "1", productiveSource: "",
  }], HR.id, { actorName: HR.name, sourceTimeZone: "America/New_York" });
  assert.equal(result.imported, 1, JSON.stringify(result.results));
});

test("[emulator] an open conflict refuses payment; after the decision the payroll must be saved again", async () => {
  await payroll.saveRecord("EX1", "2026-12", entry, HR);
  await assert.rejects(payroll.confirmPayment({ employeeId: "EX1", period: "2026-12", user: HR }), { statusCode: 409, message: /Attendance Conflict/ });
  assert.equal((await data("payrollRecords", "EX1_2026-12")).paymentStatus, "Unpaid");

  const result = await records.resolveConflict(ID, { decision: "worked", reason: WHY, version: 0 }, HR);
  assert.equal(result.payrollEffect, "recalculation_required");
  await assert.rejects(payroll.confirmPayment({ employeeId: "EX1", period: "2026-12", user: HR }), { statusCode: 409 });
  await payroll.saveRecord("EX1", "2026-12", entry, HR, { correctionReason: WHY });
  assert.equal((await payroll.confirmPayment({ employeeId: "EX1", period: "2026-12", user: HR })).paymentStatus, "Paid");

  const history = (await records.getRecord(ID)).history.map((item) => [item.action, item.reason || "", item.before?.attendanceStatus || "", item.after.attendanceStatus]);
  assert.deepEqual(history, [["created", "", "", "Absent"], ["confirmed_worked", WHY, "Absent", "Present"]]);
});

test("[emulator] two decisions sent at once: exactly one is recorded", async () => {
  const attempts = await Promise.allSettled([
    records.resolveConflict(ID, { decision: "absent", reason: WHY, version: 0 }, HR),
    records.resolveConflict(ID, { decision: "worked", reason: WHY, version: 0 }, HR),
  ]);
  assert.equal(attempts.filter((item) => item.status === "fulfilled").length, 1, JSON.stringify(attempts.map((item) => item.status)));
  assert.equal(attempts.find((item) => item.status === "rejected").reason.statusCode, 409);
  const events = (await records.getRecord(ID)).history.filter((item) => item.action.startsWith("confirmed_"));
  assert.equal(events.length, 1);
  assert.equal((await data("attendanceRecords", ID)).version, 1);
});
