/**
 * Employee Deletion Management Service
 *
 * Archives employees, deletes the data that may be deleted, and restores archived employees.
 *
 * SAFETY RULES
 * - Payroll, attendance, leave, contracts, identity documents, tickets and work reports are
 *   never deleted by this service. They are counted and reported as retained.
 * - Only HR may use it, and only after a recent password confirmation (checked again here).
 * - You cannot archive, delete or lock out your own account, nor the last active HR account.
 * - An employee profile can be deleted only when the employee is archived and has no payroll,
 *   contract or identity-document records (those need the profile to stay readable).
 * - "Login access" is switched off (the sign-in account is disabled); it is not erased.
 * - Every attempt, successful or not, is written to the employee audit log.
 * - A failing step never stops the others; it is reported without technical details.
 *
 * The database, the sign-in service and the audit log are passed in so the service can be
 * tested against an in-memory database. The exports at the bottom use the real ones.
 */

import { leaveLinkRevoker } from "./leaveLinkRevocation.js";
import { firestore, firebaseAuth } from "../config/firebase.js";
import { logAudit } from "./auditService.js";
import { employeeEmailIndexId } from "../utils/employeeDirectory.js";
import { endDateAtArchive, endDateOf } from "../utils/employmentEnd.js";
import { officialDateOf } from "../utils/officialTime.js";
import { hasRecentPasswordProof } from "../utils/passwordProof.js";
import { deleteFromStorage } from "../utils/storageUtils.js";

/**
 * Proof that the signed-in HR user has just typed their password. The sign-in token is verified by
 * Firebase on every request (signature, expiry); its auth_time is when the password was last
 * checked and its sign-in provider must be "password". Nothing the browser says about a password
 * is believed: only a token Firebase issued after a real re-authentication carries a recent
 * auth_time.
 */
export { hasRecentPasswordProof };

/** Data categories and their retention rules. */
export const DATA_CATEGORIES = {
  PROFILE: {
    id: "PROFILE",
    name: "Employee Profile",
    description: "Core employee record and personal information",
    deletable: true,
    requiresConfirmation: true,
  },
  PROFILE_PHOTO: {
    id: "PROFILE_PHOTO",
    name: "Profile Photo",
    description: "Employee profile picture",
    deletable: true,
    requiresConfirmation: false,
  },
  PERSONNEL_DOCUMENTS: {
    id: "PERSONNEL_DOCUMENTS",
    name: "Personnel Documents",
    description: "Documents uploaded to the personnel file (non-legal)",
    deletable: true,
    requiresConfirmation: false,
  },
  NOTIFICATIONS: {
    id: "NOTIFICATIONS",
    name: "Notifications",
    description: "Notifications sent to this employee",
    deletable: true,
    requiresConfirmation: false,
  },
  TICKETS: {
    id: "TICKETS",
    name: "Support Tickets",
    description: "Support tickets raised by this employee",
    deletable: false,
    archivable: true,
    reason: "Support tickets are retained for audit purposes",
  },
  WORK_REPORTS: {
    id: "WORK_REPORTS",
    name: "Work Reports",
    description: "Work reports submitted by this employee",
    deletable: false,
    archivable: true,
    reason: "Work reports are retained for business records",
  },
  ATTENDANCE: {
    id: "ATTENDANCE",
    name: "Attendance Records",
    description: "Historical attendance and time tracking",
    deletable: false,
    archivable: true,
    reason: "Attendance records are retained for audit and compliance",
  },
  LEAVE: {
    id: "LEAVE",
    name: "Leave Records",
    description: "Leave requests and approvals",
    deletable: false,
    archivable: true,
    reason: "Leave records are retained for audit and approval history",
  },
  PAYROLL: {
    id: "PAYROLL",
    name: "Payroll Records",
    description: "Salary, payments, and payroll history",
    deletable: false,
    archivable: false,
    reason: "Payroll records must be retained for legal and tax compliance",
  },
  CONTRACTS: {
    id: "CONTRACTS",
    name: "Employment Contracts",
    description: "Employment agreements and contract documents",
    deletable: false,
    archivable: false,
    reason: "Contracts must be retained for legal compliance",
  },
  IDENTITY_DOCUMENTS: {
    id: "IDENTITY_DOCUMENTS",
    name: "Identity Documents",
    description: "Government IDs and identity verification documents",
    deletable: false,
    archivable: false,
    reason: "Identity documents must be retained for legal compliance",
  },
  LOGIN_ACCESS: {
    id: "LOGIN_ACCESS",
    name: "Login Access",
    description: "Sign-in account (switched off, not erased)",
    deletable: true,
    requiresConfirmation: true,
  },
};

/** Categories that must stay readable alongside the employee profile. */
const PROFILE_DEPENDENT = ["PAYROLL", "CONTRACTS", "IDENTITY_DOCUMENTS"];

/**
 * Records that stop a direct profile deletion. Profile photo, notifications and the sign-in
 * account are not here: they belong to the profile and go with it.
 */
export const DIRECT_DELETE_BLOCKERS = [
  "PAYROLL", "ATTENDANCE", "LEAVE", "CONTRACTS", "IDENTITY_DOCUMENTS", "TICKETS", "WORK_REPORTS", "PERSONNEL_DOCUMENTS",
];

const linkedRecordsMessage = (blockers) =>
  `This employee has linked records (${blockers.map((blocker) => `${blocker.name.toLowerCase()}: ${blocker.count}`).join(", ")}). ` +
  "Use Archive, or Delete Selected Data, instead of deleting the profile directly.";

/** Personnel files in Cloud Storage live under this prefix; nothing else is ever deleted by path. */
const personnelFilePrefix = (employeeId) => `employees/${employeeId}/documents/`;
const isOwnPersonnelFile = (employeeId, path) =>
  typeof path === "string" && path.startsWith(personnelFilePrefix(employeeId)) && !path.split("/").some((part) => part === ".." || part === ".") && path.length > personnelFilePrefix(employeeId).length;

const failure = (message, statusCode, code, details) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}), ...(details ? { details } : {}) });

/** What a user is told when one step fails; the technical reason stays in the server log. */
const STEP_FAILED = "This step could not be completed. It can be retried.";

/**
 * Firestore refuses a document with an "undefined" field, and the audit log swallows such failures,
 * so an entry holding one would silently never be written. Drop them before logging.
 */
const withoutUndefined = (value) => {
  if (Array.isArray(value)) return value.map(withoutUndefined);
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => [key, withoutUndefined(item)]));
  }
  return value;
};

export const createEmployeeDeletionService = ({
  database,
  authAdmin,
  audit: writeAudit = logAudit,
  // Removes one Cloud Storage file; a file that is already gone is not an error.
  deleteStoredFile = deleteFromStorage,
  now = () => Date.now(),
  log = (...parts) => console.error(...parts),
}) => {
  const audit = (entry) => writeAudit(withoutUndefined(entry));
  const employees = database.collection("employees");
  const employeeEmailIndexes = database.collection("employeeEmailIndexes");
  const profilePhotos = database.collection("profilePhotos");
  const personnelDocuments = database.collection("personnelDocuments");
  const notifications = database.collection("notifications");
  const byEmployee = (name, field = "employeeId") => (employeeId) => database.collection(name).where(field, "==", employeeId).get();
  const countOf = async (query) => (await query).size;

  const performedBy = (admin_) => admin_.email || admin_.name || "HR";

  const reasonProfileBlocked = (employeeData, counts) => {
    if (employeeData.status !== "Archived") return "Archive the employee before deleting the profile";
    const kept = PROFILE_DEPENDENT.filter((id) => counts[id] > 0).map((id) => DATA_CATEGORIES[id].name.toLowerCase());
    return kept.length ? `The profile is kept while ${kept.join(", ")} must be retained` : undefined;
  };

  /**
   * Every collection that can hold records of one employee, by category. The preview counts them
   * and the direct delete re-reads them inside its transaction, so both use the same definition.
   */
  const linkedQueries = (employeeId) => {
    const own = (name, field = "employeeId") => database.collection(name).where(field, "==", employeeId);
    return {
      PERSONNEL_DOCUMENTS: [own("personnelDocuments")],
      TICKETS: [own("tickets", "userId")],
      WORK_REPORTS: [own("workReports")],
      ATTENDANCE: [own("attendanceRecords"), own("attendanceMonthlySummaries"), own("coverHoursRequests")],
      LEAVE: [own("leaveRequests"), own("leaveTerms"), own("leaveAttendanceDecisions")],
      PAYROLL: [own("payrollRecords"), own("payrollCalculations"), own("payslipShares"), own("payRates")],
      CONTRACTS: ["employmentContracts", "contractRenewals"].map((name) => database.collection(name).where("partyType", "==", "employee").where("partyId", "==", employeeId)),
      IDENTITY_DOCUMENTS: [own("employeeIdentityDocs")],
    };
  };

  /** Counts every category for an employee and says which may be deleted now. */
  const calculateDeletionImpact = async (employeeId) => {
    const employee = await employees.doc(employeeId).get();
    if (!employee.exists) throw failure("Employee not found", 404);
    const employeeData = employee.data();

    const queries = linkedQueries(employeeId);
    const [photo, notes, ...linked] = await Promise.all([
      profilePhotos.doc(employeeId).get(),
      countOf(notifications.where("recipientEmployeeId", "==", employeeId).get()),
      ...Object.values(queries).map((group) => Promise.all(group.map((query) => countOf(query.get()))).then((sizes) => sizes.reduce((sum, size) => sum + size, 0))),
    ]);
    const counts = {
      PROFILE: 1,
      PROFILE_PHOTO: photo.exists ? 1 : 0,
      NOTIFICATIONS: notes,
      LOGIN_ACCESS: employeeData.uid ? 1 : 0,
      ...Object.fromEntries(Object.keys(queries).map((id, index) => [id, linked[index]])),
    };

    const categories = {};
    for (const [id, category] of Object.entries(DATA_CATEGORIES)) categories[id] = { ...category, count: counts[id] };
    const blocked = reasonProfileBlocked(employeeData, counts);
    categories.PROFILE = { ...categories.PROFILE, deletable: !blocked, reason: blocked };
    categories.LOGIN_ACCESS = { ...categories.LOGIN_ACCESS, deletable: Boolean(employeeData.uid) };

    // Direct deletion needs no archive step, but only when nothing else refers to the employee.
    const blockers = DIRECT_DELETE_BLOCKERS.filter((id) => counts[id] > 0).map((id) => ({ id, name: DATA_CATEGORIES[id].name, count: counts[id] }));

    return {
      employeeId,
      employeeName: employeeData.name,
      employeeEmail: employeeData.email,
      employeeStatus: employeeData.status,
      categories,
      directDelete: {
        allowed: blockers.length === 0,
        blockers,
        reason: blockers.length ? linkedRecordsMessage(blockers) : undefined,
      },
    };
  };

  /** Checks who is asking and that the employee exists; returns the stored employee. */
  const validateRequest = async (employeeId, adminUser, { needsReauth = true } = {}) => {
    if (adminUser?.role !== "HR") throw failure("HR authorization required", 403);
    if (needsReauth && !hasRecentPasswordProof(adminUser, now())) {
      throw failure("Recent password verification required", 403, "REAUTH_REQUIRED");
    }
    const snapshot = await employees.doc(employeeId).get();
    if (!snapshot.exists) throw failure("Employee not found", 404);
    if (employeeId === adminUser.id) throw failure("You cannot change your own account while you are signed in.", 400);
    return snapshot.data();
  };

  /** The last active HR account may not be archived or locked out. */
  const guardLastHr = async (employeeId, employeeData) => {
    if (employeeData.role !== "HR" || employeeData.status !== "Active") return;
    const active = (await employees.where("role", "==", "HR").get()).docs.filter((doc) => doc.data().status === "Active" && doc.id !== employeeId);
    if (!active.length) throw failure("This is the last active HR account. Create or keep another HR account first.", 409);
  };

  const removeAll = async (snapshot, collectionName) => {
    for (const doc of snapshot.docs) await database.collection(collectionName).doc(doc.id).delete();
    return snapshot.size;
  };

  const steps = {
    PROFILE_PHOTO: async (employeeId) => {
      const reference = profilePhotos.doc(employeeId);
      if (!(await reference.get()).exists) return 0;
      await reference.delete();
      return 1;
    },
    // A document's file in Cloud Storage goes first, then its record. If the file cannot be removed
    // the record is kept, so the step can be retried and no file is left without a record to find it.
    PERSONNEL_DOCUMENTS: async (employeeId) => {
      const snapshot = await byEmployee("personnelDocuments")(employeeId);
      let deleted = 0;
      let kept = 0;
      for (const doc of snapshot.docs) {
        const path = doc.data().storagePath;
        if (path) {
          if (!isOwnPersonnelFile(employeeId, path)) { kept += 1; continue; } // never delete a path we do not recognise
          try {
            await deleteStoredFile(path);
          } catch (error) {
            log(`[EMPLOYEE DELETION] stored file for document ${doc.id} could not be removed:`, error?.message);
            kept += 1;
            continue;
          }
        }
        await database.collection("personnelDocuments").doc(doc.id).delete();
        deleted += 1;
      }
      if (kept) {
        throw Object.assign(new Error("some stored files were kept"), {
          deletedCount: deleted,
          userMessage: `${kept} of ${snapshot.size} document${snapshot.size === 1 ? "" : "s"} could not be removed because the stored file could not be deleted. They were kept. Try again.`,
        });
      }
      return deleted;
    },
    NOTIFICATIONS: async (employeeId) => removeAll(await notifications.where("recipientEmployeeId", "==", employeeId).get(), "notifications"),
    LOGIN_ACCESS: async (_employeeId, employeeData) => {
      if (!employeeData.uid) return 0;
      try {
        await authAdmin.updateUser(employeeData.uid, { disabled: true });
        return 1;
      } catch (error) {
        if (error?.code === "auth/user-not-found") return 0;
        throw error;
      }
    },
  };

  const runStep = async (result, categoryId, employeeId, employeeData) => {
    try {
      const count = await steps[categoryId](employeeId, employeeData);
      result.deleted[categoryId] = count;
    } catch (error) {
      log(`[EMPLOYEE DELETION] ${categoryId} failed for ${employeeId}:`, error?.message);
      // What did get deleted is still reported; the step is not called complete.
      if (Number.isInteger(error?.deletedCount) && error.deletedCount > 0) result.deleted[categoryId] = error.deletedCount;
      result.errors.push({ category: categoryId, error: error?.userMessage || STEP_FAILED });
    }
  };

  const deleteProfile = async (employeeId, employeeData) => {
    const impact = await calculateDeletionImpact(employeeId);
    if (!impact.categories.PROFILE.deletable) throw failure(impact.categories.PROFILE.reason || "The profile cannot be deleted", 409);
    await employees.doc(employeeId).delete();
    if (employeeData.email) await employeeEmailIndexes.doc(employeeEmailIndexId(employeeData.email)).delete();
    return 1;
  };

  const failedAudit = (action, employeeId, adminUser, details, error) =>
    audit({ action, employeeId, performedBy: performedBy(adminUser || {}), details: { ...details, error: error?.message, adminId: adminUser?.id } });

  const deleteAllEligibleData = async (employeeId, adminUser) => {
    try {
      const employeeData = await validateRequest(employeeId, adminUser);
      if (employeeData.uid) await guardLastHr(employeeId, employeeData);
      const result = { employeeId, employeeName: employeeData.name, employeeEmail: employeeData.email, operation: "DELETE_ALL_ELIGIBLE", deleted: {}, retained: {}, errors: [] };
      for (const categoryId of ["PROFILE_PHOTO", "PERSONNEL_DOCUMENTS", "NOTIFICATIONS", "LOGIN_ACCESS"]) {
        await runStep(result, categoryId, employeeId, employeeData);
      }
      const impact = await calculateDeletionImpact(employeeId);
      for (const [id, category] of Object.entries(impact.categories)) {
        if (!category.deletable && category.count > 0 && id !== "PROFILE") result.retained[id] = { count: category.count, reason: category.reason };
      }
      result.success = result.errors.length === 0;
      await audit({
        action: "EMPLOYEE_DELETION_ALL_ELIGIBLE", employeeId, performedBy: performedBy(adminUser),
        details: { deleted: result.deleted, retained: result.retained, errors: result.errors, adminId: adminUser.id },
      });
      return result;
    } catch (error) {
      log("[DELETE ALL ELIGIBLE ERROR]", error?.message);
      await failedAudit("EMPLOYEE_DELETION_FAILED", employeeId, adminUser, { operation: "DELETE_ALL_ELIGIBLE" }, error);
      throw error;
    }
  };

  const deleteSelectedData = async (employeeId, adminUser, selectedCategories = []) => {
    try {
      const employeeData = await validateRequest(employeeId, adminUser);
      const unknown = selectedCategories.filter((id) => !Object.hasOwn(DATA_CATEGORIES, id));
      if (unknown.length) throw failure("Some of the chosen data types are not recognised.", 400);
      if (selectedCategories.includes("LOGIN_ACCESS") && employeeData.uid) await guardLastHr(employeeId, employeeData);

      const result = { employeeId, employeeName: employeeData.name, employeeEmail: employeeData.email, operation: "DELETE_SELECTED", selectedCategories, deleted: {}, skipped: {}, errors: [] };
      // The profile goes last, after the data that hangs off it.
      const ordered = [...new Set(selectedCategories)].sort((a, b) => (a === "PROFILE") - (b === "PROFILE"));
      for (const categoryId of ordered) {
        const category = DATA_CATEGORIES[categoryId];
        if (categoryId === "PROFILE") {
          try {
            const impact = await calculateDeletionImpact(employeeId);
            if (!impact.categories.PROFILE.deletable) {
              result.skipped.PROFILE = { reason: impact.categories.PROFILE.reason };
            } else {
              result.deleted.PROFILE = await deleteProfile(employeeId, employeeData);
            }
          } catch (error) {
            log(`[EMPLOYEE DELETION] PROFILE failed for ${employeeId}:`, error?.message);
            result.errors.push({ category: categoryId, error: STEP_FAILED });
          }
        } else if (!category.deletable || !steps[categoryId]) {
          result.skipped[categoryId] = { reason: category.reason || "This data cannot be deleted" };
        } else {
          await runStep(result, categoryId, employeeId, employeeData);
        }
      }
      result.success = result.errors.length === 0;
      await audit({
        action: "EMPLOYEE_DELETION_SELECTIVE", employeeId, performedBy: performedBy(adminUser),
        details: { selectedCategories, deleted: result.deleted, skipped: result.skipped, errors: result.errors, adminId: adminUser.id },
      });
      return result;
    } catch (error) {
      log("[DELETE SELECTED ERROR]", error?.message);
      await failedAudit("EMPLOYEE_DELETION_FAILED", employeeId, adminUser, { operation: "DELETE_SELECTED", selectedCategories }, error);
      throw error;
    }
  };

  /**
   * Deletes an employee profile that nothing else refers to, without archiving it first.
   * The linked-record check is repeated here on the server, inside the transaction that deletes
   * the profile, so a record added after the preview still blocks the deletion. Either the
   * profile and its email index and photo all go, or none does.
   */
  const deleteEmployeeProfile = async (employeeId, adminUser) => {
    try {
      const employeeData = await validateRequest(employeeId, adminUser);
      await guardLastHr(employeeId, employeeData);

      await database.runTransaction(async (transaction) => {
        // All reads first (Firestore requires it), then the writes.
        const reference = employees.doc(employeeId);
        const current = await transaction.get(reference);
        if (!current.exists) throw failure("This employee has already been deleted.", 404);

        const queries = linkedQueries(employeeId);
        const blockers = [];
        for (const id of DIRECT_DELETE_BLOCKERS) {
          let count = 0;
          for (const query of queries[id]) count += (await transaction.get(query)).size;
          if (count > 0) blockers.push({ id, name: DATA_CATEGORIES[id].name, count });
        }
        if (blockers.length) throw failure(linkedRecordsMessage(blockers), 409, "LINKED_RECORDS", { blockers });

        const stored = current.data();
        transaction.delete(reference);
        if (stored.email) transaction.delete(employeeEmailIndexes.doc(employeeEmailIndexId(stored.email)));
        transaction.delete(profilePhotos.doc(employeeId));
      });

      // The profile is gone. What remains is tidying that must not undo the deletion if it fails.
      const cleanup = { notifications: 0, notificationsProblem: false, photoProblem: false, loginRemoved: false, loginDisabled: false, loginProblem: false };
      try {
        cleanup.notifications = await steps.NOTIFICATIONS(employeeId);
      } catch (error) {
        cleanup.notificationsProblem = true;
        log(`[EMPLOYEE PROFILE DELETION] notifications could not be cleared for ${employeeId}:`, error?.message);
      }
      // The photo was removed with the profile; look again rather than assume.
      try {
        cleanup.photoProblem = (await profilePhotos.doc(employeeId).get()).exists;
      } catch (error) {
        cleanup.photoProblem = true;
        log(`[EMPLOYEE PROFILE DELETION] the photo could not be checked for ${employeeId}:`, error?.message);
      }
      if (employeeData.uid) {
        try {
          await authAdmin.deleteUser(employeeData.uid);
          cleanup.loginRemoved = true;
        } catch (error) {
          if (error?.code === "auth/user-not-found") {
            cleanup.loginRemoved = true;
          } else {
            log(`[EMPLOYEE PROFILE DELETION] login could not be removed for ${employeeId}:`, error?.message);
            // Without a profile the account cannot do anything, but switch it off as well.
            try {
              await authAdmin.updateUser(employeeData.uid, { disabled: true });
              cleanup.loginDisabled = true;
            } catch (disableError) {
              log(`[EMPLOYEE PROFILE DELETION] login could not be switched off for ${employeeId}:`, disableError?.message);
              cleanup.loginProblem = true;
            }
          }
        }
      }

      await audit({
        action: "EMPLOYEE_PROFILE_DELETED", employeeId, performedBy: performedBy(adminUser),
        details: {
          employeeName: employeeData.name, employeeEmail: employeeData.email, employeeRole: employeeData.role, previousStatus: employeeData.status,
          notificationsRemoved: cleanup.notifications, notificationsProblem: cleanup.notificationsProblem, photoProblem: cleanup.photoProblem, loginRemoved: cleanup.loginRemoved, loginDisabled: cleanup.loginDisabled, loginProblem: cleanup.loginProblem,
          adminId: adminUser.id,
        },
      });
      // The profile is deleted either way. "complete" is false when anything that should have gone with it remains.
      const complete = !cleanup.notificationsProblem && !cleanup.photoProblem && !cleanup.loginProblem && !cleanup.loginDisabled;
      return { success: true, complete, employeeId, employeeName: employeeData.name, employeeEmail: employeeData.email, operation: "DELETE_PROFILE", ...cleanup };
    } catch (error) {
      log("[DELETE EMPLOYEE PROFILE ERROR]", error?.message);
      await failedAudit("EMPLOYEE_PROFILE_DELETION_FAILED", employeeId, adminUser, { operation: "DELETE_PROFILE", blockers: error?.details?.blockers }, error);
      throw error;
    }
  };

  const archiveEmployee = async (employeeId, adminUser, reason = "") => {
    try {
      const employeeData = await validateRequest(employeeId, adminUser);
      if (employeeData.status === "Archived") throw failure("This employee is already archived.", 400);
      await guardLastHr(employeeId, employeeData);
      const cleanReason = String(reason || "").trim().slice(0, 500) || "Archived by HR";

      const worked = (await database.collection("attendanceRecords").where("employeeId", "==", employeeId).get()).docs.map((doc) => doc.data());
      let end = null;

      // Check the status again inside the transaction so two archives cannot both succeed.
      await database.runTransaction(async (transaction) => {
        const reference = employees.doc(employeeId);
        const current = (await transaction.get(reference)).data();
        if (!current) throw failure("Employee not found", 404);
        if (current.status === "Archived") throw failure("This employee is already archived.", 400);
        const revokeLeaveLink = await leaveLinkRevoker(transaction, database, employeeId);
        revokeLeaveLink({ actor: performedBy(adminUser), reason: "Employee archived" });
        const archivedAt = now();
        end = endDateAtArchive({ employee: current, records: worked, today: officialDateOf(archivedAt) });
        transaction.set(reference, {
          ...current, status: "Archived", archivedAt: new Date(archivedAt).toISOString(), archivedBy: performedBy(adminUser), archiveReason: cleanReason,
          // What the status was, so a restore can put it back.
          statusBeforeArchive: current.status,
          lastWorkingDate: end.date, lastWorkingDateSource: end.source, lastWorkingDateBeforeArchive: endDateOf(current),
        });
      });

      let loginDeactivated = false;
      let loginProblem = false;
      try {
        loginDeactivated = (await steps.LOGIN_ACCESS(employeeId, employeeData)) === 1;
      } catch (error) {
        loginProblem = true;
        log(`[EMPLOYEE ARCHIVE] login could not be switched off for ${employeeId}:`, error?.message);
      }
      await audit({
        action: "EMPLOYEE_ARCHIVED", employeeId, performedBy: performedBy(adminUser),
        details: { reason: cleanReason, loginDeactivated, loginProblem, adminId: adminUser.id, employmentEndDate: end.date, employmentEndDateSource: end.source },
      });
      return { success: true, employeeId, employeeName: employeeData.name, employeeEmail: employeeData.email, status: "Archived", loginDeactivated, loginProblem, employmentEndDate: end.date, employmentEndDateSource: end.source };
    } catch (error) {
      log("[ARCHIVE EMPLOYEE ERROR]", error?.message);
      await failedAudit("EMPLOYEE_ARCHIVE_FAILED", employeeId, adminUser, { reason }, error);
      throw error;
    }
  };

  const restoreEmployee = async (employeeId, adminUser) => {
    try {
      const employeeData = await validateRequest(employeeId, adminUser);
      if (employeeData.status !== "Archived") throw failure("This employee is not archived.", 400);
      if (employeeData.email) {
        const sameEmail = (await employees.where("email", "==", employeeData.email).get()).docs.filter((doc) => doc.id !== employeeId && doc.data().status !== "Archived");
        if (sameEmail.length) throw failure("Cannot restore: another employee already uses this email address.", 409);
      }

      await database.runTransaction(async (transaction) => {
        const reference = employees.doc(employeeId);
        const current = (await transaction.get(reference)).data();
        if (!current || current.status !== "Archived") throw failure("This employee is not archived.", 400);
        // eslint-disable-next-line no-unused-vars -- the archive fields are dropped on restore.
        const { archivedAt, archivedBy, archiveReason, statusBeforeArchive, lastWorkingDateSource, lastWorkingDateBeforeArchive, ...rest } = current;
        // A date set by the archive (or edited since) goes; the one entered before it comes back.
        if (lastWorkingDateSource) rest.lastWorkingDate = lastWorkingDateBeforeArchive || "";
        const revokeLeaveLink = await leaveLinkRevoker(transaction, database, employeeId);
        revokeLeaveLink({ actor: performedBy(adminUser), reason: "Employee restored; a new link is needed" });
        transaction.set(reference, {
          ...rest, status: statusBeforeArchive && statusBeforeArchive !== "Archived" ? statusBeforeArchive : "Active",
          restoredAt: new Date(now()).toISOString(), restoredBy: performedBy(adminUser),
        });
      });

      // Archiving switched the sign-in account off; restoring switches it back on.
      let loginRestored = false;
      let loginProblem = false;
      if (employeeData.uid) {
        try {
          await authAdmin.updateUser(employeeData.uid, { disabled: false });
          loginRestored = true;
        } catch (error) {
          if (error?.code !== "auth/user-not-found") loginProblem = true;
          log(`[EMPLOYEE RESTORE] login could not be switched on for ${employeeId}:`, error?.message);
        }
      }
      await audit({
        action: "EMPLOYEE_RESTORED", employeeId, performedBy: performedBy(adminUser),
        details: { adminId: adminUser.id, previouslyArchivedAt: employeeData.archivedAt, loginRestored, loginProblem },
      });
      return { success: true, employeeId, employeeName: employeeData.name, employeeEmail: employeeData.email, status: "Active", loginRestored, loginProblem };
    } catch (error) {
      log("[RESTORE EMPLOYEE ERROR]", error?.message);
      await failedAudit("EMPLOYEE_RESTORE_FAILED", employeeId, adminUser, {}, error);
      throw error;
    }
  };

  const getArchivedEmployees = async (adminUser) => {
    if (adminUser?.role !== "HR") throw failure("HR authorization required", 403);
    const snapshot = await employees.where("status", "==", "Archived").get();
    return snapshot.docs
      // eslint-disable-next-line no-unused-vars -- the sign-in id and bank details never leave the server.
      .map((doc) => { const { uid, accountNumber, ...visible } = doc.data(); return { id: doc.id, ...visible }; })
      .sort((a, b) => String(b.archivedAt || "").localeCompare(String(a.archivedAt || "")));
  };

  return { calculateDeletionImpact, deleteAllEligibleData, deleteSelectedData, deleteEmployeeProfile, archiveEmployee, restoreEmployee, getArchivedEmployees };
};

// The real database and sign-in service.
const service = createEmployeeDeletionService({ database: firestore, authAdmin: firebaseAuth });

export const {
  calculateDeletionImpact, deleteAllEligibleData, deleteSelectedData, deleteEmployeeProfile, archiveEmployee, restoreEmployee, getArchivedEmployees,
} = service;

export default { ...service, DATA_CATEGORIES };
