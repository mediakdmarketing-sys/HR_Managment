import { approverIdOf } from "../utils/leaveApprover.js";
import { endDateOf, endDateProblem } from "../utils/employmentEnd.js";
import { officialToday } from "../utils/officialTime.js";
import { firestore } from "../config/firebase.js";
import {
  uploadToStorage,
  generateSignedUrl,
  deleteFromStorage,
  buildPersonnelDocPath,
} from "../utils/storageUtils.js";
import { logAudit } from "./auditService.js";
import { leaveLinkRevoker } from "./leaveLinkRevocation.js";
import { isEvidenceInUse } from "../utils/evidenceDocument.js";
import { buildJoiningDateAuditEntry, requireJoiningDateSource } from "../utils/joiningDateSource.js";
import {
  employeeEmailIndexId,
  EMPLOYMENT_COUNTRIES,
  normalizeEmployeeEmail,
  validateEmployeeUpdate,
} from "../utils/employeeDirectory.js";
import { duplicateEmployeeError, makeEmployeeDirectoryPersistence } from "./employeeDirectoryPersistence.js";
import { departmentOptions } from "../utils/departments.js";
import { readDepartmentNames } from "./departmentService.js";
import { UPLOAD_RULES, validateUpload } from "../utils/fileValidation.js";

const employeeCollection = firestore.collection("employees");
const employeeEmailIndexes = firestore.collection("employeeEmailIndexes");
const legacyBanksDoc = firestore.collection("settings").doc("banks");
const employeePersistence = makeEmployeeDirectoryPersistence(firestore);

// A user's own time zone choice is theirs alone: it is not part of the employee record others read.
const toEmployee = (snapshot) => {
  const { timeZonePreference, ...data } = snapshot.data();
  return { id: snapshot.id, ...data };
};

export const getUsersService = async (page = 1, limit = 10, role = "all") => {
  const snapshot = await employeeCollection.get();
  let users = snapshot.docs.map(toEmployee);
  if (role !== "all") users = users.filter((user) => user.role === role);
  users.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  const total = users.length;
  const start = (page - 1) * limit;
  return { users: users.slice(start, start + limit), total, page, totalPages: Math.ceil(total / limit) };
};

export const keepAfterWorkbuddyRemovalService = async (id, actor) => {
  const reference = employeeCollection.doc(id);
  const snapshot = await reference.get();
  if (!snapshot.exists) return null;
  const removal = snapshot.data().workbuddyRemoval;
  if (removal) {
    await reference.update({ workbuddyRemoval: { ...removal, decision: "kept", decidedBy: actor?.name || actor?.id || "HR", decidedAt: new Date().toISOString() } });
  }
  return toEmployee(await reference.get());
};

export const getEmployeeOptionsService = async () => {
  const snapshot = await employeeCollection.get();
  const employees = snapshot.docs.map(toEmployee);
  const unique = (key) => [...new Set(employees.map((employee) => employee[key]).filter(Boolean))].sort();
  const managedDepartments = await readDepartmentNames(firestore);
  const savedBanks = await Promise.all(
    EMPLOYMENT_COUNTRIES.map(async (country) => {
      const countryDoc = await firestore
        .collection("settings")
        .doc(`banks_${country.code.toLowerCase()}`)
        .get();
      const legacy = country.code === "LK"
        ? (await legacyBanksDoc.get()).data()?.names || []
        : [];
      return [
        country.code,
        [...new Set([...(countryDoc.data()?.names || []), ...legacy])],
      ];
    }),
  );
  return {
    countries: EMPLOYMENT_COUNTRIES.map(({ code, name }) => ({ code, name })),
    banksByCountry: Object.fromEntries(
      savedBanks.map(([code, names]) => [
        code,
        [...new Set([
          ...EMPLOYMENT_COUNTRIES.find((country) => country.code === code).banks,
          ...names,
          ...employees
            .filter((employee) => employee.countryCode === code)
            .map((employee) => employee.bankName)
            .filter(Boolean),
        ])],
      ]),
    ),
    roles: unique("role"),
    // Every department in use, plus the managed list on its own (what a new employee or an import template offers).
    departments: departmentOptions(employees.map((employee) => employee.department), managedDepartments),
    managedDepartments,
    statuses: unique("status"),
    assignedTeamLeads: employees
      .filter((employee) => /team lead|manager/i.test(employee.role || ""))
      .map((employee) => employee.name)
      .sort(),
  };
};

const employeeEmailIndexReference = (email) =>
  employeeEmailIndexes.doc(employeeEmailIndexId(email));

export const createUserService = employeePersistence.create;
export const importEmployeesCsvService = employeePersistence.importCsv;

export const getUserByIdService = async (id) => {
  const snapshot = await employeeCollection.doc(id).get();
  return snapshot.exists ? toEmployee(snapshot) : null;
};

// `options`: actor { id, name } and joiningDateSource. Changing, setting or clearing the joining date
// needs its source and a reason; the audit entry is written in the same transaction as the change,
// and the source is never stored on the employee record. An unchanged date writes nothing.
export const updateUserService = async (id, data, performedBy = "HR Administrator", options = {}) => {
  const reference = employeeCollection.doc(id);
  let capturedUpdates = null;
  // Departments already in use stay valid choices; read them only when the department is being set.
  const departmentsInUse = data?.department === undefined
    ? []
    : (await employeeCollection.get()).docs.map((document) => document.data().department);
  const listedDepartments = data?.department === undefined ? undefined : await readDepartmentNames(firestore);
  const updated = await firestore.runTransaction(async (transaction) => {
    const freshSnapshot = await transaction.get(reference);
    if (!freshSnapshot.exists) return;
    const current = { ...freshSnapshot.data(), id: freshSnapshot.id };
    const updates = validateEmployeeUpdate(current, data, { knownDepartments: departmentsInUse, departments: listedDepartments });
    // The joining date: a change needs its source before anything else is written.
    let joiningEntry = null;
    if (updates.joiningDate !== undefined) {
      const nextDate = String(updates.joiningDate ?? "").trim();
      const previousDate = String(current.joiningDate ?? "").trim();
      if (nextDate === previousDate) delete updates.joiningDate;
      else {
        updates.joiningDate = nextDate;
        const source = requireJoiningDateSource(options.joiningDateSource, { mode: "edit" });
        joiningEntry = buildJoiningDateAuditEntry({
          employeeId: id, previousDate, newDate: nextDate, source, actor: options.actor || { name: performedBy }, arrival: "manual",
        });
      }
    }
    // An archived employee's end date is checked and audited here too, as on their details page.
    let endEntry = null;
    if (current.status === "Archived" && updates.lastWorkingDate !== undefined) {
      const next = String(updates.lastWorkingDate ?? "").trim();
      const previous = String(current.lastWorkingDate ?? "").trim();
      if (next === previous) delete updates.lastWorkingDate;
      else {
        const records = (await transaction.get(firestore.collection("attendanceRecords").where("employeeId", "==", id))).docs.map((document) => document.data());
        const problem = endDateProblem({ employee: current, date: next, records, today: officialToday() });
        if (problem) throw Object.assign(new Error(problem), { statusCode: 400 });
        updates.lastWorkingDate = next;
        updates.lastWorkingDateSource = "manual";
        updates.lastWorkingDateBeforeArchive = current.lastWorkingDateBeforeArchive ?? endDateOf(current);
        endEntry = {
          action: "EMPLOYMENT_END_DATE_CHANGED", employeeId: id, performedBy, timestamp: new Date().toISOString(),
          details: { previousDate: previous, newDate: next, reason: "Changed in employee details", adminId: options.actor?.id || "" },
        };
      }
    }
    capturedUpdates = updates;
    const leadName = updates.assignedTeamLead;
    const emailChanged =
      updates.email !== undefined &&
      normalizeEmployeeEmail(updates.email) !== normalizeEmployeeEmail(current.email);
    const nextEmailReference = emailChanged
      ? employeeEmailIndexReference(updates.email)
      : null;
    const previousEmailReference = employeeEmailIndexReference(current.email);
    const currentEmailIndex = await transaction.get(previousEmailReference);
    const employeesSnapshot = await transaction.get(employeeCollection);
    // Read before the first write; the revocation itself is saved with the status change.
    const revokeLeaveLink = updates.status !== undefined && updates.status !== current.status
      ? await leaveLinkRevoker(transaction, firestore, id)
      : null;
    if (emailChanged) {
      const emailIndexSnapshot = await transaction.get(nextEmailReference);
      if (
        (emailIndexSnapshot.exists &&
          emailIndexSnapshot.data().employeeId !== id) ||
        employeesSnapshot.docs.some(
          (document) =>
            document.id !== id &&
            normalizeEmployeeEmail(document.data().email) === updates.email,
        )
      ) {
        throw duplicateEmployeeError();
      }
      transaction.create(nextEmailReference, { employeeId: id });
      if (
        currentEmailIndex.exists &&
        currentEmailIndex.data().employeeId === id
      ) {
        transaction.delete(previousEmailReference);
      }
    } else if (!currentEmailIndex.exists && current.email) {
      transaction.create(previousEmailReference, { employeeId: id });
    }
    // The approver is also kept by ID, so people who share a name are never confused.
    if (leadName !== undefined) {
      updates.assignedTeamLeadId = approverIdOf({ id, assignedTeamLead: leadName }, employeesSnapshot.docs.map((document) => ({ ...document.data(), id: document.id })));
    }
    if (Object.keys(updates).length) transaction.update(reference, updates);
    revokeLeaveLink?.({ actor: performedBy, reason: `Employee status changed to ${updates.status}` });
    if (joiningEntry) transaction.create(firestore.collection("employeeAuditLog").doc(), joiningEntry);
    if (endEntry) transaction.create(firestore.collection("employeeAuditLog").doc(), endEntry);
    return true;
  });

  if (updated && capturedUpdates) {
    const bankFields = ["bankName", "accountNumber", "accountHolderName", "ifscCode", "swiftCode", "bankBranch", "bankBranchCode", "countryOfEmployment"];
    const modifiedBankFields = Object.keys(capturedUpdates).filter((k) => bankFields.includes(k));
    if (modifiedBankFields.length > 0) {
      await logAudit({
        action: "EMPLOYEE_BANK_DETAILS_UPDATED",
        employeeId: id,
        performedBy,
        details: { fields: modifiedBankFields },
      });
    }
  }

  return updated ? getUserByIdService(id) : null;
};

export const disableUserService = async (id) => {
  const reference = employeeCollection.doc(id);
  const updated = await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) return false;
    if (snapshot.data().uid) {
      const error = new Error("Authentication-linked records cannot be deactivated through employee directory management.");
      error.statusCode = 403;
      throw error;
    }
    const revokeLeaveLink = snapshot.data().status === "Not Active" ? null : await leaveLinkRevoker(transaction, firestore, id);
    transaction.update(reference, { status: "Not Active" });
    revokeLeaveLink?.({ actor: "HR", reason: "Employee made inactive" });
    return true;
  });
  return updated ? getUserByIdService(id) : null;
};

// Profile photos live in their own collection so employee lists stay small.
const profilePhotos = firestore.collection("profilePhotos");

export const getProfilePhotoService = async (id) => {
  const snapshot = await profilePhotos.doc(id).get();
  return snapshot.exists ? { mime: snapshot.data().mime, data: snapshot.data().data } : null;
};

export const saveProfilePhotoService = (id, photo) =>
  profilePhotos.doc(id).set({ ...photo, updatedAt: new Date().toISOString() });

export const removeProfilePhotoService = (id) => profilePhotos.doc(id).delete();

// ==========================================
// Employee Personnel File & Documents
// ==========================================

export const PERSONNEL_DOCUMENT_CATEGORIES = [
  "CV / Resume",
  "Offer Letter",
  "Employment Contract",
  "Salary Slips",
  "Bank Details / Proof",
  "Service / Experience Letters",
  "Other HR Documents",
];

const personnelDocuments = firestore.collection("personnelDocuments");

export const listEmployeeDocumentsService = async (employeeId) => {
  const snapshot = await personnelDocuments
    .where("employeeId", "==", employeeId)
    .get();
  const docs = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  docs.sort((a, b) => new Date(b.uploadedAt || 0) - new Date(a.uploadedAt || 0));
  return docs;
};

export const uploadEmployeeDocumentService = async ({
  employeeId,
  category,
  title,
  fileName,
  fileType,
  fileBase64,
  fileSize,
  notes,
  uploadedBy,
}) => {
  if (!PERSONNEL_DOCUMENT_CATEGORIES.includes(category)) {
    const error = new Error(`Invalid category. Allowed: ${PERSONNEL_DOCUMENT_CATEGORIES.join(", ")}`);
    error.statusCode = 400;
    throw error;
  }

  // A file, when sent, is checked before anything is read or written.
  const file = fileBase64
    ? validateUpload({ fileName, contentType: fileType, base64: fileBase64 }, UPLOAD_RULES.personnelDocument)
    : null;

  // Determine document version for this title & category
  const existingSnapshot = await personnelDocuments
    .where("employeeId", "==", employeeId)
    .where("category", "==", category)
    .where("title", "==", title.trim())
    .get();
  const version = existingSnapshot.size + 1;

  const resolvedFileName = fileName || `${category.replace(/\s+/g, "_")}_${Date.now()}`;
  const resolvedType = file ? file.contentType : "application/pdf";

  // Upload to Cloud Storage if file data provided
  let storagePath = null;
  let resolvedSize = Number(fileSize) || 0;
  let fileDataFallback = null;
  if (file) {
    const buffer = file.bytes;
    const candidatePath = buildPersonnelDocPath(employeeId, resolvedFileName);
    try {
      await uploadToStorage(buffer, candidatePath, resolvedType);
      storagePath = candidatePath;
    } catch (storageErr) {
      console.warn("Cloud Storage upload failed, storing fallback in Firestore:", storageErr.message);
      storagePath = null;
      fileDataFallback = `data:${file.contentType};base64,${buffer.toString("base64")}`;
    }
    resolvedSize = buffer.length;
  }

  const docData = {
    employeeId,
    category,
    title: title.trim(),
    fileName: resolvedFileName,
    fileType: resolvedType,
    storagePath,          // Cloud Storage path (null if no file attached)
    fileData: fileDataFallback, // Fallback if storage bucket is not reachable
    fileSize: resolvedSize,
    version,
    notes: notes || "",
    uploadedBy: uploadedBy || "HR Administrator",
    uploadedAt: new Date().toISOString(),
  };

  const ref = await personnelDocuments.add(docData);
  await logAudit({ action: "PERSONNEL_DOC_UPLOADED", employeeId, performedBy: uploadedBy || "HR", details: { docId: ref.id, category, fileName: resolvedFileName } });
  return { id: ref.id, ...docData };
};

export const deleteEmployeeDocumentService = async (docId, performedBy, ownerId) => {
  const snap = await personnelDocuments.doc(docId).get();
  if (!snap.exists || snap.data().employeeId !== ownerId) return false;
  const { storagePath, employeeId } = snap.data();
  // A file that a saved salary or leave record was filled from is that record's evidence.
  if (await isEvidenceInUse(firestore, employeeId, docId)) {
    throw Object.assign(new Error("A saved salary or leave record was filled from this document, so it is kept as evidence. Upload a new version instead."), { statusCode: 409 });
  }
  // Delete from Cloud Storage first
  if (storagePath) {
    try {
      await deleteFromStorage(storagePath);
    } catch (delErr) {
      console.warn("Storage deletion error:", delErr.message);
    }
  }
  await personnelDocuments.doc(docId).delete();
  await logAudit({ action: "PERSONNEL_DOC_DELETED", employeeId: employeeId || "unknown", performedBy: performedBy || "HR", details: { docId } });
  return true;
};

export const getEmployeeDocumentService = async (docId, ownerId, requestedBy) => {
  const snapshot = await personnelDocuments.doc(docId).get();
  if (!snapshot.exists || snapshot.data().employeeId !== ownerId) return null;
  await logAudit({ action: "PERSONNEL_DOC_DOWNLOADED", employeeId: ownerId, performedBy: requestedBy || "HR", details: { docId } });
  const data = snapshot.data();
  // Generate a signed URL for download if stored in Cloud Storage
  let downloadUrl = null;
  if (data.storagePath) {
    try {
      downloadUrl = await generateSignedUrl(data.storagePath, 30);
    } catch (_) {
      // Signed URL generation may fail if credentials lack signBlob permission
    }
  }
  return { id: snapshot.id, ...data, downloadUrl: downloadUrl || data.fileData };
};
