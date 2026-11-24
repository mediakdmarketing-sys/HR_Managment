// Read-only payroll readiness against the Firebase EMULATORS (real queries and transactions). Project
// "demo-hrms-test". Fictional data only.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EMULATOR_PROJECT, assertEmulatorOnly, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { createSalaryTermService } = await import("../../services/salaryTermService.js");
const { createPayrollReadinessService } = await import("../../services/payrollReadinessService.js");
const { calculateAttendance } = await import("../../utils/attendanceCalculation.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const database = { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) };
const terms = createSalaryTermService({ database });
const service = createPayrollReadinessService({ database, terms });
const HR = { id: "HR1", name: "Hana Admin" };
const source = { type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-2026-001", issueDate: "2026-11-05", documentDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "" };
const COLLECTIONS = ["employees", "salaryTerms", "salaryAuditLog", "employmentContracts", "payrollRecords", "attendanceRecords"];
const everything = async () => Object.fromEntries(await Promise.all(COLLECTIONS.map(async (name) => [name, Object.fromEntries((await firestore.collection(name).get()).docs.map((doc) => [doc.id, { data: doc.data(), written: doc.updateTime.toMillis() }]))])));
const confirmedTerm = async () => {
  const created = await terms.create("EX1", { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR", inclusiveOfAllowances: true, source }, HR);
  return terms.confirm(created.id, { version: created.version, finalized: true }, HR);
};
const absence = { employeeId: "EX1", recordType: "dailyDetailed", date: "2027-01-05", attendanceStatus: "Absent", clockIn: "", clockOut: "", breakSource: "" };

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("employees").doc("EX1").set({ name: "Quin Clean", status: "Active", joiningDate: "2026-12-01" });
});

test("[emulator] readiness previews from real records and writes no document at all", async () => {
  await confirmedTerm();
  await firestore.collection("attendanceRecords").doc("r1").set({ ...absence, calculation: calculateAttendance(absence) });
  const before = await everything();
  const answer = await service.readiness("2027-01");
  const quin = answer.employees.find((item) => item.id === "EX1");
  assert.deepEqual([quin.state, quin.preview.absentDays, quin.preview.netPay], ["ready", 1, "0.00"], JSON.stringify(quin.blockers));
  assert.deepEqual(await everything(), before, "no document was created, changed or deleted");
});

test("[emulator] a salary withdrawn while readiness runs gives the old or the new answer, never a preview without a salary", async () => {
  const confirmed = await confirmedTerm();
  const [answer] = await Promise.all([service.readiness("2027-01"), terms.withdraw(confirmed.id, { version: confirmed.version, reason: "Withdrawn while readiness was running" }, HR)]);
  const quin = answer.employees.find((item) => item.id === "EX1");
  if (quin.state === "ready") assert.equal(quin.preview.salary, "40000.00");
  else assert.equal(quin.preview, null);
  const after = (await service.readiness("2027-01")).employees.find((item) => item.id === "EX1");
  assert.deepEqual([after.state, after.preview], ["needs_action", null]);
  assert.ok(after.blockers.some((blocker) => /SALARY_/.test(blocker.code)), JSON.stringify(after.blockers));
});
