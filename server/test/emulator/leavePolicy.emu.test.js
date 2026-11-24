// Company leave policy against the Firebase EMULATORS: real transactions and stored decisions. Project
// "demo-hrms-test". Fictional data only.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EMULATOR_PROJECT, assertEmulatorOnly, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const leave = await import("../../services/leaveService.js");
const { officialToday } = await import("../../utils/officialTime.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const HR = { id: "HR1", name: "Hana Admin", role: "HR" };
const stored = async (id) => (await firestore.collection("leaveRequests").doc(id).get()).data();
// The next working day that is not one of the fixed holidays, so the dates never go stale.
const nextWorkingDate = () => {
  const date = new Date(`${officialToday()}T00:00:00Z`);
  do date.setUTCDate(date.getUTCDate() + 1);
  while (date.getUTCDay() === 0 || ["01-01", "07-04", "12-25"].includes(date.toISOString().slice(5, 10)));
  return date.toISOString().slice(0, 10);
};
const create = (type, date) => leave.createLeaveRequest({ employeeId: "EX1", type, startDate: date, endDate: date, days: 1, reason: "Made-up reason", createdBy: HR.id });

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("employees").doc("EX1").set({ name: "Quin Clean", email: "quin@example.test", role: "Employee", department: "SEO", status: "Active", joiningDate: "2026-01-05" });
});

test("[emulator] Personal Leave approved in advance is stored as unpaid; a cultural holiday as paid", async () => {
  const date = nextWorkingDate();
  const personal = await create("Personal Leave", date);
  await leave.updateLeaveStatus(personal.id, "Approved", HR);
  assert.deepEqual([(await stored(personal.id)).paidDays, (await stored(personal.id)).unpaidDays], [0, 1]);
  await firestore.collection("leaveRequests").doc(personal.id).update({ status: "Rejected" });
  const cultural = await create("Cultural holiday", date);
  await leave.updateLeaveStatus(cultural.id, "Approved", HR);
  assert.deepEqual([(await stored(cultural.id)).paidDays, (await stored(cultural.id)).unpaidDays], [1, 0]);
});

test("[emulator] Personal Leave that has already started cannot be approved, and no other type can be created", async () => {
  const past = await create("Personal Leave", "2026-09-07");
  await assert.rejects(leave.updateLeaveStatus(past.id, "Approved", HR), { statusCode: 409, message: /before it starts/ });
  assert.equal((await stored(past.id)).status, "Pending");
  await assert.rejects(create("Annual leave", "2026-09-08"), { statusCode: 422 });
});
