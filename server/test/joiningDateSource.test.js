// Phase 3A.2: the source of every joining date. The rule table runs the shared fixture (the client
// runs the same file), and a code scan fails if any server code writes `joiningDate` outside the
// audited paths. No database. Fictional data only.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildJoiningDateAuditEntry, isIsoDate, LIMITS, SOURCE_TYPES, validateJoiningDateSource,
} from "../utils/joiningDateSource.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(path.join(here, "fixtures", "joiningDateSource.cases.json"), "utf8"));

// "xRepeat": ["a", 3] stands for x: "aaa", so the fixture stays readable.
const expand = (source) => {
  if (!source || typeof source !== "object" || Array.isArray(source)) return source;
  const out = {};
  for (const [key, value] of Object.entries(source)) {
    if (key.endsWith("Repeat")) out[key.slice(0, -"Repeat".length)] = value[0].repeat(value[1]);
    else out[key] = value;
  }
  return out;
};

test("the shared fixture has the cases both sides must agree on", () => {
  assert.ok(fixture.cases.length >= 30);
  assert.ok(fixture.cases.some((item) => item.ok) && fixture.cases.some((item) => !item.ok));
  assert.match(fixture.today, /^\d{4}-\d{2}-\d{2}$/);
});

for (const item of fixture.cases) {
  test(`joining date source: ${item.name}`, () => {
    const checked = validateJoiningDateSource(expand(item.source), { mode: item.mode, today: fixture.today });
    assert.equal(checked.ok, item.ok, JSON.stringify(checked));
    if (!item.ok) assert.ok(checked.error.includes(item.error), `"${checked.error}" should include "${item.error}"`);
  });
}

test("a valid source is returned trimmed, with the signing date kept apart from the document date", () => {
  const checked = validateJoiningDateSource(
    { type: " offer_letter ", reference: "  OL-9  ", documentDate: "2026-11-05", signedOn: "2026-12-15", reason: "  Corrected after review  ", extra: "ignored" },
    { mode: "edit", today: "2026-12-18" },
  );
  assert.deepEqual(checked.value, { type: "offer_letter", reference: "OL-9", documentDate: "2026-11-05", signedOn: "2026-12-15", description: "", reason: "Corrected after review" });
  assert.equal("extra" in checked.value, false);
});

test("the types are the six named in the plan, and dates must be real calendar dates", () => {
  assert.deepEqual(SOURCE_TYPES.map((type) => type.value), ["offer_letter", "employment_contract", "employee_agreement", "signed_amendment", "hr_record", "other"]);
  for (const bad of ["2026-02-30", "2026-13-01", "2026-1-5", "20261105", "", null, 20261105, "2026-11-05T00:00:00Z"]) assert.equal(isIsoDate(bad), false, String(bad));
  assert.equal(isIsoDate("2028-02-29"), true);
  assert.equal(LIMITS.minReason, 10);
});

test("the audit entry holds the previous and new date, the source, HR and how it arrived; dates only", () => {
  const source = { type: "offer_letter", reference: "OL-9", documentDate: "2026-11-05", signedOn: "2026-12-15", description: "", reason: "Corrected after review" };
  const edit = buildJoiningDateAuditEntry({ employeeId: "EMP9", previousDate: "2026-11-05", newDate: "2026-12-01", source, actor: { id: "HR1", name: "Hana Admin" }, at: "2026-12-18T10:00:00.000Z" });
  assert.deepEqual(edit, {
    action: "JOINING_DATE_CHANGED", employeeId: "EMP9", performedBy: "Hana Admin", timestamp: "2026-12-18T10:00:00.000Z",
    details: {
      previousDate: "2026-11-05", newDate: "2026-12-01", sourceType: "offer_letter", reference: "OL-9", documentDate: "2026-11-05", signedOn: "2026-12-15",
      reason: "Corrected after review", arrival: "manual", hrId: "HR1", hrName: "Hana Admin",
    },
  });
  assert.equal(buildJoiningDateAuditEntry({ employeeId: "E", previousDate: "", newDate: "2026-12-01", source, actor: {} }).action, "JOINING_DATE_SET");
  assert.equal(buildJoiningDateAuditEntry({ employeeId: "E", previousDate: "2026-12-01", newDate: "", source, actor: {} }).action, "JOINING_DATE_CLEARED");
  const imported = buildJoiningDateAuditEntry({
    employeeId: "E", newDate: "2026-12-01", source, actor: { id: "HR1", name: "Hana" }, arrival: "csvImport", importRunId: "import_1", fileName: "C:\\Users\\hr\\Desktop\\staff march.csv", rowNumber: 4,
  });
  assert.deepEqual([imported.details.arrival, imported.details.importRunId, imported.details.fileName, imported.details.rowNumber], ["csvImport", "import_1", "staff march.csv", 4]);
  const manual = buildJoiningDateAuditEntry({ employeeId: "E", newDate: "2026-12-01", source, actor: {}, importRunId: "ignored", fileName: "ignored.csv", rowNumber: 9 });
  assert.equal("importRunId" in manual.details || "fileName" in manual.details || "rowNumber" in manual.details, false, "import fields only appear for an import");
});

// ---- Code scan: no server code writes joiningDate outside the audited paths --------------------

const serverRoot = path.resolve(here, "..");
const sourceFiles = (directory) => readdirSync(directory).flatMap((name) => {
  if (["node_modules", "test", "scripts", ".firebase"].includes(name)) return [];
  const full = path.join(directory, name);
  return statSync(full).isDirectory() ? sourceFiles(full) : full.endsWith(".js") ? [full] : [];
});

test("code scan: only the audited paths and read-only code mention joiningDate", () => {
  const allowed = new Map([
    ["utils/employeeDirectory.js", "validation and normalisation of a joining date (used by create and update)"],
    ["utils/joiningDateSource.js", "the source rules themselves"],
    ["services/userService.js", "the audited edit path"],
    ["services/employeeDirectoryPersistence.js", "the audited creation and import path"],
    ["services/aiService.js", "read only (shown to the assistant)"],
    ["utils/leaveBalance.js", "read only (leave balance)"],
    ["utils/leaveEntitlement.js", "read only (when Offer Letter paid leave starts)"],
    ["services/leaveService.js", "read only (passes it to the leave entitlement)"],
    ["services/payrollService.js", "read only (paid leave and Leave Days of a hand-entered month)"],
    ["services/payrollReadinessService.js", "read only (the start-date check of payroll readiness, 3A.4)"],
    ["utils/employmentEnd.js", "read only (an end date cannot be before the joining date)"],
  ]);
  const mentions = sourceFiles(serverRoot)
    .filter((file) => /\bjoiningDate\b/.test(readFileSync(file, "utf8")))
    .map((file) => path.relative(serverRoot, file).replaceAll("\\", "/"));
  const unexpected = mentions.filter((file) => !allowed.has(file));
  assert.deepEqual(unexpected, [], `joiningDate is used outside the audited paths: ${unexpected.join(", ")}`);
  for (const file of ["services/userService.js", "services/employeeDirectoryPersistence.js"]) {
    assert.match(readFileSync(path.join(serverRoot, file), "utf8"), /joiningDateSource\.js/, `${file} must use the source rules`);
  }
});

test("code scan: the audit entry is written inside the same transaction, never with a separate add()", () => {
  for (const file of ["services/userService.js", "services/employeeDirectoryPersistence.js"]) {
    const code = readFileSync(path.join(serverRoot, file), "utf8");
    assert.match(code, /transaction\.create\([^)]*(?:auditLog|employeeAuditLog)[^)]*\)|transaction\.create\(firestore\.collection\("employeeAuditLog"\)/, `${file} writes the entry in the transaction`);
  }
});
