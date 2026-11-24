// Archive, edit and restore of the employment end date against the emulators.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { archiveEmployee, restoreEmployee } = await import("../../services/employeeDeletionService.js");
const { getEmploymentEnd, setEmploymentEnd } = await import("../../services/employmentEndService.js");
const { updateUserService } = await import("../../services/userService.js");

const HR = { id: "HR1", role: "HR", name: "Hana Admin", email: "hana@example.test", auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: "password" } };

before(async () => {
  await assertEmulatorOnly({ firestore, firebaseAuth });
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  const person = (id, extra = {}) => firestore.collection("employees").doc(id).set({ name: id, email: `${id.toLowerCase()}@example.test`, role: "Employee", status: "Active", joiningDate: "2026-06-01", ...extra });
  await Promise.all([person("HR1", { role: "HR" }), person("HR2", { role: "HR" }), person("E1"), person("E2")]);
  await firestore.collection("attendanceRecords").doc("E1_2026-11-20").set({ employeeId: "E1", date: "2026-11-20", attendanceStatus: "Present" });
});

test("archive takes the latest attendance day, HR can correct it, restore removes it", async () => {
  const archived = await archiveEmployee("E1", HR, "Left");
  assert.equal(archived.employmentEndDate, "2026-11-20");
  assert.equal(archived.employmentEndDateSource, "latest_attendance");
  await assert.rejects(setEmploymentEnd("E1", { date: "2026-11-10", reason: "too early" }, HR), /attendance record after/);
  await assert.rejects(setEmploymentEnd("E1", { date: "2026-11-30", reason: "" }, HR), /reason/);
  const saved = await setEmploymentEnd("E1", { date: "2026-11-30", reason: "Resignation letter" }, HR);
  assert.deepEqual([saved.date, saved.source], ["2026-11-30", "manual"]);
  await assert.rejects(updateUserService("E1", { lastWorkingDate: "" }, "Hana Admin"), /needs an employment end date/);
  await restoreEmployee("E1", HR);
  assert.equal((await firestore.collection("employees").doc("E1").get()).data().lastWorkingDate, "");
  const audit = (await firestore.collection("employeeAuditLog").where("action", "==", "EMPLOYMENT_END_DATE_CHANGED").get()).docs.map((doc) => doc.data().details);
  assert.equal(audit.length, 1);
  assert.equal(audit[0].previousDate, "2026-11-20");
  assert.equal(audit[0].newDate, "2026-11-30");
});

test("without attendance the archive day is used; an older archive without a date only gets a suggestion", async () => {
  const archived = await archiveEmployee("E2", HR, "Left");
  assert.equal(archived.employmentEndDateSource, "archive_date");
  await firestore.collection("employees").doc("E2").update({ lastWorkingDate: "", lastWorkingDateSource: "" });
  const seen = await getEmploymentEnd("E2");
  assert.equal(seen.date, "");
  assert.equal(seen.suggestion.date, archived.employmentEndDate);
  assert.equal((await firestore.collection("employees").doc("E2").get()).data().lastWorkingDate, "");
});
