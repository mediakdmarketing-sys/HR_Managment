// Phase 3A.2 through the REAL routes/user.route.js: its real sign-in check, HR role check and
// "employees" permission, on an in-memory database. Only the Firebase connection is replaced
// (a table of fictional tokens, and an in-memory database whose transactions apply all their
// writes or none, like Firestore). Fictional people only; nothing real is read or written.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import express from "express";
import { createFakeFirestore } from "./support/fakeFirestore.js";
import { EMPLOYEE_CSV_HEADERS } from "../utils/employeeDirectory.js";

const TOKENS = {
  "token-hr-employees": { uid: "u-hr-employees" },
  "token-hr-noemployees": { uid: "u-hr-noemployees" },
  "token-finance": { uid: "u-finance" },
  "token-employee": { uid: "u-employee" },
};
const staff = () => ({
  S1: { uid: "u-hr-employees", name: "Hana Admin", role: "HR", status: "Active", permissions: ["employees"] },
  S2: { uid: "u-hr-noemployees", name: "Report Only HR", role: "HR", status: "Active", permissions: ["reports"] },
  S3: { uid: "u-finance", name: "Fictional Finance", role: "Finance", status: "Active" },
  S4: { uid: "u-employee", name: "Fictional Employee", role: "Employee", status: "Active" },
  EMP900: {
    name: "Nila Fictional", email: "nila@example.test", role: "Employee", department: "Web Development", status: "Active",
    countryOfEmployment: "Sri Lanka", countryCode: "LK", joiningDate: "2026-11-05", nationalId: "199012345678", accountNumber: "1234567890",
  },
});
const SOURCE = { type: "offer_letter", reference: "Offer Letter EMP900", documentDate: "2026-11-05", signedOn: "2026-12-15", reason: "Corrected to the signed Offer Letter" };

let database;
let failWritesTo = "";
let server;
let base;

const transactional = (work) => database.runTransaction(async (transaction) => {
  const writes = [];
  const queue = (method) => (reference, data) => { writes.push({ method, reference, data }); };
  const output = await work({ get: transaction.get, set: queue("set"), create: queue("create"), update: queue("update"), delete: queue("delete") });
  if (writes.some((write) => write.reference.collectionName === failWritesTo)) throw new Error("write refused");
  for (const { method, reference, data } of writes) {
    if (method === "update") await reference.update(data);
    else reference[method](data);
  }
  return output;
});
const firestore = {
  // Looked up at call time: the services keep their collection references for the life of the process,
  // while each test gets a fresh database.
  collection: (name) => ({
    get: () => database.collection(name).get(),
    where: (...args) => database.collection(name).where(...args),
    add: (data) => database.collection(name).add(data),
    doc: (id) => ({ ...database.collection(name).doc(id), collectionName: name }),
  }),
  runTransaction: (work) => transactional(work),
};

before(async () => {
  database = createFakeFirestore({ employees: staff() });
  const firebaseAuth = {
    verifyIdToken: async (token) => {
      const decoded = TOKENS[token];
      if (!decoded) throw Object.assign(new Error("bad token"), { code: "auth/argument-error" });
      return { ...decoded, auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: "password" } };
    },
  };
  mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore, firebaseAuth, storageBucket: {}, admin: {} } });
  const { default: router } = await import("../routes/user.route.js");
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use("/api/users", router);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/users`;
});
after(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => { database = createFakeFirestore({ employees: staff() }); failWritesTo = ""; });

const call = async (token, method, path, body) => {
  const headers = { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, json, text };
};
const HR = "token-hr-employees";
const employee = () => database.dump("employees").EMP900;
const audits = () => Object.values(database.dump("employeeAuditLog")).filter((entry) => entry.action.startsWith("JOINING_DATE"));
const everything = () => JSON.stringify({ employees: database.dump("employees"), audit: database.dump("employeeAuditLog"), index: database.dump("employeeEmailIndexes") });

const newEmployee = (extra = {}) => ({
  name: "Ravi Perera", email: "ravi@example.test", role: "Employee", department: "Web Development", status: "Active",
  countryOfEmployment: "Sri Lanka", countryCode: "LK", address: "12 Main Street", city: "Colombo", country: "Sri Lanka", postalCode: "00100",
  phone: "+94 77 123 4567", dateOfBirth: "1995-05-15", bankName: "People's Bank", accountHolderName: "Ravi Perera", accountNumber: "9876543210",
  nationalId: "955551234V", designation: "HR Associate", ...extra,
});

// ---- Employee Edit ------------------------------------------------------------------------

test("changing the joining date with a valid source writes exactly one audit entry with every field", async () => {
  const response = await call(HR, "PATCH", "/EMP900", { joiningDate: "2026-12-01", joiningDateSource: SOURCE });
  assert.equal(response.status, 200, response.text);
  assert.equal(employee().joiningDate, "2026-12-01");
  const [entry, ...rest] = audits();
  assert.equal(rest.length, 0);
  assert.equal(entry.action, "JOINING_DATE_CHANGED");
  assert.equal(entry.employeeId, "EMP900");
  assert.equal(entry.performedBy, "Hana Admin");
  assert.deepEqual(entry.details, {
    previousDate: "2026-11-05", newDate: "2026-12-01", sourceType: "offer_letter", reference: "Offer Letter EMP900", documentDate: "2026-11-05",
    signedOn: "2026-12-15", reason: "Corrected to the signed Offer Letter", arrival: "manual", hrId: "S1", hrName: "Hana Admin",
  });
  assert.ok(!Number.isNaN(Date.parse(entry.timestamp)));
});

test("the stored employee never holds the source fields", async () => {
  await call(HR, "PATCH", "/EMP900", { joiningDate: "2026-12-01", joiningDateSource: SOURCE, reference: "x", documentDate: "2026-11-05" });
  const stored = employee();
  for (const field of ["joiningDateSource", "reference", "documentDate", "signedOn", "sourceType", "reason"]) assert.equal(field in stored, false, field);
});

test("a change with no source, or a refused source, changes nothing and writes nothing", async () => {
  const before = everything();
  for (const body of [
    { joiningDate: "2026-12-01" },
    { joiningDate: "2026-12-01", joiningDateSource: null },
    { joiningDate: "2026-12-01", joiningDateSource: { ...SOURCE, reason: "short" } },
    { joiningDate: "2026-12-01", joiningDateSource: { ...SOURCE, type: "verbal" } },
    { joiningDate: "2026-12-01", joiningDateSource: { ...SOURCE, documentDate: "2999-01-01" } },
    { joiningDate: "2026-12-01", joiningDateSource: { ...SOURCE, signedOn: "2999-01-01" } },
    { joiningDate: "2026-12-01", joiningDateSource: { type: "other", reference: "x", documentDate: "2026-11-05", reason: "A long enough reason" } },
    { joiningDate: "2026-02-30", joiningDateSource: SOURCE },
  ]) {
    const response = await call(HR, "PATCH", "/EMP900", body);
    assert.ok([400, 422].includes(response.status), `${JSON.stringify(body)} -> ${response.status}`);
    assert.equal(everything(), before, JSON.stringify(body));
  }
});

test("an unchanged joining date needs nothing and writes nothing, even when other fields change", async () => {
  const response = await call(HR, "PATCH", "/EMP900", { joiningDate: "2026-11-05", designation: "Analyst" });
  assert.equal(response.status, 200, response.text);
  assert.equal(employee().designation, "Analyst");
  assert.equal(employee().joiningDate, "2026-11-05");
  assert.equal(audits().length, 0);
  // Not sending the field at all is the same.
  assert.equal((await call(HR, "PATCH", "/EMP900", { designation: "Lead" })).status, 200);
  assert.equal(audits().length, 0);
});

test("clearing a joining date is audited and needs a source", async () => {
  const before = everything();
  assert.equal((await call(HR, "PATCH", "/EMP900", { joiningDate: "" })).status, 422);
  assert.equal(everything(), before);
  const response = await call(HR, "PATCH", "/EMP900", { joiningDate: "", joiningDateSource: { ...SOURCE, reason: "The date was entered by mistake" } });
  assert.equal(response.status, 200, response.text);
  assert.equal(employee().joiningDate, "");
  const [entry] = audits();
  assert.deepEqual([entry.action, entry.details.previousDate, entry.details.newDate], ["JOINING_DATE_CLEARED", "2026-11-05", ""]);
});

test("setting a date on an employee who had none is audited as a first date", async () => {
  database.put("employees", "EMP900", { ...employee(), joiningDate: undefined });
  const stored = { ...employee() };
  delete stored.joiningDate;
  database.put("employees", "EMP900", stored);
  const response = await call(HR, "PATCH", "/EMP900", { joiningDate: "2026-12-01", joiningDateSource: SOURCE });
  assert.equal(response.status, 200, response.text);
  assert.deepEqual([audits()[0].action, audits()[0].details.previousDate], ["JOINING_DATE_SET", ""]);
});

test("if the audit entry cannot be written, the employee change is rolled back", async () => {
  failWritesTo = "employeeAuditLog";
  const before = everything();
  const response = await call(HR, "PATCH", "/EMP900", { joiningDate: "2026-12-01", joiningDateSource: SOURCE });
  assert.equal(response.status, 500);
  assert.equal(everything(), before, "no employee change without its audit entry");
});

// ---- Adding an employee ----------------------------------------------------------------------

test("creating an employee with a joining date needs a source; without a date it does not", async () => {
  const before = everything();
  const refused = await call(HR, "POST", "/", newEmployee({ joiningDate: "2026-12-01" }));
  assert.equal(refused.status, 422, refused.text);
  assert.equal(everything(), before);

  const created = await call(HR, "POST", "/", newEmployee({ joiningDate: "2026-12-01", joiningDateSource: { type: "employee_agreement", reference: "EA-4", documentDate: "2026-11-20" } }));
  assert.equal(created.status, 201, created.text);
  const id = created.json.data.id;
  const stored = database.dump("employees")[id];
  assert.equal(stored.joiningDate, "2026-12-01");
  for (const field of ["joiningDateSource", "reference", "documentDate", "sourceType"]) assert.equal(field in stored, false, field);
  const [entry] = audits();
  assert.equal(audits().length, 1);
  assert.deepEqual([entry.action, entry.employeeId, entry.details.previousDate, entry.details.newDate, entry.details.arrival, entry.details.sourceType, entry.details.hrId], ["JOINING_DATE_SET", id, "", "2026-12-01", "manual", "employee_agreement", "S1"]);

  const without = await call(HR, "POST", "/", newEmployee({ email: "second@example.test", name: "Second Person" }));
  assert.equal(without.status, 201, without.text);
  assert.equal(audits().length, 1, "no joining date, so no joining-date entry");
});

test("a reason is required at creation only for HR record and Other", async () => {
  const asOther = { type: "other", reference: "Call", documentDate: "2026-11-20", description: "Agreed by phone" };
  assert.equal((await call(HR, "POST", "/", newEmployee({ joiningDate: "2026-12-01", joiningDateSource: asOther }))).status, 422);
  const ok = await call(HR, "POST", "/", newEmployee({ joiningDate: "2026-12-01", joiningDateSource: { ...asOther, reason: "HR confirmed on the phone" } }));
  assert.equal(ok.status, 201, ok.text);
  assert.equal(audits()[0].details.description, "Agreed by phone");
});

test("no identity or bank number appears in any joining-date audit entry", async () => {
  await call(HR, "POST", "/", newEmployee({ joiningDate: "2026-12-01", joiningDateSource: { type: "offer_letter", reference: "OL", documentDate: "2026-11-20" } }));
  await call(HR, "PATCH", "/EMP900", { joiningDate: "2026-12-02", joiningDateSource: SOURCE });
  const text = JSON.stringify(audits());
  for (const secret of ["199012345678", "1234567890", "955551234V", "9876543210"]) assert.equal(text.includes(secret), false, secret);
});

// ---- CSV import ---------------------------------------------------------------------------

const csvRow = (extra = {}) => {
  const row = {
    employeeId: "", name: "Ravi Perera", email: "ravi@example.test", role: "Employee", department: "Web Development", status: "Active",
    countryOfEmployment: "Sri Lanka", countryCode: "LK", address: "12 Main Street", city: "Colombo", country: "Sri Lanka", postalCode: "00100",
    pinCode: "", phone: "+94 77 123 4567", personalEmail: "", dateOfBirth: "1995-05-15", nationalId: "", bankName: "People's Bank", otherBankName: "",
    accountHolderName: "Ravi Perera", accountNumber: "1234567890", bankBranch: "", bankCode: "", bankBranchCode: "", micrCode: "", ifscCode: "",
    joiningDate: "2026-12-01", lastWorkingDate: "", assignedTeamLead: "", title: "", designation: "HR Associate", ...extra,
  };
  return EMPLOYEE_CSV_HEADERS.map((header) => row[header] ?? "").join(",");
};
const csvOf = (...rows) => [EMPLOYEE_CSV_HEADERS.join(","), ...rows].join("\n");
const COMMON = { type: "employment_contract", reference: "Contracts batch 12", documentDate: "2026-11-30" };

test("a file with joining dates and no common source is refused once, at the dry run and at the import, before any row", async () => {
  const csv = csvOf(csvRow(), csvRow({ name: "Anika Jay", email: "anika@example.test" }));
  const before = everything();
  for (const dryRun of [true, false]) {
    const response = await call(HR, "POST", "/import", { content: csv, dryRun });
    assert.equal(response.status, 422, response.text);
    assert.match(response.json.message, /Choose where the joining date comes from/);
    assert.equal(everything(), before);
  }
  // A refused (incomplete) common source is refused the same way.
  assert.equal((await call(HR, "POST", "/import", { content: csv, joiningDateSource: { ...COMMON, reference: "" } })).status, 422);
  assert.equal(everything(), before);
});

test("an import with a common source writes one entry per created employee, with the same source, run id, file name and row number", async () => {
  const csv = csvOf(
    csvRow(),
    csvRow({ name: "No Date Person", email: "nodate@example.test", joiningDate: "" }),
    csvRow({ name: "Anika Jay", email: "anika@example.test", joiningDate: "2026-12-07" }),
    csvRow({ name: "Bad Date", email: "bad@example.test", joiningDate: "2026-02-30" }),
    csvRow({ name: "Nila Again", email: "NILA@example.test", joiningDate: "2026-12-09" }),
  );
  const preview = await call(HR, "POST", "/import", { content: csv, dryRun: true, joiningDateSource: COMMON });
  assert.equal(preview.status, 200, preview.text);
  assert.equal(audits().length, 0, "the dry run writes nothing");

  const response = await call(HR, "POST", "/import", { content: csv, joiningDateSource: COMMON, fileName: "C:\\Users\\hr\\Desktop\\march staff.csv" });
  assert.equal(response.status, 200, response.text);
  const result = response.json.data;
  assert.deepEqual([result.imported, result.duplicates, result.failed], [3, 1, 1]);
  const entries = audits();
  assert.equal(entries.length, 2, "only the two created employees that had a joining date");
  assert.equal(new Set(entries.map((entry) => entry.details.importRunId)).size, 1);
  assert.match(entries[0].details.importRunId, /^import_/);
  for (const entry of entries) {
    assert.deepEqual([entry.details.arrival, entry.details.sourceType, entry.details.reference, entry.details.documentDate, entry.details.fileName, entry.details.hrId], ["csvImport", "employment_contract", "Contracts batch 12", "2026-11-30", "march staff.csv", "S1"]);
  }
  assert.deepEqual(entries.map((entry) => entry.details.rowNumber).sort(), [2, 4]);
  const byRow = Object.fromEntries(entries.map((entry) => [entry.details.rowNumber, entry.details.newDate]));
  assert.deepEqual(byRow, { 2: "2026-12-01", 4: "2026-12-07" });
});

test("an import never updates an existing employee and writes no entry for a duplicate", async () => {
  const before = JSON.stringify(employee());
  const csv = csvOf(csvRow({ name: "Nila Fictional", email: "nila@example.test", joiningDate: "2027-01-04", designation: "Changed" }));
  const response = await call(HR, "POST", "/import", { content: csv, joiningDateSource: COMMON });
  assert.equal(response.status, 200, response.text);
  assert.deepEqual([response.json.data.imported, response.json.data.duplicates], [0, 1]);
  assert.equal(JSON.stringify(employee()), before);
  assert.equal(audits().length, 0);
});

test("a file with no joining dates needs no source, and writes no joining-date entry", async () => {
  const response = await call(HR, "POST", "/import", { content: csvOf(csvRow({ joiningDate: "" })) });
  assert.equal(response.status, 200, response.text);
  assert.equal(response.json.data.imported, 1);
  assert.equal(audits().length, 0);
});

// ---- Permissions -------------------------------------------------------------------------------

test("only HR with the employees permission can use any of the three routes; a refusal changes nothing", async () => {
  const before = everything();
  const attempts = [
    ["PATCH", "/EMP900", { joiningDate: "2026-12-01", joiningDateSource: SOURCE }],
    ["POST", "/", newEmployee({ joiningDate: "2026-12-01", joiningDateSource: SOURCE })],
    ["POST", "/import", { content: csvOf(csvRow()), joiningDateSource: COMMON }],
  ];
  for (const [method, path, body] of attempts) {
    assert.equal((await call("token-hr-noemployees", method, path, body)).status, 403, `HR without the permission: ${method} ${path}`);
    assert.equal((await call("token-finance", method, path, body)).status, 403, `Finance: ${method} ${path}`);
    assert.equal((await call("token-employee", method, path, body)).status, 403, `Employee: ${method} ${path}`);
    assert.equal((await call(null, method, path, body)).status, 401, `anonymous: ${method} ${path}`);
    assert.equal(everything(), before, `${method} ${path} changed something`);
  }
});
