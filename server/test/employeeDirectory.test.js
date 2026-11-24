import assert from "node:assert/strict";
import { test } from "node:test";
import authorize from "../middleware/roleMiddleware.js";
import { makeEmployeeDirectoryPersistence } from "../services/employeeDirectoryPersistence.js";
// Since Phase 3A.2 a joining date needs its source (utils/joiningDateSource.js). These older tests are
// about other rules, so they supply one common source; the source rules have their own tests.
const TEST_SOURCE = { type: "offer_letter", reference: "Test Offer Letter", documentDate: "2026-11-05" };
const withTestSource = (base) => ({
  create: (input, options = {}) => base.create(input, { joiningDateSource: TEST_SOURCE, ...options }),
  importCsv: (content, options = {}) => base.importCsv(content, { joiningDateSource: TEST_SOURCE, ...options }),
});

import { canonicalDepartment, DEPARTMENTS, departmentOptions } from "../utils/departments.js";
import {
  EMPLOYEE_CSV_HEADERS,
  isActiveHrRecord,
  isRecentlyAuthenticated,
  maskAccountNumber,
  parseEmployeeCsv,
  validateEmployeeInput,
  validateEmployeeUpdate,
} from "../utils/employeeDirectory.js";

const employeeInput = (overrides = {}) => ({
  employeeId: "",
  name: "Ravi Perera",
  email: "ravi@example.test",
  role: "Employee",
  department: "Web Development",
  status: "Active",
  countryCode: "LK",
  countryOfEmployment: "Sri Lanka",
  address: "12 Main Street",
  city: "Colombo",
  country: "Sri Lanka",
  postalCode: "00100",
  pinCode: "",
  phone: "+94 77 123 4567",
  personalEmail: "",
  dateOfBirth: "1995-05-15",
  nationalId: "",
  bankName: "People's Bank",
  accountHolderName: "Ravi Perera",
  accountNumber: "1234567890",
  bankBranch: "Colombo",
  bankCode: "",
  bankBranchCode: "001",
  micrCode: "",
  ifscCode: "",
  joiningDate: "2025-01-15",
  lastWorkingDate: "",
  designation: "HR Associate",
  ...overrides,
});

const createMemoryFirestore = () => {
  const collections = new Map();
  const getCollection = (name) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };
  const documentSnapshot = (id, value) => ({
    id,
    exists: value !== undefined,
    data: () => (value === undefined ? undefined : { ...value }),
  });
  let autoIds = 0;
  const firestore = {
    collections,
    collection(name) {
      return {
        kind: "collection",
        name,
        // A plain read of the whole collection (the department list is read this way).
        async get() {
          const docs = [...(collections.get(name)?.entries() ?? [])].map(([id, value]) => documentSnapshot(id, value));
          return { docs, empty: docs.length === 0 };
        },
        // Like Firestore, doc() with no id makes a new one (the joining-date audit entries use it).
        doc(id = `auto_${(autoIds += 1)}`) {
          return { kind: "document", collectionName: name, id };
        },
      };
    },
    async runTransaction(work) {
      const writes = [];
      const transaction = {
        async get(reference) {
          const documents = getCollection(reference.name || reference.collectionName);
          if (reference.kind === "collection") {
            const docs = [...documents.entries()].map(([id, value]) =>
              documentSnapshot(id, value),
            );
            return { docs, empty: docs.length === 0 };
          }
          return documentSnapshot(reference.id, documents.get(reference.id));
        },
        create(reference, value) {
          writes.push({ kind: "create", reference, value });
        },
        update(reference, value) {
          writes.push({ kind: "update", reference, value });
        },
        delete(reference) {
          writes.push({ kind: "delete", reference });
        },
      };
      const result = await work(transaction);
      for (const write of writes) {
        const documents = getCollection(write.reference.collectionName);
        if (write.kind === "create") {
          if (documents.has(write.reference.id)) {
            throw new Error("Document already exists.");
          }
          documents.set(write.reference.id, { ...write.value });
        } else if (write.kind === "update") {
          documents.set(write.reference.id, {
            ...documents.get(write.reference.id),
            ...write.value,
          });
        } else {
          documents.delete(write.reference.id);
        }
      }
      return result;
    },
  };
  return firestore;
};

const validCsvHeaders = EMPLOYEE_CSV_HEADERS.join(",");

const csvEmployee = (overrides = {}) => ({
  employeeId: "",
  name: "Ravi Perera",
  email: "ravi@example.test",
  role: "Employee",
  department: "Web Development",
  status: "Active",
  countryOfEmployment: "Sri Lanka",
  countryCode: "LK",
  address: "12 Main Street",
  city: "Colombo",
  country: "Sri Lanka",
  postalCode: "00100",
  pinCode: "",
  phone: "+94 77 123 4567",
  personalEmail: "",
  dateOfBirth: "1995-05-15",
  nationalId: "",
  bankName: "People's Bank",
  otherBankName: "",
  accountHolderName: "Ravi Perera",
  accountNumber: "1234567890",
  bankBranch: "",
  bankCode: "",
  bankBranchCode: "",
  micrCode: "",
  ifscCode: "",
  joiningDate: "2025-01-15",
  lastWorkingDate: "",
  assignedTeamLead: "",
  title: "",
  designation: "HR Associate",
  ...overrides,
});

const csvRow = (employee) =>
  EMPLOYEE_CSV_HEADERS.map((header) => employee[header] || "")
    .map((value) => {
      const text = String(value ?? "");
      return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    })
    .join(",");

test("manual directory creation is transactional and never creates an Auth account", async () => {
  const database = createMemoryFirestore();
  const persistence = withTestSource(makeEmployeeDirectoryPersistence(database));
  const created = await persistence.create(employeeInput());

  assert.equal(created.id, "EMP001");
  assert.equal(created.status, "Active");
  assert.equal(created.uid, undefined);
  assert.equal(database.collections.get("employees").get("EMP001").accountNumber, "1234567890");
  assert.equal(database.collections.get("employees").get("EMP001").postalCode, "00100");
  // The joining date's audit entry (3A.2) is the only addition; still no Auth account or other collection.
  assert.deepEqual(
    [...database.collections.keys()].sort(),
    ["employeeAuditLog", "employeeCounters", "employeeEmailIndexes", "employees"],
  );
});

test("validates employee IDs and rejects duplicate IDs and case-insensitive email addresses", async () => {
  const database = createMemoryFirestore();
  const persistence = withTestSource(makeEmployeeDirectoryPersistence(database));
  await persistence.create(employeeInput({ employeeId: "EMP042" }));
  await assert.rejects(
    persistence.create(employeeInput({ employeeId: "EMP042", email: "another@example.test" })),
    { statusCode: 409 },
  );
  await assert.rejects(
    persistence.create(employeeInput({ employeeId: "EMP043", email: "RAVI@EXAMPLE.TEST" })),
    { statusCode: 409 },
  );
  assert.throws(
    () => validateEmployeeInput(employeeInput({ employeeId: "0042" })),
    /EMP prefix/,
  );
  assert.throws(
    () => validateEmployeeInput(employeeInput({ employeeId: "EMP000" })),
    /positive safe integer/,
  );
  assert.throws(
    () => validateEmployeeInput(employeeInput({ employeeId: "EMP999999999999999999" })),
    /positive safe integer/,
  );
});

test("normalizes status values from all accepted formats to 'Active' or 'Not Active'", () => {
  // Test "Active" variations
  const activeVariations = ["Active", "active", "ACTIVE", "AcTiVe", "  Active  ", "  active  "];
  activeVariations.forEach((statusValue) => {
    const validated = validateEmployeeInput(employeeInput({ status: statusValue }));
    assert.equal(validated.status, "Active", `Status "${statusValue}" should normalize to "Active"`);
  });
  
  // Test "Not Active" / "inactive" variations
  const inactiveVariations = ["Not Active", "not active", "NOT ACTIVE", "NoT AcTiVe", "inactive", "INACTIVE", "InAcTiVe", "Inactive", "  inactive  ", "  Not Active  "];
  inactiveVariations.forEach((statusValue) => {
    const validated = validateEmployeeInput(employeeInput({ status: statusValue }));
    assert.equal(validated.status, "Not Active", `Status "${statusValue}" should normalize to "Not Active"`);
  });
  
  // Test "Archived" variations
  const archivedVariations = ["Archived", "archived", "ARCHIVED"];
  archivedVariations.forEach((statusValue) => {
    const validated = validateEmployeeInput(employeeInput({ status: statusValue }));
    assert.equal(validated.status, "Archived", `Status "${statusValue}" should normalize to "Archived"`);
  });
  
  // Test invalid status values are rejected
  const invalidStatuses = ["pending", "disabled", "suspended", "unknown"];
  invalidStatuses.forEach((statusValue) => {
    assert.throws(
      () => validateEmployeeInput(employeeInput({ status: statusValue })),
      /Accepted values/,
      `Status "${statusValue}" should be rejected`,
    );
  });
});

test("rejects invalid personal, joining-date, country and country-specific bank details", () => {
  assert.throws(() => validateEmployeeInput(employeeInput({ email: "not-an-email" })), /valid employee email/);
  assert.throws(() => validateEmployeeInput(employeeInput({ status: "" })), /status is required/i);
  assert.throws(() => validateEmployeeInput(employeeInput({ status: "Invalid" })), /Accepted values/);
  
  // Birthday is OPTIONAL - should not throw when empty
  const minimalEmployee = {
    name: "Test Employee",
    email: "test@example.test",
    role: "Employee",
    department: "Web Development",
    status: "Active",
  };
  assert.doesNotThrow(() => validateEmployeeInput(minimalEmployee));
  
  // But if provided, must be valid
  assert.throws(() => validateEmployeeInput(employeeInput({ dateOfBirth: "2026-02-30" })), /valid past YYYY-MM-DD/);
  assert.throws(() => validateEmployeeInput(employeeInput({ dateOfBirth: "not-a-date" })), /valid past YYYY-MM-DD/);
  
  // Country-specific validation only when country is provided AND field has value
  assert.throws(
    () => validateEmployeeInput(employeeInput({ countryCode: "IN", countryOfEmployment: "India", postalCode: "", pinCode: "560001", ifscCode: "INVALID" })),
    /IFSC code/,
  );
  assert.throws(
    () => validateEmployeeInput(employeeInput({ countryCode: "LK", countryOfEmployment: "Sri Lanka", ifscCode: "HDFC0001234" })),
    /only used for India/,
  );
  assert.throws(
    () => validateEmployeeInput(employeeInput({ countryCode: "IN", countryOfEmployment: "Sri Lanka" })),
    /do not match/,
  );
  assert.throws(
    () => validateEmployeeInput(employeeInput({ postalCode: "ABC" })),
    /five digits/,
  );
  assert.throws(
    () => validateEmployeeInput(employeeInput({ pinCode: "11000", countryCode: "IN", countryOfEmployment: "India", postalCode: "", ifscCode: "HDFC0001234" })),
    /six digits/,
  );
  assert.equal(
    validateEmployeeInput(employeeInput({ bankCode: "", bankBranchCode: "", micrCode: "" })).bankBranchCode,
    "",
  );
});

test("CSV import supports quoted commas, partial success, duplicate detection and safe row errors", async () => {
  const database = createMemoryFirestore();
  const persistence = withTestSource(makeEmployeeDirectoryPersistence(database));
  const first = csvEmployee({ name: "Ravi, Perera", email: "ravi@example.test" });
  const second = csvEmployee({ name: "Anika Jay", email: "anika@example.test" });
  const duplicate = csvEmployee({
    employeeId: "EMP009",
    email: "RAVI@EXAMPLE.TEST",
  });
  const invalid = csvEmployee({
    employeeId: "EMP010",
    email: "invalid@example.test",
    accountNumber: "SENSITIVE123456",
    joiningDate: "2025-02-30",
  });
  const csv = [
    validCsvHeaders,
    csvRow(first),
    csvRow(second),
    csvRow(duplicate),
    csvRow(invalid),
    "",
  ].join("\r\n") + "\r\n";
  const result = await persistence.importCsv(csv);

  assert.deepEqual(
    {
      imported: result.imported,
      duplicates: result.duplicates,
      skipped: result.skipped,
      failed: result.failed,
    },
    { imported: 2, duplicates: 1, skipped: 1, failed: 1 },
  );
  assert.equal(database.collections.get("employees").get("EMP001").name, "Ravi, Perera");
  assert.equal(database.collections.get("employees").get("EMP002").name, "Anika Jay");
  assert.equal(database.collections.get("employees").get("EMP002").uid, undefined);
  assert.equal(result.rows.find((row) => row.status === "failed").message.includes("SENSITIVE123456"), false);
  assert.equal(result.rows.find((row) => row.status === "imported").status, "imported");

  const repeated = await persistence.importCsv([validCsvHeaders, csvRow(first)].join("\n"));
  assert.equal(repeated.duplicates, 1);
});

test("CSV rejects authentication columns and enforces byte and row limits", () => {
  assert.throws(
    () => parseEmployeeCsv(`${validCsvHeaders},temporaryPassword\n${csvRow(csvEmployee())}`),
    /Authentication columns/,
  );
  assert.throws(
    () => parseEmployeeCsv(`${validCsvHeaders}\n${"あ".repeat(800_000)}`),
    /2 MB or smaller/,
  );
});

test("existing employee edits preserve bank information unless explicitly changed", () => {
  const original = {
    ...employeeInput(),
    id: "EMP001",
    accountNumber: "1234567890",
    accountNumberMasked: "123****890",
  };
  const ordinaryEdit = validateEmployeeUpdate(original, { department: "People" });
  assert.deepEqual(ordinaryEdit, { department: "People" });

  assert.throws(
    () => validateEmployeeUpdate(original, { password: "new-password" }),
    /Passwords cannot be changed/,
  );
  assert.throws(
    () => validateEmployeeUpdate({ ...original, uid: "legacy-auth-uid" }, { status: "Not Active" }),
    /Authentication-linked records cannot be deactivated/,
  );
  assert.throws(
    () => validateEmployeeUpdate(original, { accountNumber: "" }),
    /6 to 20 digits/,
  );
});

test("bank masking and reauthentication checks are safe and time-bounded", () => {
  assert.equal(maskAccountNumber("123456789012"), "123******012");
  assert.equal(maskAccountNumber(""), "");
  const now = 1_750_000_000_000;
  assert.equal(isRecentlyAuthenticated(now / 1000 - 60, now), true);
  assert.equal(isRecentlyAuthenticated(now / 1000 - 301, now), false);
  assert.equal(isRecentlyAuthenticated(now / 1000 + 1, now), false);
});

test("login records and employee APIs require active HR authorization", () => {
  assert.equal(isActiveHrRecord({ role: "HR", status: "Active" }), true);
  assert.equal(isActiveHrRecord({ role: "Employee", status: "Active" }), false);
  assert.equal(isActiveHrRecord({ role: "HR", status: "Not Active" }), false);

  const gate = authorize("HR");
  const denied = {};
  const response = {
    status(code) {
      denied.statusCode = code;
      return this;
    },
    json(body) {
      denied.body = body;
      return this;
    },
  };
  let nextCalled = false;
  gate({ user: { role: "Manager" } }, response, () => {
    nextCalled = true;
  });
  assert.equal(denied.statusCode, 403);
  assert.equal(nextCalled, false);
  gate({ user: { role: "HR" } }, response, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
});

test("an import preview validates and flags duplicates without saving anything, then the real import still assigns IDs", async () => {
  const database = createMemoryFirestore();
  const persistence = withTestSource(makeEmployeeDirectoryPersistence(database));
  await persistence.create(employeeInput({ email: "taken@example.test" }));
  const before = JSON.stringify([...database.collections.get("employees").entries()]);

  const csv = [
    validCsvHeaders,
    csvRow(csvEmployee({ name: "New Person", email: "new@example.test" })),
    csvRow(csvEmployee({ name: "Again", email: "NEW@example.test" })),
    csvRow(csvEmployee({ name: "Taken", email: "taken@example.test" })),
    csvRow(csvEmployee({ name: "Bad Date", email: "bad@example.test", dateOfBirth: "2026-02-30" })),
    csvRow(csvEmployee({ name: "No Name", email: "noname@example.test", name: "" })),
    "",
  ].join("\r\n") + "\r\n";
  const preview = await persistence.importCsv(csv, { dryRun: true });

  assert.equal(preview.dryRun, true);
  assert.deepEqual(
    { ready: preview.ready, duplicates: preview.duplicates, failed: preview.failed, skipped: preview.skipped },
    { ready: 1, duplicates: 2, failed: 2, skipped: 1 },
  );
  assert.match(preview.rows[0].message, /assigned automatically/);
  assert.equal(JSON.stringify([...database.collections.get("employees").entries()]), before, "the preview saved nothing");
  assert.equal(database.collections.get("employees").size, 1);

  const real = await persistence.importCsv(csv);
  assert.equal(real.imported, 1);
  assert.equal(database.collections.get("employees").size, 2);
  assert.ok(database.collections.get("employees").has("EMP002"));
});

// ---- Departments: one list, case-insensitive matching, existing values preserved ----
const STANDARD = ["Web Development", "Admin", "Social Media", "GHL CRM", "Content Writer", "SEO", "CSR", "Commission Calculator", "Human Resources", "Marketing"];
const storedDepartments = (database) => [...database.collections.get("employees").values()].map((employee) => employee.department);

test("the department list has the ten standard names, repeats are dropped case-insensitively, and used values stay", () => {
  assert.deepEqual([...DEPARTMENTS], STANDARD);
  assert.deepEqual(departmentOptions(), STANDARD);
  assert.deepEqual(departmentOptions(["seo", "Software", "software", " Digital  Marketing ", "WEB DEVELOPMENT", "", null]), [...STANDARD, "Software", "Digital Marketing"]);
  assert.equal(canonicalDepartment("  ghl crm "), "GHL CRM");
  assert.equal(canonicalDepartment("Commission  calculator"), "Commission Calculator");
  assert.equal(canonicalDepartment("Legal"), null);
  assert.equal(canonicalDepartment("marketing"), "Marketing");
  assert.equal(canonicalDepartment("software", ["Software"]), "Software");
});

test("an employee can be created in each of the ten departments, stored with the standard spelling", async () => {
  const database = createMemoryFirestore();
  const persistence = withTestSource(makeEmployeeDirectoryPersistence(database));
  for (const [index, department] of STANDARD.entries()) {
    const created = await persistence.create(employeeInput({ email: `person${index}@example.test`, department: index % 2 ? department.toUpperCase() : department.toLowerCase() }));
    assert.equal(created.department, department);
  }
  assert.deepEqual(storedDepartments(database), STANDARD);
});

test("an unknown department is refused with the list of valid ones; departments already in use are accepted as they are", async () => {
  const database = createMemoryFirestore();
  database.collections.set("employees", new Map([["EMP900", { name: "Old Hand", email: "old@example.test", role: "Employee", status: "Active", department: "Software" }]]));
  const persistence = withTestSource(makeEmployeeDirectoryPersistence(database));
  await assert.rejects(
    persistence.create(employeeInput({ email: "a@example.test", department: "Web Developmnt" })),
    (error) => error.statusCode === 422 && /Choose a department from the list: Web Development, Admin, Social Media, GHL CRM, Content Writer, SEO, CSR, Commission Calculator, Human Resources, Marketing, Software\./.test(error.message),
  );
  const legacy = await persistence.create(employeeInput({ email: "b@example.test", department: "software" }));
  assert.equal(legacy.department, "Software", "the stored spelling of the department in use is kept");
  assert.equal(database.collections.get("employees").size, 2, "the refused row was saved anyway");
  assert.equal(database.collections.get("employees").get("EMP900").department, "Software", "an existing employee was changed");
});

test("CSV import accepts all ten departments, fixes capitalisation, and reports an invalid department on its own row", async () => {
  const database = createMemoryFirestore();
  const persistence = withTestSource(makeEmployeeDirectoryPersistence(database));
  const rows = STANDARD.map((department, index) => csvRow(csvEmployee({ name: `Person ${index}`, email: `p${index}@example.test`, department: department.toLowerCase() })));
  rows.push(csvRow(csvEmployee({ name: "Bad Dept", email: "bad@example.test", department: "Warehouse" })));
  const csv = [validCsvHeaders, ...rows].join("\r\n") + "\r\n";

  const preview = await persistence.importCsv(csv, { dryRun: true });
  assert.deepEqual({ ready: preview.ready, failed: preview.failed }, { ready: 10, failed: 1 });
  assert.match(preview.rows.at(-1).message, /Choose a department from the list/);
  assert.equal(database.collections.get("employees")?.size ?? 0, 0, "the preview saved something");

  const real = await persistence.importCsv(csv);
  assert.deepEqual({ imported: real.imported, failed: real.failed }, { imported: 10, failed: 1 });
  assert.deepEqual(storedDepartments(database), STANDARD);
});

test("editing keeps an unchanged department exactly as stored, and a changed one must be valid", () => {
  const original = { id: "EMP1", name: "Old Hand", email: "old@example.test", role: "Employee", status: "Active", department: "Software" };
  assert.deepEqual(validateEmployeeUpdate(original, { department: "Software", role: "Lead" }, { knownDepartments: [] }), { department: "Software", role: "Lead" });
  assert.deepEqual(validateEmployeeUpdate(original, { department: "seo" }, { knownDepartments: ["Software"] }), { department: "SEO" });
  assert.deepEqual(validateEmployeeUpdate(original, { department: "software" }, { knownDepartments: ["Software"] }), { department: "Software" });
  assert.throws(() => validateEmployeeUpdate(original, { department: "Warehouse" }, { knownDepartments: ["Software"] }), /Choose a department from the list/);
  assert.throws(() => validateEmployeeUpdate(original, { department: "  " }, { knownDepartments: [] }), /department is required/);
});

test("a stored department that differs from a standard one only by capitals or spacing is kept when unchanged and fixed only when chosen", () => {
  for (const stored of ["web development", "SEO ", "ghl   crm", "COMMISSION CALCULATOR"]) {
    const original = { id: "EMP1", name: "Old Hand", email: "old@example.test", role: "Employee", status: "Active", department: stored };
    // Resent unchanged with another edit: the stored spelling stays.
    const unchanged = validateEmployeeUpdate(original, { department: stored, role: "Lead" }, { knownDepartments: [stored] });
    assert.equal(unchanged.department, stored.trim(), stored);
    assert.equal(unchanged.role, "Lead");
    // Not sent at all: nothing about the department is written.
    assert.equal("department" in validateEmployeeUpdate(original, { role: "Lead" }, { knownDepartments: [stored] }), false, stored);
  }
  // Chosen from the dropdown: the standard spelling is stored.
  const original = { id: "EMP1", name: "Old Hand", email: "old@example.test", role: "Employee", status: "Active", department: "web development" };
  assert.equal(validateEmployeeUpdate(original, { department: "Web Development" }, { knownDepartments: ["web development"] }).department, "Web Development");
  assert.equal(validateEmployeeUpdate(original, { department: "Admin" }, { knownDepartments: ["web development"] }).department, "Admin");
});

test("QA I-1: a CSV import cannot give the HR role unless the caller may assign it", async () => {
  const database = createMemoryFirestore();
  const persistence = withTestSource(makeEmployeeDirectoryPersistence(database));
  const hr = csvEmployee({ name: "Mallory Hr", email: "mallory@example.test", role: "hr" });
  const staff = csvEmployee({ name: "Sam Staff", email: "sam@example.test", role: "Manager" });
  const csv = [validCsvHeaders, csvRow(hr), csvRow(staff)].join("\n");

  const preview = await persistence.importCsv(csv, { dryRun: true });
  assert.equal(preview.failed, 1);
  assert.equal(preview.ready, 1);
  assert.match(preview.rows.find((row) => row.status === "failed").message, /cannot give HR access/);

  const blocked = await persistence.importCsv(csv, {});
  assert.deepEqual({ imported: blocked.imported, failed: blocked.failed }, { imported: 1, failed: 1 });
  const stored = [...database.collections.get("employees").values()];
  assert.equal(stored.some((employee) => String(employee.role).toLowerCase() === "hr"), false);

  const allowed = await persistence.importCsv([validCsvHeaders, csvRow(hr)].join("\n"), { canAssignHr: true });
  assert.equal(allowed.imported, 1);
});
