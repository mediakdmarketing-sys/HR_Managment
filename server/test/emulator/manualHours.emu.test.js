// Hours typed into a month with no attendance, against the Firebase EMULATORS: the reason is mandatory and is
// stored in the audit trail. Project "demo-hrms-test". Fictional data only.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EMULATOR_PROJECT, assertEmulatorOnly, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const payroll = await import("../../services/payrollService.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const HR = { id: "HR1", name: "Hana Admin" };
const all = async (collection) => (await firestore.collection(collection).get()).docs.map((doc) => doc.data());

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("employees").doc("EX1").set({ name: "Quin Clean", email: "quin@example.test", department: "SEO", status: "Active" });
  await firestore.collection("payRates").add({ employeeId: "EX1", effectiveFromMonth: "2026-11", fullDayRate: 900, increment: 0, currency: "LKR", createdAt: "2026-11-01T00:00:00.000Z" });
});

test("[emulator] hours without attendance are saved only with a reason, which the history shows", async () => {
  const entry = { bonus: 0, payableHours: 18 };
  for (const correctionReason of ["", "    "]) {
    await assert.rejects(payroll.saveRecord("EX1", "2026-11", entry, HR, { correctionReason }), { statusCode: 400, message: /Give a reason/ });
  }
  assert.deepEqual([await all("payrollRecords"), await all("payrollAuditLog")], [[], []]);

  await payroll.saveRecord("EX1", "2026-11", entry, HR, { correctionReason: "Signed paper timesheet." });
  const [record] = await all("payrollRecords");
  assert.deepEqual([record.employeeId, record.period, record.payableHours, record.total], ["EX1", "2026-11", 18, 1800]);
  const [audit] = await all("payrollAuditLog");
  assert.deepEqual([audit.employeeId, audit.period, audit.manualHoursWithoutAttendance, audit.by, audit.byId, audit.reason], ["EX1", "2026-11", 18, "Hana Admin", "HR1", "Signed paper timesheet."]);
  assert.ok(Date.parse(audit.at));
  const [shown] = await payroll.payrollHistory("EX1", "2026-11");
  assert.deepEqual([shown.reason, shown.manualHoursWithoutAttendance], ["Signed paper timesheet.", 18]);
  assert.deepEqual(await all("attendanceRecords"), []);
});
