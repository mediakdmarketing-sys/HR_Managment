import {
  buildNewEmployeeRecord,
  employeeEmailIndexId,
  formatEmployeeId,
  nextEmployeeNumber,
  normalizeEmployeeEmail,
  parseEmployeeCsv,
  validateEmployeeInput,
} from "../utils/employeeDirectory.js";
import { buildJoiningDateAuditEntry, requireJoiningDateSource } from "../utils/joiningDateSource.js";
import { randomUUID } from "node:crypto";
import { readDepartmentNames } from "./departmentService.js";

export const makeEmployeeDirectoryPersistence = (database) => {
  const employees = database.collection("employees");
  const emailIndexes = database.collection("employeeEmailIndexes");
  const counters = database.collection("employeeCounters");
  const emailIndexFor = (email) =>
    emailIndexes.doc(employeeEmailIndexId(email));

  // Departments already in use by existing employees stay valid (see utils/departments.js).
  const inUse = (snapshot) => snapshot.docs.map((document) => document.data().department);

  const auditLog = database.collection("employeeAuditLog");

  // `options` (all optional): joiningDateSource, actor { id, name }, arrival ("manual" or "csvImport"),
  // importRunId, fileName, rowNumber. A joining date at creation always needs its source (3A.2); the
  // source is audited and never stored on the employee record.
  const create = async (input, options = {}) => {
    // Everything except the department list is checked first; the list needs the stored employees.
    const preliminary = validateEmployeeInput(input, { allowNoDepartment: options.allowNoDepartment });
    const listedDepartments = await readDepartmentNames(database);
    const arrival = options.arrival === "csvImport" ? "csvImport" : "manual";
    const joiningSource = preliminary.joiningDate
      ? requireJoiningDateSource(options.joiningDateSource, { mode: arrival === "csvImport" ? "import" : "create" })
      : null;
    const createdAt = new Date().toISOString();
    const counterReference = counters.doc("sequence");
    const emailIndexReference = emailIndexFor(preliminary.email);

    return database.runTransaction(async (transaction) => {
      const [emailIndexSnapshot, employeesSnapshot, counterSnapshot] =
        await Promise.all([
          transaction.get(emailIndexReference),
          transaction.get(employees),
          transaction.get(counterReference),
        ]);
      const validated = validateEmployeeInput(input, { knownDepartments: inUse(employeesSnapshot), departments: listedDepartments, allowNoDepartment: options.allowNoDepartment });
      if (
        emailIndexSnapshot.exists ||
        employeesSnapshot.docs.some(
          (document) =>
            normalizeEmployeeEmail(document.data().email) === validated.email,
        )
      ) {
        throw duplicateEmployeeError();
      }

      const existingEmployees = counterSnapshot.exists
        ? []
        : employeesSnapshot.docs.map((document) => ({ id: document.id }));
      const firstAvailableNumber = nextEmployeeNumber(
        counterSnapshot.exists ? counterSnapshot.data()?.nextNumber : null,
        existingEmployees,
      );
      const suppliedIdNumber = validated.employeeId
        ? Number(validated.employeeId.slice(3))
        : null;
      const id = validated.employeeId || formatEmployeeId(firstAvailableNumber);
      const employeeReference = employees.doc(id);
      if ((await transaction.get(employeeReference)).exists) {
        throw duplicateEmployeeError();
      }

      const nextNumber = Math.max(
        firstAvailableNumber,
        suppliedIdNumber === null ? 1 : suppliedIdNumber + 1,
      );
      const employee = buildNewEmployeeRecord(
        { ...validated, employeeId: id },
        { id, createdAt, allowNoDepartment: options.allowNoDepartment },
      );
      const employeeData = { ...employee };
      delete employeeData.id;
      if (counterSnapshot.exists) {
        transaction.update(counterReference, {
          nextNumber: nextNumber + (validated.employeeId ? 0 : 1),
        });
      } else {
        transaction.create(counterReference, {
          nextNumber: nextNumber + (validated.employeeId ? 0 : 1),
        });
      }
      transaction.create(employeeReference, employeeData);
      transaction.create(emailIndexReference, { employeeId: id });
      // The joining date's audit entry is written in the same transaction as the employee.
      if (joiningSource) {
        transaction.create(auditLog.doc(), buildJoiningDateAuditEntry({
          employeeId: id, previousDate: "", newDate: validated.joiningDate, source: joiningSource, actor: options.actor,
          arrival, importRunId: options.importRunId, fileName: options.fileName, rowNumber: options.rowNumber, at: createdAt,
        }));
      }
      return employee;
    });
  };

  // Read-only check of an import: the same parsing and validation as the real import, and the
  // duplicates it would hit (existing employees and repeats inside the file). Nothing is saved.
  // HR is the one role that grants access to this system. Importing must not be a way around the
  // rule that only an account with the "accounts" permission can give it (QA I-1, TC-IMP-009).
  const HR_BLOCKED = "Your account cannot give HR access, so this row cannot be imported with the role HR.";
  const hrBlocked = (input, options) => options.canAssignHr !== true && String(input?.role || "").trim().toLowerCase() === "hr";

  // A file with any joining date needs one common source for the whole file (3A.2). Checked once,
  // before any row is read or created, at the dry run and at the import.
  const commonSourceFor = (parsedRows, options) => {
    const hasDate = parsedRows.some((row) => !row.blank && !row.error && String(row.input?.joiningDate || "").trim());
    return hasDate ? requireJoiningDateSource(options.joiningDateSource, { mode: "import" }) : null;
  };

  const previewCsv = async (content, options = {}) => {
    const parsedRows = parseEmployeeCsv(content);
    commonSourceFor(parsedRows, options);
    const snapshot = await database.runTransaction((transaction) => transaction.get(employees));
    const listedDepartments = await readDepartmentNames(database);
    const ids = new Set();
    const emails = new Set();
    snapshot.docs.forEach((document) => {
      ids.add(String(document.id).toUpperCase());
      emails.add(normalizeEmployeeEmail(document.data().email));
    });
    const result = { dryRun: true, ready: 0, duplicates: 0, skipped: 0, failed: 0, rows: [] };
    const add = (row, status, message) => result.rows.push({ rowNumber: row.rowNumber, status, message });
    for (const row of parsedRows) {
      if (row.blank) { result.skipped += 1; add(row, "skipped", "Blank row."); continue; }
      if (row.error) { result.failed += 1; add(row, "failed", row.error); continue; }
      if (hrBlocked(row.input, options)) { result.failed += 1; add(row, "failed", HR_BLOCKED); continue; }
      let validated;
      try {
        validated = validateEmployeeInput(row.input, { knownDepartments: inUse(snapshot), departments: listedDepartments });
      } catch (error) {
        result.failed += 1;
        add(row, "failed", error.statusCode ? error.message : "This row could not be validated.");
        continue;
      }
      const id = validated.employeeId ? String(validated.employeeId).toUpperCase() : "";
      if (emails.has(validated.email) || (id && ids.has(id))) {
        result.duplicates += 1;
        add(row, "duplicate", "An employee with this ID or email already exists, or it repeats an earlier row. It will be skipped.");
        continue;
      }
      emails.add(validated.email);
      if (id) ids.add(id);
      result.ready += 1;
      add(row, "ready", id ? "Ready to import." : "Ready to import. The employee ID will be assigned automatically.");
    }
    return result;
  };

  const importCsv = async (content, options = {}) => {
    if (options.dryRun) return previewCsv(content, options);
    const parsedRows = parseEmployeeCsv(content);
    const commonSource = commonSourceFor(parsedRows, options);
    const importRunId = `import_${randomUUID()}`;
    const result = {
      imported: 0,
      duplicates: 0,
      skipped: 0,
      failed: 0,
      ...(commonSource ? { importRunId } : {}),
      rows: [],
    };
    for (const row of parsedRows) {
      if (row.blank) {
        result.skipped += 1;
        result.rows.push({
          rowNumber: row.rowNumber,
          status: "skipped",
          message: "Blank row.",
        });
        continue;
      }
      if (row.error) {
        result.failed += 1;
        result.rows.push({
          rowNumber: row.rowNumber,
          status: "failed",
          message: row.error,
        });
        continue;
      }
      if (hrBlocked(row.input, options)) {
        result.failed += 1;
        result.rows.push({ rowNumber: row.rowNumber, status: "failed", message: HR_BLOCKED });
        continue;
      }
      try {
        await create(row.input, {
          joiningDateSource: commonSource, actor: options.actor, arrival: "csvImport", importRunId, fileName: options.fileName, rowNumber: row.rowNumber,
        });
        result.imported += 1;
        result.rows.push({
          rowNumber: row.rowNumber,
          status: "imported",
          message: "Employee record created.",
        });
      } catch (error) {
        if (error.code === "already-exists" || error.statusCode === 409) {
          result.duplicates += 1;
          result.rows.push({
            rowNumber: row.rowNumber,
            status: "duplicate",
            message: "An employee with this ID or email already exists.",
          });
        } else {
          result.failed += 1;
          result.rows.push({
            rowNumber: row.rowNumber,
            status: "failed",
            message: error.statusCode
              ? error.message
              : "Unable to save this employee row.",
          });
        }
      }
    }
    return result;
  };

  return { create, importCsv };
};

export const duplicateEmployeeError = () =>
  Object.assign(new Error("An employee with this ID or email already exists."), {
    statusCode: 409,
    code: "already-exists",
  });
