// Phase 3A.2 against the Firebase EMULATORS (real Firestore transactions, which refuse values the
// in-memory database accepts, such as undefined fields). Project "demo-hrms-test". Nothing is sent.
// Fictional data only. Not the real project.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EMULATOR_PROJECT, assertEmulatorOnly, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { updateUserService, createUserService, importEmployeesCsvService } = await import("../../services/userService.js");
const { EMPLOYEE_CSV_HEADERS } = await import("../../utils/employeeDirectory.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const ACTOR = { id: "HR1", name: "Hana Admin" };
const source = (reference, extra = {}) => ({ type: "offer_letter", reference, documentDate: "2026-11-05", reason: "Corrected to the signed document", ...extra });
const stored = async (collection) => Object.fromEntries((await firestore.collection(collection).get()).docs.map((doc) => [doc.id, doc.data()]));
const audits = async () => Object.values(await stored("employeeAuditLog")).filter((entry) => String(entry.action).startsWith("JOINING_DATE"));

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("employees").doc("EMP900").set({
    name: "Nila Fictional", email: "nila@example.test", role: "Employee", department: "Web Development", status: "Active",
    countryOfEmployment: "Sri Lanka", countryCode: "LK", joiningDate: "2026-11-05",
  });
});

const row = (extra = {}) => {
  const base = {
    employeeId: "", name: "Ravi Perera", email: "ravi@example.test", role: "Employee", department: "Web Development", status: "Active",
    countryOfEmployment: "Sri Lanka", countryCode: "LK", address: "12 Main Street", city: "Colombo", country: "Sri Lanka", postalCode: "00100",
    phone: "+94 77 123 4567", dateOfBirth: "1995-05-15", bankName: "People's Bank", accountHolderName: "Ravi Perera", accountNumber: "1234567890",
    joiningDate: "2026-12-01", designation: "HR Associate", ...extra,
  };
  return EMPLOYEE_CSV_HEADERS.map((header) => base[header] ?? "").join(",");
};

test("[emulator] an edit writes the employee change and its audit entry together, and a refused edit writes neither", async () => {
  await assert.rejects(updateUserService("EMP900", { joiningDate: "2026-12-01" }, ACTOR.name, { actor: ACTOR }), { statusCode: 422 });
  assert.equal((await stored("employees")).EMP900.joiningDate, "2026-11-05");
  assert.equal((await audits()).length, 0);

  await updateUserService("EMP900", { joiningDate: "2026-12-01", designation: "Analyst" }, ACTOR.name, { actor: ACTOR, joiningDateSource: source("OL-1", { signedOn: "2026-12-15" }) });
  const employee = (await stored("employees")).EMP900;
  assert.deepEqual([employee.joiningDate, employee.designation], ["2026-12-01", "Analyst"]);
  assert.equal("joiningDateSource" in employee || "reference" in employee, false);
  const [entry] = await audits();
  assert.deepEqual([entry.action, entry.details.previousDate, entry.details.newDate, entry.details.signedOn, entry.details.hrId], ["JOINING_DATE_CHANGED", "2026-11-05", "2026-12-01", "2026-12-15", "HR1"]);

  // An unchanged date writes nothing (no second entry).
  await updateUserService("EMP900", { joiningDate: "2026-12-01", designation: "Lead" }, ACTOR.name, { actor: ACTOR });
  assert.equal((await audits()).length, 1);
  // Clearing is audited with an empty new date (the emulator accepts no undefined field).
  await updateUserService("EMP900", { joiningDate: "" }, ACTOR.name, { actor: ACTOR, joiningDateSource: source("OL-2", { reason: "The date was entered by mistake" }) });
  assert.deepEqual((await audits()).map((item) => item.action).sort(), ["JOINING_DATE_CHANGED", "JOINING_DATE_CLEARED"]);
});

test("[emulator] two HR users editing the same joining date at once leave a consistent chain of entries", async () => {
  const edits = ["2026-12-01", "2026-12-08"].map((date, index) =>
    updateUserService("EMP900", { joiningDate: date }, ACTOR.name, { actor: { id: `HR${index}`, name: `HR ${index}` }, joiningDateSource: source(`OL-${index}`) }));
  const results = await Promise.allSettled(edits);
  assert.ok(results.every((result) => result.status === "fulfilled"), JSON.stringify(results));
  const entries = await audits();
  assert.equal(entries.length, 2, "one entry per real change");
  const final = (await stored("employees")).EMP900.joiningDate;
  // The entries form a chain from the original date to the final date: no lost update, no entry
  // that describes a change that did not happen.
  const byPrevious = new Map(entries.map((entry) => [entry.details.previousDate, entry.details.newDate]));
  assert.equal(byPrevious.size, 2);
  let date = "2026-11-05";
  for (let step = 0; step < 2; step += 1) { assert.ok(byPrevious.has(date), `no entry leaves ${date}`); date = byPrevious.get(date); }
  assert.equal(date, final);
});

test("[emulator] an import where one row fails keeps earlier rows and their entries, and later rows still import", async () => {
  const csv = [EMPLOYEE_CSV_HEADERS.join(","),
    row({ name: "First Person", email: "first@example.test" }),
    row({ name: "Bad Person", email: "bad@example.test", joiningDate: "2026-02-30" }),
    row({ name: "Third Person", email: "third@example.test", joiningDate: "2026-12-09" }),
    row({ name: "No Date", email: "nodate@example.test", joiningDate: "" }),
  ].join("\n");
  const common = { type: "employment_contract", reference: "Contracts batch 12", documentDate: "2026-11-30" };
  const result = await importEmployeesCsvService(csv, { joiningDateSource: common, fileName: "march staff.csv", actor: ACTOR, canAssignHr: false });
  assert.deepEqual([result.imported, result.failed], [3, 1], JSON.stringify(result.rows));
  const entries = await audits();
  assert.equal(entries.length, 2, "the failed row and the row without a date write no entry");
  assert.deepEqual(entries.map((entry) => entry.details.rowNumber).sort(), [2, 4]);
  assert.equal(new Set(entries.map((entry) => entry.details.importRunId)).size, 1);
  const employees = Object.values(await stored("employees"));
  assert.equal(employees.filter((employee) => String(employee.email).endsWith("@example.test") && employee.email !== "nila@example.test").length, 3);
  assert.equal(employees.some((employee) => employee.email === "bad@example.test"), false);
  // Each entry belongs to an employee that exists with that date.
  for (const entry of entries) assert.equal((await stored("employees"))[entry.employeeId].joiningDate, entry.details.newDate);
});

test("[emulator] creating an employee writes the employee and the audit entry in one transaction", async () => {
  const input = JSON.parse(JSON.stringify({
    name: "Anika Jay", email: "anika@example.test", role: "Employee", department: "Web Development", status: "Active", countryOfEmployment: "Sri Lanka", countryCode: "LK",
    address: "1 Lake Road", city: "Colombo", country: "Sri Lanka", postalCode: "00100", phone: "+94 77 123 4567", dateOfBirth: "1996-01-01", bankName: "People's Bank",
    accountHolderName: "Anika Jay", accountNumber: "5555555555", joiningDate: "2026-12-01",
  }));
  await assert.rejects(createUserService(input, { actor: ACTOR }), { statusCode: 422 });
  assert.equal(Object.keys(await stored("employees")).length, 1, "a refused creation leaves nothing behind");
  const created = await createUserService(input, { actor: ACTOR, joiningDateSource: { type: "employee_agreement", reference: "EA-4", documentDate: "2026-11-20" } });
  const entries = await audits();
  assert.equal(entries.length, 1);
  assert.deepEqual([entries[0].employeeId, entries[0].details.previousDate, entries[0].details.newDate], [created.id, "", "2026-12-01"]);
});
