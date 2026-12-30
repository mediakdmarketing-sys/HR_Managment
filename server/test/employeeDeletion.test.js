// Employee deletion, archive and restore against an in-memory database. Fictional data only;
// no real record, sign-in account or network is touched.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createEmployeeDeletionService, DATA_CATEGORIES } from "../services/employeeDeletionService.js";
import { employeeEmailIndexId } from "../utils/employeeDirectory.js";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const NOW = Date.parse("2027-03-10T10:00:00.000Z");
const FRESH = NOW / 1000 - 30; // password confirmed 30 seconds ago
const STALE = NOW / 1000 - 3600; // an hour ago

const seed = () => ({
  employees: {
    HR1: { name: "Hana Admin", email: "hana@example.test", role: "HR", status: "Active", uid: "uid-hr1" },
    HR2: { name: "Hugo Second", email: "hugo@example.test", role: "HR", status: "Active", uid: "uid-hr2" },
    EMP1: { name: "Nila Fictional", email: "nila@example.test", role: "Employee", status: "Active", uid: "uid-emp1", accountNumber: "1234567890" },
    EMP2: { name: "Omar Placeholder", email: "omar@example.test", role: "Employee", status: "Active", uid: "uid-emp2" },
    EMP4: { name: "Quin Clean", email: "quin@example.test", role: "Employee", status: "Active", uid: "uid-emp4" },
    EMP3: { name: "Pia NoLogin", email: "pia@example.test", role: "Employee", status: "Active" },
  },
  employeeEmailIndexes: {
    [employeeEmailIndexId("nila@example.test")]: { employeeId: "EMP1" },
    [employeeEmailIndexId("pia@example.test")]: { employeeId: "EMP3" },
    [employeeEmailIndexId("quin@example.test")]: { employeeId: "EMP4" },
  },
  profilePhotos: { EMP4: { mime: "image/png", data: "q" }, EMP1: { mime: "image/png", data: "x" }, EMP2: { mime: "image/png", data: "y" } },
  personnelDocuments: {
    d1: { employeeId: "EMP1", title: "CV", storagePath: "employees/EMP1/documents/u1/cv.pdf" },
    d2: { employeeId: "EMP1", title: "Photo ID copy" }, // kept in Firestore itself, no stored file
    d3: { employeeId: "EMP2", title: "CV", storagePath: "employees/EMP2/documents/u3/cv.pdf" },
  },
  notifications: { n4: { recipientEmployeeId: "EMP4" }, n1: { recipientEmployeeId: "EMP1" }, n2: { recipientEmployeeId: "EMP2" } },
  tickets: { t1: { userId: "EMP1", subject: "Laptop" } },
  workReports: { w1: { employeeId: "EMP1", month: 1, year: 2027 } },
  attendanceRecords: { a1: { employeeId: "EMP1", date: "2027-01-04" }, a2: { employeeId: "EMP1", date: "2027-01-05" } },
  attendanceMonthlySummaries: { s1: { employeeId: "EMP1", period: "2027-01" } },
  leaveRequests: { l1: { employeeId: "EMP1", status: "Approved" } },
  payrollRecords: { "EMP1_2027-01": { employeeId: "EMP1", period: "2027-01", netPay: 100000 } },
  employmentContracts: { c1: { partyType: "employee", partyId: "EMP1" } },
  employeeIdentityDocs: { i1: { employeeId: "EMP1", type: "NIC" } },
});

let database;
let authCalls;
let auditEntries;
let logged;
let authFails;
let deleteFails;
let storageDeletes;
let storageFailures;
const admin = (overrides = {}) => ({ id: "HR1", role: "HR", email: "hana@example.test", auth_time: FRESH, firebase: { sign_in_provider: "password" }, ...overrides });
const build = () => createEmployeeDeletionService({
  database,
  authAdmin: {
    deleteUser: async (uid) => { if (deleteFails) throw Object.assign(new Error(`secret delete failure for ${uid}`), { code: "auth/internal-error" }); authCalls.push([uid, "deleted"]); },
    updateUser: async (uid, change) => { if (authFails) throw Object.assign(new Error(`secret internal failure for ${uid}`), { code: "auth/internal-error" }); authCalls.push([uid, change]); },
  },
  deleteStoredFile: async (path) => { if (storageFailures.has(path)) throw new Error(`secret storage failure for ${path}`); storageDeletes.push(path); },
  audit: async (entry) => { auditEntries.push(entry); },
  now: () => NOW,
  log: (...parts) => logged.push(parts.join(" ")),
});
let service;
beforeEach(() => { database = createFakeFirestore(seed()); authCalls = []; auditEntries = []; logged = []; authFails = false; deleteFails = false; storageDeletes = []; storageFailures = new Set(); service = build(); });

const rejects = async (promise, { statusCode, code }) => {
  const error = await promise.then(() => null, (thrown) => thrown);
  assert.ok(error, "expected an error");
  assert.equal(error.statusCode, statusCode);
  if (code) assert.equal(error.code, code);
  return error;
};
const untouched = (...names) => { for (const name of names) assert.deepEqual(database.dump(name), seed()[name], `${name} changed`); };

test("the preview counts the real records of one employee and marks protected data as kept", async () => {
  const { categories, employeeStatus } = await service.calculateDeletionImpact("EMP1");
  assert.equal(employeeStatus, "Active");
  const counts = Object.fromEntries(Object.entries(categories).map(([id, value]) => [id, value.count]));
  assert.deepEqual(counts, {
    PROFILE: 1, PROFILE_PHOTO: 1, PERSONNEL_DOCUMENTS: 2, NOTIFICATIONS: 1, TICKETS: 1, WORK_REPORTS: 1,
    ATTENDANCE: 3, LEAVE: 1, PAYROLL: 1, CONTRACTS: 1, IDENTITY_DOCUMENTS: 1, LOGIN_ACCESS: 1,
  });
  for (const id of ["PAYROLL", "CONTRACTS", "IDENTITY_DOCUMENTS", "ATTENDANCE", "LEAVE", "TICKETS", "WORK_REPORTS"]) assert.equal(categories[id].deletable, false, id);
  assert.equal(categories.PROFILE.deletable, false);
  assert.match(categories.PROFILE.reason, /Archive the employee/);
  await rejects(service.calculateDeletionImpact("NOPE"), { statusCode: 404 });
});

test("Delete All removes only the deletable data of that employee and keeps every protected record", async () => {
  const result = await service.deleteAllEligibleData("EMP1", admin());
  assert.deepEqual(result.deleted, { PROFILE_PHOTO: 1, PERSONNEL_DOCUMENTS: 2, NOTIFICATIONS: 1, LOGIN_ACCESS: 1 });
  assert.equal(result.success, true);
  assert.deepEqual(Object.keys(result.retained).sort(), ["ATTENDANCE", "CONTRACTS", "IDENTITY_DOCUMENTS", "LEAVE", "PAYROLL", "TICKETS", "WORK_REPORTS"]);
  assert.deepEqual(authCalls, [["uid-emp1", { disabled: true }]]);
  assert.deepEqual(Object.keys(database.dump("profilePhotos")), ["EMP4", "EMP2"]);
  assert.deepEqual(Object.keys(database.dump("personnelDocuments")), ["d3"]);
  assert.deepEqual(Object.keys(database.dump("notifications")), ["n4", "n2"]);
  untouched("payrollRecords", "attendanceRecords", "attendanceMonthlySummaries", "leaveRequests", "employmentContracts", "employeeIdentityDocs", "tickets", "workReports");
  // The profile itself stays, still Active: Delete All never deletes the profile.
  assert.equal(database.dump("employees").EMP1.status, "Active");
  assert.equal(auditEntries.length, 1);
  assert.equal(auditEntries[0].action, "EMPLOYEE_DELETION_ALL_ELIGIBLE");
  assert.equal(auditEntries[0].employeeId, "EMP1");
  assert.equal(auditEntries[0].performedBy, "hana@example.test");
  assert.deepEqual(auditEntries[0].details.deleted, result.deleted);
});

test("nothing happens without a recent password confirmation, without HR rights, or on your own account", async () => {
  await rejects(service.deleteAllEligibleData("EMP1", admin({ auth_time: STALE })), { statusCode: 403, code: "REAUTH_REQUIRED" });
  await rejects(service.deleteAllEligibleData("EMP1", admin({ auth_time: undefined })), { statusCode: 403, code: "REAUTH_REQUIRED" });
  await rejects(service.archiveEmployee("EMP1", admin({ auth_time: STALE })), { statusCode: 403, code: "REAUTH_REQUIRED" });
  await rejects(service.deleteSelectedData("EMP1", admin({ role: "Employee" }), ["PROFILE_PHOTO"]), { statusCode: 403 });
  await rejects(service.archiveEmployee("HR1", admin()), { statusCode: 400 });
  await rejects(service.deleteAllEligibleData("HR1", admin()), { statusCode: 400 });
  await rejects(service.restoreEmployee("EMP1", admin({ auth_time: STALE })), { statusCode: 403, code: "REAUTH_REQUIRED" });
  untouched("employees", "profilePhotos", "personnelDocuments", "notifications");
  assert.deepEqual(authCalls, []);
  // Each refused attempt is in the audit log.
  assert.ok(auditEntries.length >= 6);
  assert.ok(auditEntries.every((entry) => /FAILED$/.test(entry.action)));
});

test("Delete Selected deletes what was chosen, skips protected data with the reason, and rejects unknown names", async () => {
  const result = await service.deleteSelectedData("EMP1", admin(), ["NOTIFICATIONS", "PAYROLL", "CONTRACTS", "ATTENDANCE", "PROFILE"]);
  assert.deepEqual(result.deleted, { NOTIFICATIONS: 1 });
  assert.match(result.skipped.PAYROLL.reason, /legal and tax/);
  assert.match(result.skipped.CONTRACTS.reason, /legal/);
  assert.match(result.skipped.ATTENDANCE.reason, /retained/);
  assert.match(result.skipped.PROFILE.reason, /Archive the employee/);
  assert.deepEqual(Object.keys(database.dump("notifications")), ["n4", "n2"]);
  untouched("payrollRecords", "employmentContracts", "attendanceRecords");
  assert.equal(database.dump("employees").EMP1.name, "Nila Fictional");
  await rejects(service.deleteSelectedData("EMP1", admin(), ["NOTIFICATIONS", "ALL_THE_THINGS"]), { statusCode: 400 });
  assert.equal(Object.keys(database.dump("notifications")).length, 2);
  assert.deepEqual(DATA_CATEGORIES.PAYROLL.deletable, false);
});

test("an archived employee's profile is deleted only when no payroll, contract or identity record needs it", async () => {
  // EMP1 has payroll, contracts and identity documents: archived, the profile is still kept.
  await service.archiveEmployee("EMP1", admin(), "Left the company");
  const blocked = await service.deleteSelectedData("EMP1", admin(), ["PROFILE"]);
  assert.deepEqual(blocked.deleted, {});
  assert.match(blocked.skipped.PROFILE.reason, /payroll records, employment contracts, identity documents must be retained/);
  assert.ok(database.dump("employees").EMP1);

  // EMP3 has none of them: archived first, then the profile and its email index go.
  assert.deepEqual((await service.deleteSelectedData("EMP3", admin(), ["PROFILE"])).skipped.PROFILE.reason, "Archive the employee before deleting the profile");
  await service.archiveEmployee("EMP3", admin(), "Duplicate record");
  const done = await service.deleteSelectedData("EMP3", admin(), ["PROFILE"]);
  assert.deepEqual(done.deleted, { PROFILE: 1 });
  assert.equal(database.dump("employees").EMP3, undefined);
  assert.equal(database.dump("employeeEmailIndexes")[employeeEmailIndexId("pia@example.test")], undefined);
  assert.ok(database.dump("employeeEmailIndexes")[employeeEmailIndexId("nila@example.test")], "another employee's index was removed");
});

test("Archive keeps all records, switches the login off, records who and why, and can be restored", async () => {
  const archived = await service.archiveEmployee("EMP1", admin(), "  Left the company  ");
  assert.deepEqual([archived.status, archived.loginDeactivated], ["Archived", true]);
  const stored = database.dump("employees").EMP1;
  assert.equal(stored.status, "Archived");
  assert.equal(stored.archiveReason, "Left the company");
  assert.equal(stored.archivedBy, "hana@example.test");
  assert.equal(stored.archivedAt, "2027-03-10T10:00:00.000Z");
  assert.equal(stored.name, "Nila Fictional");
  assert.equal(stored.accountNumber, "1234567890");
  assert.deepEqual(authCalls, [["uid-emp1", { disabled: true }]]);
  untouched("payrollRecords", "attendanceRecords", "leaveRequests", "employmentContracts", "employeeIdentityDocs", "personnelDocuments", "profilePhotos");
  await rejects(service.archiveEmployee("EMP1", admin()), { statusCode: 400 });
  assert.equal(auditEntries.at(-1).action, "EMPLOYEE_ARCHIVE_FAILED");

  const archivedList = await service.getArchivedEmployees(admin());
  assert.deepEqual(archivedList.map((employee) => employee.id), ["EMP1"]);
  assert.equal("uid" in archivedList[0], false);
  assert.equal("accountNumber" in archivedList[0], false);
  await rejects(service.getArchivedEmployees(admin({ role: "Employee" })), { statusCode: 403 });

  const restored = await service.restoreEmployee("EMP1", admin());
  assert.deepEqual([restored.status, restored.loginRestored], ["Active", true]);
  const back = database.dump("employees").EMP1;
  assert.equal(back.status, "Active");
  for (const key of ["archivedAt", "archivedBy", "archiveReason", "statusBeforeArchive"]) assert.equal(key in back, false, key);
  assert.equal(back.restoredBy, "hana@example.test");
  assert.equal(back.accountNumber, "1234567890");
  assert.deepEqual(authCalls.at(-1), ["uid-emp1", { disabled: false }]);
  untouched("payrollRecords", "attendanceRecords");
  assert.deepEqual(auditEntries.filter((entry) => !/FAILED$/.test(entry.action)).map((entry) => entry.action), ["EMPLOYEE_ARCHIVED", "EMPLOYEE_RESTORED"]);
  await rejects(service.restoreEmployee("EMP1", admin()), { statusCode: 400 });
});

test("an employee who was Not Active returns to Not Active, and a restore is refused when the email is taken", async () => {
  database.put("employees", "EMP2", { ...seed().employees.EMP2, status: "Not Active" });
  await service.archiveEmployee("EMP2", admin());
  await service.restoreEmployee("EMP2", admin());
  assert.equal(database.dump("employees").EMP2.status, "Not Active");

  await service.archiveEmployee("EMP3", admin());
  database.put("employees", "EMP9", { name: "Newer Person", email: "pia@example.test", role: "Employee", status: "Active" });
  await rejects(service.restoreEmployee("EMP3", admin()), { statusCode: 409 });
  assert.equal(database.dump("employees").EMP3.status, "Archived");
});

test("HR accounts: the last active one is protected", async () => {
  // Only HR1 is active; an HR2 who is signed in cannot remove it, because HR2 is the actor.
  database.put("employees", "HR2", { ...seed().employees.HR2, status: "Not Active" });
  const error = await service.archiveEmployee("HR1", admin({ id: "HR2" })).then(() => null, (thrown) => thrown);
  assert.equal(error.statusCode, 409);
  assert.match(error.message, /last active HR/);
  assert.equal(database.dump("employees").HR1.status, "Active");
  assert.deepEqual(authCalls, []);
  await rejects(service.deleteSelectedData("HR1", admin({ id: "HR2" }), ["LOGIN_ACCESS"]), { statusCode: 409 });
});

test("with two active HR accounts one can be archived by the other", async () => {
  const archived = await service.archiveEmployee("HR2", admin());
  assert.equal(archived.status, "Archived");
});

test("one failing step does not stop the others and its technical reason is not returned", async () => {
  authFails = true;
  const result = await service.deleteAllEligibleData("EMP1", admin());
  assert.equal(result.success, false);
  assert.deepEqual(result.errors, [{ category: "LOGIN_ACCESS", error: "This step could not be completed. It can be retried." }]);
  assert.equal(JSON.stringify(result).includes("secret internal failure"), false);
  assert.ok(logged.some((line) => line.includes("secret internal failure")), "the reason is kept in the server log");
  assert.deepEqual(result.deleted, { PROFILE_PHOTO: 1, PERSONNEL_DOCUMENTS: 2, NOTIFICATIONS: 1 });
  assert.equal(JSON.stringify(auditEntries).includes("secret internal failure"), false);
});

test("archiving still succeeds when the sign-in account cannot be switched off, and says so", async () => {
  authFails = true;
  const archived = await service.archiveEmployee("EMP1", admin());
  assert.deepEqual([archived.status, archived.loginDeactivated, archived.loginProblem], ["Archived", false, true]);
  assert.equal(database.dump("employees").EMP1.status, "Archived");
});

// ---- Direct deletion of a profile that nothing else refers to ----

test("the preview says whether the profile can be deleted directly and which records block it", async () => {
  const clean = await service.calculateDeletionImpact("EMP4");
  assert.deepEqual(clean.directDelete, { allowed: true, blockers: [], reason: undefined });
  const linked = await service.calculateDeletionImpact("EMP1");
  assert.equal(linked.directDelete.allowed, false);
  assert.deepEqual(linked.directDelete.blockers.map((blocker) => [blocker.id, blocker.count]).sort(), [
    ["ATTENDANCE", 3], ["CONTRACTS", 1], ["IDENTITY_DOCUMENTS", 1], ["LEAVE", 1], ["PAYROLL", 1], ["PERSONNEL_DOCUMENTS", 2], ["TICKETS", 1], ["WORK_REPORTS", 1],
  ]);
  assert.match(linked.directDelete.reason, /Archive, or Delete Selected Data/);
});

test("an employee with no linked records is deleted directly, without archiving first", async () => {
  const result = await service.deleteEmployeeProfile("EMP4", admin());
  assert.equal(result.success, true);
  assert.deepEqual([result.employeeName, result.employeeEmail, result.loginRemoved, result.notifications], ["Quin Clean", "quin@example.test", true, 1]);
  const stored = database.dump("employees");
  assert.equal(stored.EMP4, undefined);
  assert.equal(database.dump("employeeEmailIndexes")[employeeEmailIndexId("quin@example.test")], undefined);
  assert.equal(database.dump("profilePhotos").EMP4, undefined);
  assert.equal(Object.values(database.dump("notifications")).some((note) => note.recipientEmployeeId === "EMP4"), false);
  assert.deepEqual(authCalls, [["uid-emp4", "deleted"]]);
  // Other people and every record collection are untouched.
  for (const id of ["HR1", "HR2", "EMP1", "EMP2", "EMP3"]) assert.deepEqual(stored[id], seed().employees[id], id);
  untouched("attendanceRecords", "payrollRecords", "leaveRequests", "employmentContracts", "employeeIdentityDocs", "tickets", "workReports", "personnelDocuments");
  assert.equal(database.dump("notifications").n2.recipientEmployeeId, "EMP2");
  const entry = auditEntries.at(-1);
  assert.deepEqual([entry.action, entry.employeeId, entry.performedBy], ["EMPLOYEE_PROFILE_DELETED", "EMP4", "hana@example.test"]);
  assert.equal(entry.details.employeeEmail, "quin@example.test");
});

test("an employee without a sign-in account can be deleted directly too", async () => {
  const result = await service.deleteEmployeeProfile("EMP3", admin());
  assert.equal(result.success, true);
  assert.equal(database.dump("employees").EMP3, undefined);
  assert.deepEqual(authCalls, []);
});

test("each kind of linked record blocks the direct deletion and nothing is removed", async () => {
  const records = {
    payrollRecords: { employeeId: "EMP4", period: "2027-02" }, payrollCalculations: { employeeId: "EMP4" }, payslipShares: { employeeId: "EMP4" },
    attendanceRecords: { employeeId: "EMP4" }, attendanceMonthlySummaries: { employeeId: "EMP4" }, coverHoursRequests: { employeeId: "EMP4" },
    leaveRequests: { employeeId: "EMP4" }, employmentContracts: { partyType: "employee", partyId: "EMP4" }, employeeIdentityDocs: { employeeId: "EMP4" },
    tickets: { userId: "EMP4" }, workReports: { employeeId: "EMP4" }, personnelDocuments: { employeeId: "EMP4" },
  };
  for (const [collection, record] of Object.entries(records)) {
    database = createFakeFirestore(seed());
    service = build();
    database.put(collection, "linked1", record);
    const before = { employees: database.dump("employees"), indexes: database.dump("employeeEmailIndexes"), photos: database.dump("profilePhotos") };
    const error = await rejects(service.deleteEmployeeProfile("EMP4", admin()), { statusCode: 409, code: "LINKED_RECORDS" });
    assert.ok(error.details.blockers.length >= 1, collection);
    assert.match(error.message, /Archive, or Delete Selected Data/, collection);
    assert.deepEqual({ employees: database.dump("employees"), indexes: database.dump("employeeEmailIndexes"), photos: database.dump("profilePhotos") }, before, collection);
    assert.equal(database.dump(collection).linked1 !== undefined, true, collection);
    assert.deepEqual(authCalls, [], collection);
  }
});

test("attendance and payroll records block deletion of a seeded employee and are never touched", async () => {
  const error = await rejects(service.deleteEmployeeProfile("EMP1", admin()), { statusCode: 409, code: "LINKED_RECORDS" });
  assert.deepEqual(error.details.blockers.map((blocker) => blocker.id).sort(), ["ATTENDANCE", "CONTRACTS", "IDENTITY_DOCUMENTS", "LEAVE", "PAYROLL", "PERSONNEL_DOCUMENTS", "TICKETS", "WORK_REPORTS"]);
  untouched("employees", "attendanceRecords", "attendanceMonthlySummaries", "payrollRecords", "leaveRequests", "employmentContracts", "employeeIdentityDocs", "tickets", "workReports", "personnelDocuments", "profilePhotos", "notifications");
  assert.deepEqual(authCalls, []);
  assert.equal(auditEntries.at(-1).action, "EMPLOYEE_PROFILE_DELETION_FAILED");
});

test("direct deletion is refused for non-HR users, stale passwords, your own account and the last active HR account", async () => {
  await rejects(service.deleteEmployeeProfile("EMP4", admin({ role: "Employee" })), { statusCode: 403 });
  await rejects(service.deleteEmployeeProfile("EMP4", undefined), { statusCode: 403 });
  await rejects(service.deleteEmployeeProfile("EMP4", admin({ auth_time: STALE })), { statusCode: 403, code: "REAUTH_REQUIRED" });
  await rejects(service.deleteEmployeeProfile("EMP4", admin({ auth_time: undefined })), { statusCode: 403, code: "REAUTH_REQUIRED" });
  await rejects(service.deleteEmployeeProfile("HR1", admin()), { statusCode: 400 });
  database.put("employees", "HR2", { ...seed().employees.HR2, status: "Not Active" });
  const last = await rejects(service.deleteEmployeeProfile("HR1", admin({ id: "HR2" })), { statusCode: 409 });
  assert.match(last.message, /last active HR/);
  assert.equal(database.dump("employees").EMP4.name, "Quin Clean");
  assert.equal(database.dump("employees").HR1.status, "Active");
  assert.deepEqual(authCalls, []);
});

test("deleting the same employee twice succeeds once and then reports it is gone", async () => {
  await service.deleteEmployeeProfile("EMP4", admin());
  await rejects(service.deleteEmployeeProfile("EMP4", admin()), { statusCode: 404 });
  assert.equal(authCalls.length, 1);
  assert.deepEqual(auditEntries.filter((entry) => entry.action === "EMPLOYEE_PROFILE_DELETED").length, 1);
  await rejects(service.deleteEmployeeProfile("NOPE", admin()), { statusCode: 404 });
});

test("two simultaneous direct deletions delete once", async () => {
  const outcomes = await Promise.allSettled([service.deleteEmployeeProfile("EMP4", admin()), service.deleteEmployeeProfile("EMP4", admin())]);
  assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
  assert.equal(authCalls.filter(([, change]) => change === "deleted").length, 1);
});

test("if the sign-in account cannot be removed the profile stays deleted, the login is switched off and it is reported", async () => {
  deleteFails = true;
  const result = await service.deleteEmployeeProfile("EMP4", admin());
  assert.deepEqual([result.success, result.loginRemoved, result.loginDisabled, result.loginProblem], [true, false, true, false]);
  assert.deepEqual(authCalls, [["uid-emp4", { disabled: true }]]);
  assert.equal(JSON.stringify(result).includes("secret delete failure"), false);
  assert.equal(database.dump("employees").EMP4, undefined);
  assert.equal(auditEntries.at(-1).details.loginDisabled, true);
  deleteFails = true; authFails = true;
  const second = build();
  database.put("employees", "EMP5", { name: "Rae Clean", email: "rae@example.test", role: "Employee", status: "Active", uid: "uid-emp5" });
  const both = await second.deleteEmployeeProfile("EMP5", admin());
  assert.deepEqual([both.loginRemoved, both.loginDisabled, both.loginProblem], [false, false, true]);
});

test("a record added after the preview still blocks the deletion", async () => {
  const preview = await service.calculateDeletionImpact("EMP4");
  assert.equal(preview.directDelete.allowed, true);
  database.put("attendanceRecords", "late", { employeeId: "EMP4", date: "2027-03-09" });
  await rejects(service.deleteEmployeeProfile("EMP4", admin()), { statusCode: 409, code: "LINKED_RECORDS" });
  assert.ok(database.dump("employees").EMP4);
});

// ---- Stored files of personnel documents, and the stricter password proof ----

test("deleting personnel documents removes each stored file, only the employee's own, then the record", async () => {
  const result = await service.deleteSelectedData("EMP1", admin(), ["PERSONNEL_DOCUMENTS"]);
  assert.equal(result.deleted.PERSONNEL_DOCUMENTS, 2);
  assert.deepEqual(storageDeletes, ["employees/EMP1/documents/u1/cv.pdf"]);
  assert.deepEqual(Object.keys(database.dump("personnelDocuments")), ["d3"]);
  assert.equal(database.dump("personnelDocuments").d3.storagePath, "employees/EMP2/documents/u3/cv.pdf");
});

test("a stored file that cannot be deleted keeps its record, is reported, and a retry finishes the job", async () => {
  storageFailures.add("employees/EMP1/documents/u1/cv.pdf");
  const first = await service.deleteSelectedData("EMP1", admin(), ["PERSONNEL_DOCUMENTS"]);
  assert.equal(first.success, false);
  assert.equal(first.deleted.PERSONNEL_DOCUMENTS, 1);
  assert.match(first.errors[0].error, /1 of 2 documents could not be removed because the stored file could not be deleted/);
  assert.equal(JSON.stringify(first).includes("secret storage failure"), false);
  assert.deepEqual(Object.keys(database.dump("personnelDocuments")).sort(), ["d1", "d3"]); // the record that points at the file is kept
  assert.ok(logged.some((line) => line.includes("secret storage failure")));

  storageFailures.clear();
  const retry = await service.deleteSelectedData("EMP1", admin(), ["PERSONNEL_DOCUMENTS"]);
  assert.equal(retry.success, true);
  assert.deepEqual(storageDeletes, ["employees/EMP1/documents/u1/cv.pdf"]); // only the file that was left
  assert.deepEqual(Object.keys(database.dump("personnelDocuments")), ["d3"]);
});

test("a stored path outside the employee's own document folder is never deleted", async () => {
  database.put("personnelDocuments", "bad1", { employeeId: "EMP1", storagePath: "employees/EMP2/documents/u3/cv.pdf" });
  database.put("personnelDocuments", "bad2", { employeeId: "EMP1", storagePath: "employees/EMP1/documents/../../EMP2/identity/x.png" });
  database.put("personnelDocuments", "bad3", { employeeId: "EMP1", storagePath: "employees/EMP1/identity/u9/id.png" });
  const result = await service.deleteSelectedData("EMP1", admin(), ["PERSONNEL_DOCUMENTS"]);
  assert.equal(result.success, false);
  assert.deepEqual(storageDeletes, ["employees/EMP1/documents/u1/cv.pdf"]);
  assert.deepEqual(Object.keys(database.dump("personnelDocuments")).sort(), ["bad1", "bad2", "bad3", "d3"]);
});

test("a recent sign-in is not password confirmation unless the password provider was used", async () => {
  for (const firebase of [undefined, {}, { sign_in_provider: "custom" }, { sign_in_provider: "google.com" }]) {
    await rejects(service.deleteEmployeeProfile("EMP4", admin({ firebase })), { statusCode: 403, code: "REAUTH_REQUIRED" });
    await rejects(service.archiveEmployee("EMP4", admin({ firebase })), { statusCode: 403, code: "REAUTH_REQUIRED" });
  }
  assert.equal(database.dump("employees").EMP4.status, "Active");
});

test("the result of a direct delete says when something that should have gone with the profile remains", async () => {
  const clean = await service.deleteEmployeeProfile("EMP4", admin());
  assert.equal(clean.complete, true);
  database = createFakeFirestore(seed());
  service = build();
  deleteFails = true;
  const partial = await service.deleteEmployeeProfile("EMP4", admin());
  assert.equal(partial.success, true);
  assert.equal(partial.complete, false);
  assert.equal(partial.loginDisabled, true);
});

test("audit entries never hold an undefined value, which real Firestore refuses and the audit log would silently drop", async () => {
  const noUndefined = (value, where) => {
    assert.notEqual(value, undefined, where);
    if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) noUndefined(item, `${where}.${key}`);
  };
  await rejects(service.deleteEmployeeProfile("EMP1", admin()), { statusCode: 409 }); // refused: blockers, no error code details
  await rejects(service.deleteEmployeeProfile("NOPE", admin()), { statusCode: 404 });
  await rejects(service.archiveEmployee("EMP3", admin({ role: "Employee" })), { statusCode: 403 });
  await service.deleteEmployeeProfile("EMP4", admin());
  await service.archiveEmployee("EMP2", admin());
  await service.restoreEmployee("EMP2", admin()); // restore of an employee archived just now: some fields may be missing
  await service.deleteAllEligibleData("EMP3", admin());
  assert.ok(auditEntries.length >= 6);
  auditEntries.forEach((entry, index) => noUndefined(entry, `audit[${index}]`));
});
