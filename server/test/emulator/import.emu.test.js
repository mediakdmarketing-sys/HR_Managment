// Employee CSV import against the Firebase EMULATORS (real Firestore transactions, project
// "demo-hrms-test"): all eight departments, case-insensitive matching, an invalid department, a
// duplicate email, and existing employees left alone. Fictional data only. Not the real project.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { makeEmployeeDirectoryPersistence } = await import("../../services/employeeDirectoryPersistence.js");
// Since Phase 3A.2 a joining date needs its source (utils/joiningDateSource.js). These older tests are
// about other rules, so they supply one common source; the source rules have their own tests.
const TEST_SOURCE = { type: "offer_letter", reference: "Test Offer Letter", documentDate: "2026-11-05" };
const withTestSource = (base) => ({
  create: (input, options = {}) => base.create(input, { joiningDateSource: TEST_SOURCE, ...options }),
  importCsv: (content, options = {}) => base.importCsv(content, { joiningDateSource: TEST_SOURCE, ...options }),
});

await assertEmulatorOnly({ firestore, firebaseAuth });

const EIGHT = ["Web Development", "Admin", "Social Media", "GHL CRM", "Content Writer", "SEO", "CSR", "Commission Calculator", "Human Resources", "Marketing"]; // the ten starting departments
const HEADER = "employeeId,name,email,role,department,status,countryOfEmployment,countryCode,joiningDate";
const row = (name, email, department) => `,${name},${email},Employee,${department},Active,Sri Lanka,LK,2026-01-15`;
const csvOf = (rows) => [HEADER, ...rows].join("\r\n") + "\r\n";

const stored = async () => Object.fromEntries((await firestore.collection("employees").get()).docs.map((doc) => [doc.id, doc.data()]));

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  // Existing people with older departments, one in the capitalisation-only edge case.
  await firestore.collection("employees").doc("EMP900").set({ name: "Old Software", email: "old.software@example.test", role: "Employee", status: "Active", department: "Software" });
  await firestore.collection("employees").doc("EMP901").set({ name: "Lower Case", email: "lower.case@example.test", role: "Employee", status: "Active", department: "web development" });
  await firestore.collection("employeeEmailIndexes").doc("seed1").set({ employeeId: "EMP900" });
});

test("[emulator] a CSV with all eight departments (any capitals), one invalid department and one repeated email: preview and import agree", async () => {
  const persistence = withTestSource(makeEmployeeDirectoryPersistence(firestore));
  const rows = EIGHT.map((department, index) => row(`Person ${index}`, `person${index}@example.test`, index % 2 ? department.toUpperCase() : department.toLowerCase()));
  rows.push(row("Invalid Dept", "invalid@example.test", "Warehouse"));
  rows.push(row("Repeat Email", "person0@example.test", "SEO"));
  const csv = csvOf(rows);

  const before = await stored();
  const preview = await persistence.importCsv(csv, { dryRun: true });
  assert.deepEqual({ ready: preview.ready, failed: preview.failed, duplicates: preview.duplicates }, { ready: 10, failed: 1, duplicates: 1 });
  assert.match(preview.rows[10].message, /Choose a department from the list/);
  assert.deepEqual(await stored(), before, "the preview saved something");

  const real = await persistence.importCsv(csv);
  assert.deepEqual({ imported: real.imported, failed: real.failed, duplicates: real.duplicates }, { imported: 10, failed: 1, duplicates: 1 });
  const after = await stored();
  const imported = Object.values(after).filter((employee) => employee.email?.startsWith("person")).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  assert.deepEqual(imported.map((employee) => employee.department), EIGHT, "every department is stored with the standard spelling");
  assert.equal(Object.values(after).some((employee) => employee.email === "invalid@example.test"), false);
  // Existing employees are exactly as they were.
  assert.deepEqual(after.EMP900, before.EMP900);
  assert.deepEqual(after.EMP901, before.EMP901);
  assert.equal(after.EMP901.department, "web development");
});

test("[emulator] a department that existing employees already use is still accepted, and a re-run of the same file imports nothing twice", async () => {
  const persistence = withTestSource(makeEmployeeDirectoryPersistence(firestore));
  const csv = csvOf([row("Legacy Joiner", "legacy.joiner@example.test", "software")]);
  const first = await persistence.importCsv(csv);
  assert.deepEqual({ imported: first.imported, failed: first.failed }, { imported: 1, failed: 0 });
  assert.equal(Object.values(await stored()).find((employee) => employee.email === "legacy.joiner@example.test").department, "Software");
  const second = await persistence.importCsv(csv);
  assert.deepEqual({ imported: second.imported, duplicates: second.duplicates }, { imported: 0, duplicates: 1 });
});
