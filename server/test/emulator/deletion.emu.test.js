// Employee deletion, archive and restore against the Firebase EMULATORS (Firestore, Authentication
// and Cloud Storage running on this computer, project "demo-hrms-test"). The real service code runs
// with the real Firebase Admin SDK; only the servers behind it are local. Fictional data only.
//
// This is NOT a test of the real Firebase project: nothing here connects to it.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth, storageBucket } = await import("../../config/firebase.js");
const { createEmployeeDeletionService } = await import("../../services/employeeDeletionService.js");
const { logAudit } = await import("../../services/auditService.js");
const { employeeEmailIndexId } = await import("../../utils/employeeDirectory.js");
const { deleteFromStorage } = await import("../../utils/storageUtils.js");

await assertEmulatorOnly({ firestore, firebaseAuth });

const PASSWORD = "Test-pass-12345";
const FRESH = () => Date.now() / 1000 - 30;
const admin = (overrides = {}) => ({ id: "HR1", role: "HR", email: "hana@example.test", auth_time: FRESH(), firebase: { sign_in_provider: "password" }, ...overrides });

const wipe = async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`http://${hosts.auth}/emulator/v1/projects/${EMULATOR_PROJECT}/accounts`, { method: "DELETE" });
  const [files] = await storageBucket.getFiles();
  await Promise.all(files.map((file) => file.delete()));
};

const people = {
  HR1: { name: "Hana Admin", email: "hana@example.test", role: "HR", status: "Active" },
  HR2: { name: "Hugo Second", email: "hugo@example.test", role: "HR", status: "Active" },
  EMP1: { name: "Nila Fictional", email: "nila@example.test", role: "Employee", status: "Active" },
  EMP2: { name: "Omar Placeholder", email: "omar@example.test", role: "Employee", status: "Active" },
  EMP4: { name: "Quin Clean", email: "quin@example.test", role: "Employee", status: "Active" },
};
const uids = {};

const seed = async () => {
  for (const [id, person] of Object.entries(people)) {
    const user = await firebaseAuth.createUser({ email: person.email, password: PASSWORD, displayName: person.name });
    uids[id] = user.uid;
    await firestore.collection("employees").doc(id).set({ ...person, uid: user.uid });
    await firestore.collection("employeeEmailIndexes").doc(employeeEmailIndexId(person.email)).set({ employeeId: id });
    await firestore.collection("profilePhotos").doc(id).set({ mime: "image/png", data: `photo-of-${id}` });
    await firestore.collection("notifications").add({ recipientEmployeeId: id, title: "Hello" });
  }
  // Records of Nila (EMP1) that must always be kept.
  const db = firestore;
  await db.collection("attendanceRecords").doc("EMP1_2027-01-04").set({ employeeId: "EMP1", date: "2027-01-04" });
  await db.collection("attendanceMonthlySummaries").doc("EMP1_2027-01").set({ employeeId: "EMP1", period: "2027-01" });
  await db.collection("payrollRecords").doc("EMP1_2027-01").set({ employeeId: "EMP1", period: "2027-01", netPay: 100000 });
  await db.collection("leaveRequests").doc("l1").set({ employeeId: "EMP1", status: "Approved" });
  await db.collection("employmentContracts").doc("c1").set({ partyType: "employee", partyId: "EMP1" });
  await db.collection("employeeIdentityDocs").doc("i1").set({ employeeId: "EMP1", type: "NIC" });
  await db.collection("tickets").doc("t1").set({ userId: "EMP1", subject: "Laptop" });
  await db.collection("workReports").doc("w1").set({ employeeId: "EMP1", month: 1, year: 2027 });
};

const PROTECTED = ["attendanceRecords", "attendanceMonthlySummaries", "payrollRecords", "leaveRequests", "employmentContracts", "employeeIdentityDocs", "tickets", "workReports"];
const dumpCollection = async (name) => Object.fromEntries((await firestore.collection(name).get()).docs.map((doc) => [doc.id, doc.data()]));
let protectedBefore;
const snapshotProtected = async () => Object.fromEntries(await Promise.all(PROTECTED.map(async (name) => [name, await dumpCollection(name)])));
const assertProtectedUntouched = async () => assert.deepEqual(await snapshotProtected(), protectedBefore, "a protected record changed");

const userExists = async (uid) => firebaseAuth.getUser(uid).then(() => true, (error) => { if (error.code === "auth/user-not-found") return false; throw error; });
const exists = async (collection, id) => (await firestore.collection(collection).doc(id).get()).exists;
const auditActions = async () => (await firestore.collection("employeeAuditLog").get()).docs.map((doc) => doc.data()).map((entry) => `${entry.action}:${entry.employeeId}`);
const rejects = async (promise, expected) => {
  const error = await promise.then(() => null, (thrown) => thrown);
  assert.ok(error, "expected an error");
  for (const [key, value] of Object.entries(expected)) assert.equal(error[key], value, `${key}: ${error.message}`);
  return error;
};

let logged;
const build = ({ authAdmin = firebaseAuth, database = firestore, deleteStoredFile = deleteFromStorage } = {}) =>
  createEmployeeDeletionService({ database, authAdmin, audit: logAudit, deleteStoredFile, log: (...parts) => logged.push(parts.join(" ")) });
let service;

beforeEach(async () => {
  await wipe();
  await seed();
  protectedBefore = await snapshotProtected();
  logged = [];
  service = build();
});

test("[emulator] the tests run against the local emulators and the demo project only", async () => {
  assert.equal(firestore._settings.projectId, EMULATOR_PROJECT);
  assert.match(firestore._settings.servicePath, /127\.0\.0\.1|localhost/);
  assert.equal(storageBucket.name, `${EMULATOR_PROJECT}.appspot.com`);
});

test("[emulator] a profile with no linked records is deleted: profile, email index, photo, notifications, sign-in account; audit written", async () => {
  const result = await service.deleteEmployeeProfile("EMP4", admin());
  assert.deepEqual([result.success, result.complete, result.loginRemoved, result.notifications], [true, true, true, 1]);

  assert.equal(await exists("employees", "EMP4"), false);
  assert.equal(await exists("employeeEmailIndexes", employeeEmailIndexId("quin@example.test")), false);
  assert.equal(await exists("profilePhotos", "EMP4"), false);
  const notes = Object.values(await dumpCollection("notifications"));
  assert.equal(notes.some((note) => note.recipientEmployeeId === "EMP4"), false);
  assert.equal(notes.length, 4, "other people's notifications were touched");
  assert.equal(await userExists(uids.EMP4), false, "the sign-in account should be gone");

  // Everyone else is untouched, including their sign-in accounts and photos.
  for (const id of ["HR1", "HR2", "EMP1", "EMP2"]) {
    assert.equal(await exists("employees", id), true, id);
    assert.equal(await exists("profilePhotos", id), true, id);
    assert.equal(await userExists(uids[id]), true, id);
  }
  await assertProtectedUntouched();
  assert.ok((await auditActions()).includes("EMPLOYEE_PROFILE_DELETED:EMP4"));
  const entry = (await firestore.collection("employeeAuditLog").get()).docs.map((doc) => doc.data()).find((item) => item.action === "EMPLOYEE_PROFILE_DELETED");
  assert.deepEqual([entry.performedBy, entry.details.employeeEmail], ["hana@example.test", "quin@example.test"]);
});

test("[emulator] every kind of linked record blocks the direct deletion, using real Firestore queries and transactions", async () => {
  const records = {
    payrollRecords: { employeeId: "EMP4" }, payrollCalculations: { employeeId: "EMP4" }, payslipShares: { employeeId: "EMP4" },
    attendanceRecords: { employeeId: "EMP4" }, attendanceMonthlySummaries: { employeeId: "EMP4" }, coverHoursRequests: { employeeId: "EMP4" },
    leaveRequests: { employeeId: "EMP4" }, employmentContracts: { partyType: "employee", partyId: "EMP4" }, employeeIdentityDocs: { employeeId: "EMP4" },
    tickets: { userId: "EMP4" }, workReports: { employeeId: "EMP4" }, personnelDocuments: { employeeId: "EMP4" },
  };
  for (const [collection, record] of Object.entries(records)) {
    await firestore.collection(collection).doc("linked-test").set(record);
    const error = await rejects(service.deleteEmployeeProfile("EMP4", admin()), { statusCode: 409, code: "LINKED_RECORDS" });
    assert.ok(error.details.blockers.length >= 1, collection);
    assert.equal(await exists("employees", "EMP4"), true, collection);
    assert.equal(await exists("employeeEmailIndexes", employeeEmailIndexId("quin@example.test")), true, collection);
    assert.equal(await exists("profilePhotos", "EMP4"), true, collection);
    assert.equal(await userExists(uids.EMP4), true, collection);
    await firestore.collection(collection).doc("linked-test").delete();
  }
  assert.ok((await auditActions()).filter((entry) => entry === "EMPLOYEE_PROFILE_DELETION_FAILED:EMP4").length >= 12);
  await assertProtectedUntouched();
});

test("[emulator] Nila, who has attendance, payroll and the other protected records, cannot be deleted and nothing of hers changes", async () => {
  const error = await rejects(service.deleteEmployeeProfile("EMP1", admin()), { statusCode: 409, code: "LINKED_RECORDS" });
  assert.deepEqual(error.details.blockers.map((blocker) => blocker.id).sort(), ["ATTENDANCE", "CONTRACTS", "IDENTITY_DOCUMENTS", "LEAVE", "PAYROLL", "TICKETS", "WORK_REPORTS"]);
  assert.equal(await exists("employees", "EMP1"), true);
  assert.equal(await userExists(uids.EMP1), true);
  await assertProtectedUntouched();
});

test("[emulator] when the sign-in account cannot be deleted it is disabled instead, and the result says the clean-up is incomplete", async () => {
  const failing = { deleteUser: async () => { throw Object.assign(new Error("injected failure"), { code: "auth/internal-error" }); }, updateUser: (uid, change) => firebaseAuth.updateUser(uid, change) };
  const result = await build({ authAdmin: failing }).deleteEmployeeProfile("EMP4", admin());
  assert.deepEqual([result.success, result.complete, result.loginRemoved, result.loginDisabled, result.loginProblem], [true, false, false, true, false]);
  assert.equal(await exists("employees", "EMP4"), false);
  assert.equal((await firebaseAuth.getUser(uids.EMP4)).disabled, true, "the account should be disabled in Authentication");
  const entry = (await firestore.collection("employeeAuditLog").get()).docs.map((doc) => doc.data()).find((item) => item.action === "EMPLOYEE_PROFILE_DELETED");
  assert.equal(entry.details.loginDisabled, true);
});

test("[emulator] a transaction that fails part-way leaves everything in place, and a retry then succeeds", async () => {
  let attempts = 0;
  const flaky = {
    collection: (name) => firestore.collection(name),
    runTransaction: (work) => firestore.runTransaction(async (transaction) => {
      const value = await work(transaction); // the deletes are queued inside the transaction...
      attempts += 1;
      if (attempts === 1) throw Object.assign(new Error("injected failure before commit"), { statusCode: 503 }); // ...but it never commits
      return value;
    }),
  };
  await rejects(build({ database: flaky }).deleteEmployeeProfile("EMP4", admin()), { statusCode: 503 });
  assert.equal(await exists("employees", "EMP4"), true, "the profile was deleted although the transaction failed");
  assert.equal(await exists("employeeEmailIndexes", employeeEmailIndexId("quin@example.test")), true);
  assert.equal(await exists("profilePhotos", "EMP4"), true);
  assert.equal(await userExists(uids.EMP4), true, "the sign-in account was removed before the profile");
  assert.ok((await auditActions()).includes("EMPLOYEE_PROFILE_DELETION_FAILED:EMP4"));

  const retry = await build({ database: flaky }).deleteEmployeeProfile("EMP4", admin());
  assert.equal(retry.success, true);
  assert.equal(await exists("employees", "EMP4"), false);
  assert.equal(await userExists(uids.EMP4), false);
});

test("[emulator] a record added after the preview still stops the deletion, and the preview then lists it", async () => {
  assert.equal((await service.calculateDeletionImpact("EMP4")).directDelete.allowed, true);
  await firestore.collection("attendanceRecords").doc("EMP4_2027-03-09").set({ employeeId: "EMP4", date: "2027-03-09" });
  await rejects(service.deleteEmployeeProfile("EMP4", admin()), { statusCode: 409, code: "LINKED_RECORDS" });
  assert.equal(await exists("employees", "EMP4"), true);
  assert.equal(await userExists(uids.EMP4), true);
  const preview = await service.calculateDeletionImpact("EMP4");
  assert.deepEqual(preview.directDelete.blockers.map((blocker) => [blocker.id, blocker.count]), [["ATTENDANCE", 1]]);
});

test("[emulator] two simultaneous deletions of the same employee: one succeeds, the other is refused, one audit entry, one account removal", async () => {
  const outcomes = await Promise.allSettled([service.deleteEmployeeProfile("EMP4", admin()), service.deleteEmployeeProfile("EMP4", admin())]);
  assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1, JSON.stringify(outcomes.map((outcome) => outcome.reason?.message)));
  const refused = outcomes.find((outcome) => outcome.status === "rejected");
  assert.equal(refused.reason.statusCode, 404);
  assert.equal(await exists("employees", "EMP4"), false);
  assert.equal(await userExists(uids.EMP4), false);
  assert.equal((await auditActions()).filter((entry) => entry === "EMPLOYEE_PROFILE_DELETED:EMP4").length, 1);

  await rejects(service.deleteEmployeeProfile("EMP4", admin()), { statusCode: 404 }); // and later duplicates
  assert.equal((await auditActions()).filter((entry) => entry === "EMPLOYEE_PROFILE_DELETED:EMP4").length, 1);
  await assertProtectedUntouched();
});

test("[emulator] your own account, the last active HR account, non-HR users and stale or non-password proof are all refused", async () => {
  await rejects(service.deleteEmployeeProfile("HR1", admin()), { statusCode: 400 });
  await rejects(service.deleteEmployeeProfile("EMP4", admin({ role: "Employee" })), { statusCode: 403 });
  await rejects(service.deleteEmployeeProfile("EMP4", admin({ auth_time: Date.now() / 1000 - 3600 })), { statusCode: 403, code: "REAUTH_REQUIRED" });
  await rejects(service.deleteEmployeeProfile("EMP4", admin({ firebase: { sign_in_provider: "custom" } })), { statusCode: 403, code: "REAUTH_REQUIRED" });
  await firestore.collection("employees").doc("HR2").update({ status: "Not Active" });
  const last = await rejects(service.deleteEmployeeProfile("HR1", admin({ id: "HR2" })), { statusCode: 409 });
  assert.match(last.message, /last active HR/);
  for (const id of ["HR1", "EMP4"]) {
    assert.equal(await exists("employees", id), true, id);
    assert.equal(await userExists(uids[id]), true, id);
  }
});

test("[emulator] Delete All Eligible and Delete Selected remove only what they should and keep every protected record", async () => {
  const all = await service.deleteAllEligibleData("EMP1", admin());
  assert.equal(all.success, true);
  assert.equal(await exists("profilePhotos", "EMP1"), false);
  assert.equal((await firebaseAuth.getUser(uids.EMP1)).disabled, true);
  assert.equal(await exists("employees", "EMP1"), true, "the profile is not removed by Delete All");
  assert.equal(await exists("profilePhotos", "EMP2"), true);
  await assertProtectedUntouched();

  const selected = await service.deleteSelectedData("EMP2", admin(), ["NOTIFICATIONS", "PAYROLL", "ATTENDANCE"]);
  assert.deepEqual(Object.keys(selected.deleted), ["NOTIFICATIONS"]);
  assert.deepEqual(Object.keys(selected.skipped).sort(), ["ATTENDANCE", "PAYROLL"]);
  await assertProtectedUntouched();
});

test("[emulator] archive and restore work in real transactions and switch the sign-in account off and on", async () => {
  const archived = await service.archiveEmployee("EMP2", admin(), "left the company");
  assert.equal(archived.status, "Archived");
  assert.equal((await firebaseAuth.getUser(uids.EMP2)).disabled, true);
  assert.equal((await firestore.collection("employees").doc("EMP2").get()).data().status, "Archived");
  await rejects(service.archiveEmployee("EMP2", admin()), { statusCode: 400 });

  const restored = await service.restoreEmployee("EMP2", admin());
  assert.equal(restored.status, "Active");
  assert.equal((await firebaseAuth.getUser(uids.EMP2)).disabled, false);
  const entries = await auditActions();
  assert.ok(entries.includes("EMPLOYEE_ARCHIVED:EMP2") && entries.includes("EMPLOYEE_RESTORED:EMP2"));
});

// ---- Stored files (Cloud Storage emulator) ----

const putFile = (path) => storageBucket.file(path).save(Buffer.from(`content of ${path}`), { resumable: false });
const fileExists = async (path) => (await storageBucket.file(path).exists())[0];

test("[emulator] personnel documents: the stored file and its record go together, other files stay, a failed file keeps its record and can be retried", async () => {
  const own = ["employees/EMP2/documents/u1/cv.pdf", "employees/EMP2/documents/u2/contract-copy.pdf"];
  const unrelated = ["employees/EMP1/documents/u3/cv.pdf", "employees/EMP2/identity/u4/nic.png", "employees/EMP2/other/u5/x.txt"];
  for (const path of [...own, ...unrelated]) await putFile(path);
  await firestore.collection("personnelDocuments").doc("pd1").set({ employeeId: "EMP2", title: "CV", storagePath: own[0] });
  await firestore.collection("personnelDocuments").doc("pd2").set({ employeeId: "EMP2", title: "Copy", storagePath: own[1] });
  await firestore.collection("personnelDocuments").doc("pd3").set({ employeeId: "EMP2", title: "No file", storagePath: null, fileData: "base64" });
  await firestore.collection("personnelDocuments").doc("pd4").set({ employeeId: "EMP1", title: "Nila CV", storagePath: unrelated[0] });

  // The second file cannot be deleted this time.
  const failing = build({ deleteStoredFile: async (path) => { if (path === own[1]) throw new Error("injected storage failure"); return deleteFromStorage(path); } });
  const first = await failing.deleteSelectedData("EMP2", admin(), ["PERSONNEL_DOCUMENTS"]);
  assert.equal(first.success, false);
  assert.equal(first.deleted.PERSONNEL_DOCUMENTS, 2);
  assert.match(first.errors[0].error, /1 of 3 documents could not be removed/);
  assert.equal(await fileExists(own[0]), false);
  assert.equal(await fileExists(own[1]), true, "the file that could not be deleted must still be there");
  assert.deepEqual(Object.keys(await dumpCollection("personnelDocuments")).sort(), ["pd2", "pd4"], "its record must be kept so it can be retried");

  const retry = await service.deleteSelectedData("EMP2", admin(), ["PERSONNEL_DOCUMENTS"]);
  assert.equal(retry.success, true);
  assert.equal(await fileExists(own[1]), false);
  assert.deepEqual(Object.keys(await dumpCollection("personnelDocuments")), ["pd4"]);
  for (const path of unrelated) assert.equal(await fileExists(path), true, `${path} must not be deleted`);
  const again = await service.deleteSelectedData("EMP2", admin(), ["PERSONNEL_DOCUMENTS"]); // nothing left: harmless
  assert.equal(again.success, true);
});

test("[emulator] a record pointing at a file that is already gone is cleaned up, and a path outside the employee's folder is never touched", async () => {
  await putFile("employees/EMP1/documents/u9/keep.pdf");
  await firestore.collection("personnelDocuments").doc("gone").set({ employeeId: "EMP2", storagePath: "employees/EMP2/documents/missing/file.pdf" });
  await firestore.collection("personnelDocuments").doc("foreign").set({ employeeId: "EMP2", storagePath: "employees/EMP1/documents/u9/keep.pdf" });
  const result = await service.deleteSelectedData("EMP2", admin(), ["PERSONNEL_DOCUMENTS"]);
  assert.equal(result.success, false);
  assert.equal(await exists("personnelDocuments", "gone"), false);
  assert.equal(await exists("personnelDocuments", "foreign"), true);
  assert.equal(await fileExists("employees/EMP1/documents/u9/keep.pdf"), true);
});

test("[emulator] the profile photo is a Firestore document (not a Storage file) and is removed with the profile", async () => {
  assert.equal((await firestore.collection("profilePhotos").doc("EMP4").get()).data().data, "photo-of-EMP4");
  const [before] = await storageBucket.getFiles({ prefix: "profilePhotos" });
  assert.equal(before.length, 0, "profile photos are not kept in Cloud Storage");
  await service.deleteEmployeeProfile("EMP4", admin());
  assert.equal(await exists("profilePhotos", "EMP4"), false);
});
