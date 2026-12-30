// Ambiguous dates, old unpaid payroll and the payment check, against the Firebase EMULATORS.
// Project "demo-hrms-test". Fictional data only.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EMULATOR_PROJECT, assertEmulatorOnly, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { importAttendanceRecords } = await import("../../services/attendanceService.js");
const records = await import("../../services/attendanceRecordService.js");
const payroll = await import("../../services/payrollService.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const HR = { id: "HR1", name: "Hana Admin", role: "HR" };
const WHY = "Checked against the door log for that day.";
const data = async (collection, id) => (await firestore.collection(collection).doc(id).get()).data();
const all = async (collection) => (await firestore.collection(collection).get()).docs.map((document) => document.data());
const put = (zone, extra = {}) => importAttendanceRecords([{
  recordType: "dailyDetailed", rowNumber: 2, employeeId: "EX1", date: "2026-12-03", day: "Thu", dateSource: "03-12-26", clockIn: "8:00 PM", clockOut: "11:00 PM",
  attendanceStatus: "Present", leave: "", hoursSource: "", breakSource: "0", productiveSource: "", ...extra,
}], HR.id, { actorName: HR.name, sourceTimeZone: zone });

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("employees").doc("EX1").set({ name: "Quin Clean", email: "quin@example.test", role: "Employee", department: "SEO", status: "Active", joiningDate: "2026-08-01", countryCode: "LK" });
});

test("[emulator] saving does not answer the date question; confirming does, with one history entry", async () => {
  await put("America/New_York", { clockIn: "8:00 AM", clockOut: "6:00 PM", breakSource: "1" });
  const id = "EX1_2026-12-03";
  await records.updateRecord(id, { values: {}, version: 0 }, HR);
  assert.ok((await records.getRecord(id)).dateQuestion, "still open after a save");
  await assert.rejects(records.confirmDate(id, { sheetDate: "2026-12-03", reason: "short", version: 1 }, HR), { statusCode: 400 });
  await assert.rejects(records.confirmDate(id, { sheetDate: "2026-12-04", reason: WHY, version: 1 }, HR), { statusCode: 400 });
  const confirmed = await records.confirmDate(id, { sheetDate: "2026-12-03", reason: WHY, version: 1 }, HR);
  assert.deepEqual([confirmed.date, confirmed.calculation.result, confirmed.calculation.review], ["2026-12-03", "full_day", []]);
  const after = await records.getRecord(id);
  assert.equal(after.dateQuestion, null);
  assert.equal(after.history.filter((entry) => entry.action === "confirmed_date").length, 1);
  await assert.rejects(records.confirmDate(id, { sheetDate: "2026-12-03", reason: WHY, version: 2 }, HR), { statusCode: 409 });
});

test("[emulator] choosing the other date moves the record and records both dates", async () => {
  await put("Asia/Colombo");
  // 8 PM in Sri Lanka is the morning of the same day in New York.
  const moved = await records.confirmDate("EX1_2026-12-03", { sheetDate: "2026-03-12", reason: WHY, version: 0 }, HR);
  assert.deepEqual([moved.date, moved.source.date, moved.clockIn], ["2026-03-12", "2026-03-12", "10:30 AM"]);
  assert.equal(await data("attendanceRecords", "EX1_2026-12-03"), undefined);
  const [entry] = (await all("attendanceAuditLog")).filter((item) => item.action === "confirmed_date");
  assert.deepEqual([entry.before.date, entry.after.date, entry.reason, entry.by.name], ["2026-12-03", "2026-03-12", WHY, "Hana Admin"]);
});

test("[emulator] a date already taken is refused and nothing changes", async () => {
  await put("America/New_York");
  await put("America/New_York", { date: "2026-03-12", dateSource: "" });
  await assert.rejects(records.confirmDate("EX1_2026-12-03", { sheetDate: "2026-03-12", reason: WHY, version: 0 }, HR), { statusCode: 409 });
  assert.ok(await data("attendanceRecords", "EX1_2026-12-03"));
});

test("[emulator] an old unpaid payroll stays held after its attendance is deleted", async () => {
  await firestore.collection("payrollRecords").doc("EX1_2026-11").set({ employeeId: "EX1", period: "2026-11", total: 30000, paymentStatus: "Unpaid", paymentHistory: [] });
  await assert.rejects(payroll.confirmPayment({ employeeId: "EX1", period: "2026-11", user: HR }), /before the pay-for-hours-worked policy/);
  assert.equal((await data("payrollRecords", "EX1_2026-11")).paymentStatus, "Unpaid");
});
