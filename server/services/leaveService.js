import { notifyHrOfLeaveRequest } from "./leaveNotices.js";
import { flagPayrollReview } from "./payrollReviewFlags.js";
import { approverIdOf } from "../utils/leaveApprover.js";
import { firestore, storageBucket } from "../config/firebase.js";
import { LEAVE_TYPES, isCulturalLeave } from "../utils/leavePolicy.js";
import { officialToday } from "../utils/officialTime.js";
import { allocationFor } from "../utils/leaveEntitlement.js";
import { companyDaysFrom, companyHolidays } from "./companyHolidayService.js";
import {
  createValidatedLeaveRequest,
  findOverlappingLeave,
  formatLeaveNumber,
  isDuplicateLeaveRequest,
  leaveRequestIdentity,
  nextLeaveNumber,
  overlapMessage,
  processLeaveCsv,
} from "../utils/leaveRequestImport.js";

const leaves = firestore.collection("leaveRequests");
const leaveRequestCounters = firestore.collection("leaveRequestCounters");
const employees = firestore.collection("employees");
const notifications = firestore.collection("notifications");

const rowsOf = (snapshot) => snapshot.docs.map((document) => ({ ...document.data(), id: document.id }));
const allocationOf = (request, employee, leaveSnapshot, holidaySnapshot) => ({
  employeeId: employee.id,
  ...allocationFor({ request, requests: rowsOf(leaveSnapshot), joiningDate: employee.joiningDate || "", companyDays: companyDaysFrom(holidaySnapshot) }),
});

const httpError = (statusCode, message) =>
  Object.assign(new Error(message), { statusCode });

const employeeById = async (id) => {
  const snapshot = await employees.doc(id).get();
  return snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null;
};

// Fixed by company policy. Types HR saved in the past stay in the database but are no longer offered.
export const getLeavePolicies = async () => LEAVE_TYPES;

// Ordinary leave is approved in advance or not at all. A cultural holiday approved late is simply unpaid.
const checkAdvanceApproval = (request) => {
  if (isCulturalLeave(request.type) || String(request.startDate) > officialToday()) return;
  throw httpError(409, "Personal Leave must be approved before it starts. This request can only be rejected; the day stays unpaid.");
};

export const getLeaveEmployeesForHR = async () => {
  const snapshot = await employees.where("status", "==", "Active").get();
  return snapshot.docs
    .map((document) => ({
      id: document.id,
      name: String(document.data().name || ""),
      email: String(document.data().email || "").trim().toLowerCase(),
      department: String(document.data().department || ""),
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
};

export const getLeaveAllocationPreview = async (id, reviewer) => {
  const requestSnapshot = await leaves.doc(id).get();
  if (!requestSnapshot.exists) return null;
  const request = { id: requestSnapshot.id, ...requestSnapshot.data() };
  if (request.status !== "Pending") {
    throw httpError(409, "Only pending leave requests can be previewed.");
  }

  const [employee, leaveSnapshot, holidaySnapshot] = await Promise.all([
    employeeById(request.employeeId),
    leaves.where("employeeId", "==", request.employeeId).get(),
    companyHolidays.get(),
  ]);
  if (!employee) throw httpError(404, "Employee not found");
  if (!canReviewRequest(request, employee, reviewer, await approverFor(employee))) return null;
  checkAdvanceApproval(request);

  return { employeeName: employee.name || "", ...allocationOf(request, employee, leaveSnapshot, holidaySnapshot) };
};

const serialize = (snapshot, employee) => ({
  id: snapshot.id,
  ...snapshot.data(),
  employeeId: snapshot.data().employeeId,
  employeeName: employee?.name || "",
  employeeEmail: employee?.email || "",
});

// Attachments are stored as byte chunks in Firestore (documents are capped at 1 MiB),
// so leave requests do not depend on Firebase Storage being enabled.
const attachments = firestore.collection("leaveAttachments");
const CHUNK_SIZE = 900 * 1024;

// HR can review every request except their own; nobody can review their own request.
// `approverId` is the employee ID of the assigned team lead: a matching name alone gives no right.
const canReviewRequest = (request, employee, user, approverId) => {
  if (request.employeeId === user.id) return false;
  if (user.role === "HR") return true;
  if (employee?.role === "HR") return user.role === "Manager";
  return Boolean(approverId) && approverId === user.id;
};

const canAccessRequest = (request, employee, user, approverId) =>
  request.employeeId === user.id || canReviewRequest(request, employee, user, approverId);

const approverFor = async (employee) => {
  if (!employee?.assignedTeamLead) return "";
  const snapshot = await employees.where("name", "==", employee.assignedTeamLead).get();
  return approverIdOf(employee, rowsOf(snapshot));
};

export const getLeaveRequests = async (user) => {
  const [leaveSnapshot, employeeSnapshot] = await Promise.all([
    leaves.get(),
    employees.get(),
  ]);
  const employeeMap = new Map(employeeSnapshot.docs.map((doc) => [doc.id, { id: doc.id, ...doc.data() }]));
  const people = [...employeeMap.values()];
  return leaveSnapshot.docs
    .map((doc) => serialize(doc, employeeMap.get(doc.data().employeeId)))
    .filter((request) => {
      const employee = employeeMap.get(request.employeeId);
      return canAccessRequest(request, employee, user, approverIdOf(employee, people));
    })
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
};

const createRequestIfAbsent = async (candidate, createdBy, attachment = {}) => {
  const { identityKey, documentId } = leaveRequestIdentity(candidate);
  const reference = leaves.doc(documentId);
  const counterReference = leaveRequestCounters.doc("sequence");
  const employeeReference = employees.doc(candidate.employeeId);
  const attachmentBuffer = attachment.attachmentData
    ? Buffer.from(attachment.attachmentData, "base64")
    : null;
  const attachmentChunks = attachmentBuffer
    ? Math.ceil(attachmentBuffer.length / CHUNK_SIZE)
    : 0;
  return firestore.runTransaction(async (transaction) => {
    const [
      employeeSnapshot,
      identitySnapshot,
      existingSnapshot,
      counterSnapshot,
    ] =
      await Promise.all([
        transaction.get(employeeReference),
        transaction.get(reference),
        transaction.get(leaves.where("employeeId", "==", candidate.employeeId)),
        transaction.get(counterReference),
      ]);
    if (!employeeSnapshot.exists || employeeSnapshot.data().status !== "Active") {
      throw httpError(422, "The selected employee no longer exists or is not active.");
    }
    const employee = { id: employeeSnapshot.id, ...employeeSnapshot.data() };
    if (
      candidate.employeeEmail &&
      String(employee.email || "").trim().toLowerCase() !== candidate.employeeEmail
    ) {
      throw httpError(409, "The employee record changed. Reload the employee list and try again.");
    }
    if (!LEAVE_TYPES.some((type) => type.id === candidate.policyId)) {
      throw httpError(422, "Choose Personal Leave or Cultural holiday.");
    }
    if (identitySnapshot.exists) return { duplicate: true };

    const duplicate = existingSnapshot.docs.some((document) =>
      isDuplicateLeaveRequest(
        { id: document.id, ...document.data() },
        candidate,
      ),
    );
    if (duplicate) return { duplicate: true };

    // The same employee cannot have two requests for the same days (QA I-3).
    const overlapping = findOverlappingLeave(
      existingSnapshot.docs.map((document) => ({ id: document.id, ...document.data() })),
      candidate,
    );
    if (overlapping) throw httpError(409, overlapMessage(overlapping));

    const historicalRequests = counterSnapshot.exists
      ? []
      : (await transaction.get(leaves)).docs.map((document) => document.data());
    const sequenceNumber = nextLeaveNumber(
      counterSnapshot.exists ? counterSnapshot.data()?.nextNumber : null,
      historicalRequests,
    );
    const leaveNumber = formatLeaveNumber(sequenceNumber);
    if (counterSnapshot.exists) {
      transaction.update(counterReference, { nextNumber: sequenceNumber + 1 });
    } else {
      transaction.create(counterReference, { nextNumber: sequenceNumber + 1 });
    }

    const createdAt = new Date().toISOString();
    const stored = {
      employeeId: employee.id,
      leaveNumber,
      type: candidate.type,
      leavePolicyId: candidate.policyId,
      startDate: candidate.startDate,
      endDate: candidate.endDate,
      days: candidate.days,
      reason: candidate.reason,
      status: "Pending",
      sourceType: candidate.sourceType,
      sourceName: candidate.sourceName,
      sourceSubmittedAt: candidate.sourceSubmittedAt || null,
      externalRequestId: candidate.externalRequestId || null,
      idempotencyKey: identityKey,
      createdBy,
      createdAt,
      ...(candidate.verification ? { verification: candidate.verification } : {}),
      attachment: attachment.attachment || null,
      attachmentMime: attachment.attachmentMime || null,
      ...(attachmentBuffer
        ? {
            attachmentChunks,
            attachmentSize: attachmentBuffer.length,
          }
        : {}),
    };
    transaction.create(reference, stored);
    if (attachmentBuffer) {
      for (let index = 0; index < attachmentChunks; index += 1) {
        const offset = index * CHUNK_SIZE;
        transaction.create(attachments.doc(`${reference.id}_${index}`), {
          requestId: reference.id,
          index,
          data: attachmentBuffer.subarray(offset, offset + CHUNK_SIZE),
        });
      }
    }
    return {
      duplicate: false,
      request: {
        id: reference.id,
        ...stored,
        employeeName: String(employee.name || ""),
        employeeEmail: String(employee.email || ""),
      },
    };
  });
};

const loadLeaveRequestCreationData = async () => {
  const [employeeSnapshot, policies] = await Promise.all([
    employees.get(),
    getLeavePolicies(),
  ]);
  return {
    employees: employeeSnapshot.docs.map((document) => ({
      id: document.id,
      ...document.data(),
    })),
    policies,
  };
};

export const createLeaveRequest = async ({
  employeeId,
  employeeEmail,
  type,
  startDate,
  endDate,
  days,
  reason,
  sourceReference,
  attachment,
  attachmentData,
  attachmentMime,
  createdBy,
}) => {
  const { employees: employeeRecords, policies } =
    await loadLeaveRequestCreationData();
  return createValidatedLeaveRequest({
    input: {
      employeeId,
      employeeEmail,
      type,
      startDate,
      endDate,
      days,
      reason,
      sourceReference,
    },
    employees: employeeRecords,
    policies,
    sourceType: "hr_manual",
    sourceName: "HR manual entry",
    createRequestIfAbsent: (candidate) =>
      createRequestIfAbsent(candidate, createdBy, {
        attachment,
        attachmentData,
        attachmentMime,
      }),
  });
};

// A request sent from the employee's own leave page. The same checks as any other request; always Pending.
export const submitPortalLeave = async ({ employeeId, type, startDate, endDate, reason, verification }) => {
  const { employees: employeeRecords, policies } = await loadLeaveRequestCreationData();
  const request = await createValidatedLeaveRequest({
    input: { employeeId, type, startDate, endDate, reason },
    employees: employeeRecords,
    policies,
    sourceType: "employee_portal",
    sourceName: "Employee leave page",
    createRequestIfAbsent: (candidate) => createRequestIfAbsent({ ...candidate, verification }, employeeId),
  });
  await notifyHrOfLeaveRequest(request, employeeRecords.find((person) => person.id === employeeId)?.name);
  return request;
};

// A check of the file that saves nothing: the same rules as the import, against what is already
// on file and against the earlier rows of the same file (QA I-4).
const previewLeaveCandidate = () => {
  const accepted = [];
  const onFile = new Map();
  return async (candidate) => {
    if (!onFile.has(candidate.employeeId)) {
      const snapshot = await leaves.where("employeeId", "==", candidate.employeeId).get();
      onFile.set(candidate.employeeId, snapshot.docs.map((document) => ({ id: document.id, ...document.data() })));
    }
    const { identityKey } = leaveRequestIdentity(candidate);
    const existing = [...onFile.get(candidate.employeeId), ...accepted];
    if (existing.some((request) => request.idempotencyKey === identityKey || isDuplicateLeaveRequest(request, candidate))) {
      return { duplicate: true };
    }
    const overlapping = findOverlappingLeave(existing, candidate);
    if (overlapping) throw httpError(409, overlapMessage(overlapping));
    accepted.push({
      employeeId: candidate.employeeId,
      leavePolicyId: candidate.policyId,
      type: candidate.type,
      startDate: candidate.startDate,
      endDate: candidate.endDate,
      status: "Pending",
      externalRequestId: candidate.externalRequestId || null,
      sourceType: candidate.sourceType,
      leaveNumber: "earlier in this file",
    });
    return { duplicate: false, request: candidate };
  };
};

export const importLeaveRequests = async ({
  content,
  sourceType,
  sourceName,
  dateFormat,
  createdBy,
  dryRun = false,
}) => {
  const { employees: employeeRecords, policies } =
    await loadLeaveRequestCreationData();
  if (dryRun) {
    return processLeaveCsv({
      content,
      employees: employeeRecords,
      policies,
      sourceType,
      sourceName,
      dateFormat,
      dryRun: true,
      createRequestIfAbsent: previewLeaveCandidate(),
    });
  }
  return processLeaveCsv({
    content,
    employees: employeeRecords,
    policies,
    sourceType,
    sourceName,
    dateFormat,
    createRequestIfAbsent: async (candidate) => {
      const result = await createRequestIfAbsent(candidate, createdBy);
      if (candidate.status === "Approved") await flagLeave(candidate, createdBy?.name || "HR");
      return result;
    },
  });
};

export const getLeaveRequestById = async (id) => {
  const snapshot = await leaves.doc(id).get();
  if (!snapshot.exists) return null;
  return serialize(snapshot, await employeeById(snapshot.data().employeeId));
};

// Payroll saved for a month that approved leave falls in has to be reviewed again.
const flagLeave = async ({ employeeId, startDate, endDate }, by) => {
  const months = [];
  for (let month = String(startDate).slice(0, 7); month <= String(endDate).slice(0, 7);) {
    months.push(month);
    const [year, number] = month.split("-").map(Number);
    month = number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`;
  }
  await flagPayrollReview({ collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) }, { employeeId, months, kind: "leave", by });
};

export const updateLeaveStatus = async (
  id,
  status,
  reviewer,
  expectedAllocation,
) => {
  const reference = leaves.doc(id);
  const decision = await firestore.runTransaction(async (transaction) => {
    const currentSnapshot = await transaction.get(reference);
    if (!currentSnapshot.exists) return null;
    const currentRequest = {
      id: currentSnapshot.id,
      ...currentSnapshot.data(),
    };
    const employeeSnapshot = await transaction.get(
      employees.doc(currentRequest.employeeId),
    );
    if (!employeeSnapshot.exists) return null;
    const employee = { id: employeeSnapshot.id, ...employeeSnapshot.data() };
    if (!canReviewRequest(currentRequest, employee, reviewer, await approverFor(employee))) return null;
    if (currentRequest.status !== "Pending") {
      throw httpError(
        409,
        `This request was already ${currentRequest.status.toLowerCase()}`,
      );
    }

    let allocation = null;
    if (status === "Approved") {
      checkAdvanceApproval(currentRequest);
      const leaveSnapshot = await transaction.get(leaves.where("employeeId", "==", currentRequest.employeeId));
      allocation = allocationOf(currentRequest, employee, leaveSnapshot, await transaction.get(companyHolidays));

      if (expectedAllocation) {
        const expectedPaidDays = Number(expectedAllocation.paidDays);
        const expectedUnpaidDays = Number(expectedAllocation.unpaidDays);
        if (
          !Number.isFinite(expectedPaidDays) ||
          !Number.isFinite(expectedUnpaidDays) ||
          Math.abs(expectedPaidDays - allocation.paidDays) > 0.001 ||
          Math.abs(expectedUnpaidDays - allocation.unpaidDays) > 0.001 ||
          Number(expectedAllocation.leaveYear) !== allocation.leaveYear
        ) {
          throw httpError(
            409,
            "The paid and unpaid days changed. Review the updated allocation before approving.",
          );
        }
      }
    }

    transaction.update(reference, {
      status,
      reviewedBy: reviewer.id,
      reviewedAt: new Date().toISOString(),
      ...(allocation
        ? {
            paidDays: allocation.paidDays,
            unpaidDays: allocation.unpaidDays,
            paidLeaveYear: allocation.leaveYear,
            leaveTermsId: allocation.terms?.id || "",
            leaveAllocation: allocation.dates,
          }
        : {}),
    });
    return { request: currentRequest, allocation };
  });
  if (!decision) return null;
  if (status === "Approved") await flagLeave(decision.request, reviewer.name);
  await firestore.collection("leaveAuditLog").doc().set({
    action: status === "Approved" ? "request_approved" : "request_rejected",
    employeeId: decision.request.employeeId, requestId: id, actor: reviewer.name || reviewer.id,
    at: new Date().toISOString(), reason: "",
  });

  const allocationMessage = decision.allocation
    ? ` (${decision.allocation.paidDays} paid, ${decision.allocation.unpaidDays} unpaid day(s))`
    : "";
  await notifications.doc().set({
    recipientEmployeeId: decision.request.employeeId,
    type: status === "Approved" ? "leave_approved" : "leave_rejected",
    title: `Leave request ${status.toLowerCase()}`,
    message: `Your ${decision.request.type} request (${decision.request.startDate} to ${decision.request.endDate}) was ${status.toLowerCase()} by ${reviewer.name}.${allocationMessage}`,
    entityId: id,
    isRead: false,
    createdAt: new Date().toISOString(),
  });
  return getLeaveRequestById(id);
};

export const getLeaveAttachment = async (id, user) => {
  const snapshot = await leaves.doc(id).get();
  if (!snapshot.exists) return null;
  const request = snapshot.data();
  const employee = await employeeById(request.employeeId);
  if (!canAccessRequest(request, employee, user, await approverFor(employee))) return null;

  let buffer = null;
  if (request.attachmentChunks) {
    const chunks = await attachments.where("requestId", "==", id).get();
    buffer = Buffer.concat(
      chunks.docs
        .map((doc) => doc.data())
        .sort((a, b) => a.index - b.index)
        .map((chunk) => Buffer.from(chunk.data)),
    );
  } else if (request.attachmentPath) {
    // Records migrated while Firebase Storage was in use.
    [buffer] = await storageBucket.file(request.attachmentPath).download();
  }
  if (!buffer) return null;
  return {
    buffer,
    name: request.attachment || "attachment",
    mime: request.attachmentMime || "application/octet-stream",
  };
};

export const getNotifications = async (employeeId) => {
  const snapshot = await notifications.where("recipientEmployeeId", "==", employeeId).get();
  return snapshot.docs
    .map((doc) => ({ id: doc.id, ...doc.data() }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 50);
};

export const markNotificationRead = async (id, employeeId) => {
  const reference = notifications.doc(id);
  const snapshot = await reference.get();
  if (snapshot.exists && snapshot.data().recipientEmployeeId === employeeId) {
    await reference.update({ isRead: true });
  }
};

export const markAllNotificationsRead = async (employeeId) => {
  const snapshot = await notifications
    .where("recipientEmployeeId", "==", employeeId)
    .where("isRead", "==", false)
    .get();
  const batch = firestore.batch();
  snapshot.docs.forEach((doc) => batch.update(doc.ref, { isRead: true }));
  await batch.commit();
};
