import { firestore } from "../config/firebase.js";
import { getDailyAttendance } from "./payrollCalculationService.js";

const coverHoursRequests = firestore.collection("coverHoursRequests");
const attendanceRecords = firestore.collection("attendanceRecords");
const employees = firestore.collection("employees");

/**
 * Validate cover hours request data
 */
export const validateCoverHoursRequest = (data) => {
  const errors = [];

  if (!data.employeeId || typeof data.employeeId !== "string") {
    errors.push("Employee ID is required");
  }

  if (!data.originalDate || !/^\d{4}-\d{2}-\d{2}$/.test(data.originalDate)) {
    errors.push("Original date must be in YYYY-MM-DD format");
  }

  if (!data.coverDate || !/^\d{4}-\d{2}-\d{2}$/.test(data.coverDate)) {
    errors.push("Cover date must be in YYYY-MM-DD format");
  }

  if (typeof data.missingHours !== "number" || data.missingHours <= 0) {
    errors.push("Missing hours must be a positive number");
  }

  if (
    typeof data.requestedCoverHours !== "number" ||
    data.requestedCoverHours <= 0
  ) {
    errors.push("Requested cover hours must be a positive number");
  }

  if (!data.reason || typeof data.reason !== "string" || data.reason.trim().length === 0) {
    errors.push("Reason is required");
  }

  if (data.reason && data.reason.length > 500) {
    errors.push("Reason must be 500 characters or fewer");
  }

  if (data.originalDate && data.coverDate && data.originalDate === data.coverDate) {
    errors.push("Original date and cover date cannot be the same");
  }

  return errors;
};

/**
 * Get attendance record for a specific date
 */
const getAttendanceRecord = async (employeeId, date) => {
  try {
    const documentId = `${employeeId}_${date}`;
    const snapshot = await attendanceRecords.doc(documentId).get();

    if (!snapshot.exists) {
      return null;
    }

    return { id: snapshot.id, ...snapshot.data() };
  } catch (error) {
    console.error("Error fetching attendance record:", error);
    return null;
  }
};

/**
 * Get extra hours available on a specific date
 */
export const getAvailableExtraHours = async (employeeId, date) => {
  try {
    const attendance = await getAttendanceRecord(employeeId, date);

    if (!attendance) {
      return {
        error: "NO_ATTENDANCE",
        message: "No attendance record found for this date",
        availableHours: 0,
      };
    }

    const requiredHours = 9; // Policy: 9 hours per day
    const actualHours = attendance.workingHours || 0;
    const extraHours = Math.max(0, actualHours - requiredHours);

    if (extraHours <= 0) {
      return {
        error: "NO_EXTRA_HOURS",
        message: "No extra hours available on this date",
        availableHours: 0,
      };
    }

    // Check how many hours are already used/allocated
    const existingRequestsSnapshot = await coverHoursRequests
      .where("employeeId", "==", employeeId)
      .where("coverDate", "==", date)
      .where("status", "in", ["pending", "approved", "partiallyApproved"])
      .get();

    const usedHours = existingRequestsSnapshot.docs.reduce((sum, doc) => {
      const request = doc.data();
      const allocatedHours =
        request.status === "approved" || request.status === "partiallyApproved"
          ? request.approvedHours || 0
          : request.requestedCoverHours || 0;
      return sum + allocatedHours;
    }, 0);

    const availableHours = Math.max(0, extraHours - usedHours);

    return {
      extraHours,
      usedHours,
      availableHours,
      attendance: {
        date: attendance.date,
        requiredHours,
        actualHours,
        status: attendance.attendanceStatus,
      },
    };
  } catch (error) {
    console.error("Error getting available extra hours:", error);
    return {
      error: "FETCH_ERROR",
      message: "Could not fetch available extra hours",
      availableHours: 0,
    };
  }
};

/**
 * Check for duplicate or conflicting cover hours requests
 */
const checkDuplicateRequest = async (employeeId, originalDate, coverDate) => {
  try {
    const snapshot = await coverHoursRequests
      .where("employeeId", "==", employeeId)
      .where("originalDate", "==", originalDate)
      .where("coverDate", "==", coverDate)
      .where("status", "in", ["pending", "approved", "partiallyApproved"])
      .get();

    return !snapshot.empty;
  } catch (error) {
    console.error("Error checking duplicate request:", error);
    return false;
  }
};

/**
 * Create a new cover hours request
 */
export const createCoverHoursRequest = async (data, user) => {
  try {
    // Validate request data
    const errors = validateCoverHoursRequest(data);
    if (errors.length > 0) {
      return {
        error: "VALIDATION_ERROR",
        message: errors.join("; "),
        errors,
      };
    }

    const { employeeId, originalDate, missingHours, coverDate, requestedCoverHours, reason } = data;

    // Get employee details
    const employeeSnapshot = await employees.doc(employeeId).get();
    if (!employeeSnapshot.exists) {
      return { error: "EMPLOYEE_NOT_FOUND", message: "Employee not found" };
    }

    const employee = { id: employeeSnapshot.id, ...employeeSnapshot.data() };

    // Check if request already exists
    const isDuplicate = await checkDuplicateRequest(
      employeeId,
      originalDate,
      coverDate
    );
    if (isDuplicate) {
      return {
        error: "DUPLICATE_REQUEST",
        message:
          "A cover hours request for these dates already exists and is pending or approved",
      };
    }

    // Validate original date has missing hours
    const originalAttendance = await getAttendanceRecord(employeeId, originalDate);
    if (!originalAttendance) {
      return {
        error: "NO_ORIGINAL_ATTENDANCE",
        message: "No attendance record found for the original date",
      };
    }

    const requiredHours = 9;
    const originalActualHours = originalAttendance.workingHours || 0;
    const originalMissingHours = Math.max(0, requiredHours - originalActualHours);

    if (originalMissingHours <= 0) {
      return {
        error: "NO_MISSING_HOURS",
        message: "No missing hours on the original date",
      };
    }

    if (missingHours > originalMissingHours) {
      return {
        error: "INVALID_MISSING_HOURS",
        message: `Missing hours (${missingHours}) exceeds actual missing hours (${originalMissingHours}) on original date`,
      };
    }

    // Validate cover date has extra hours available
    const availableResult = await getAvailableExtraHours(employeeId, coverDate);
    if (availableResult.error) {
      return availableResult;
    }

    if (requestedCoverHours > availableResult.availableHours) {
      return {
        error: "INSUFFICIENT_EXTRA_HOURS",
        message: `Requested cover hours (${requestedCoverHours}) exceeds available extra hours (${availableResult.availableHours})`,
        availableHours: availableResult.availableHours,
      };
    }

    // Create request
    const requestRef = coverHoursRequests.doc();
    const request = {
      requestId: requestRef.id,
      employeeId,
      employeeName: employee.name,
      department: employee.department || "Unassigned",

      // Original date details
      originalDate,
      requiredHours,
      actualHours: originalActualHours,
      missingHours,

      // Cover date details
      coverDate,
      coverRequiredHours: requiredHours,
      coverActualHours: availableResult.attendance.actualHours,
      availableExtraHours: availableResult.extraHours,
      requestedCoverHours,

      // Request details
      reason: reason.trim(),
      requestDate: new Date().toISOString(),
      requestedBy: user.name || user.email || user.id,

      // Approval workflow
      status: "pending",
      reviewedAt: null,
      reviewedBy: null,
      hrComments: "",
      approvedHours: null,
      rejectionReason: null,

      // Validation
      originalAttendanceRecordId: originalAttendance.id,
      coverAttendanceRecordId: `${employeeId}_${coverDate}`,
      isAllocated: false,
      allocationReferences: [],

      // Audit trail
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      auditHistory: [
        {
          action: "created",
          timestamp: new Date().toISOString(),
          actor: user.name || user.email || user.id,
        },
      ],
    };

    await requestRef.set(request);

    return {
      success: true,
      request: { id: requestRef.id, ...request },
    };
  } catch (error) {
    console.error("Error creating cover hours request:", error);
    return {
      error: "CREATE_ERROR",
      message: "Failed to create cover hours request",
      details: error.message,
    };
  }
};

/**
 * List cover hours requests with filters
 */
export const listCoverHoursRequests = async (filters = {}) => {
  try {
    let query = coverHoursRequests;

    if (filters.employeeId) {
      query = query.where("employeeId", "==", filters.employeeId);
    }

    if (filters.status) {
      query = query.where("status", "==", filters.status);
    }

    const snapshot = await query.get();
    let requests = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

    // Apply date range filters (client-side filtering)
    if (filters.startDate) {
      requests = requests.filter((r) => r.originalDate >= filters.startDate);
    }

    if (filters.endDate) {
      requests = requests.filter((r) => r.originalDate <= filters.endDate);
    }

    // Sort by request date (newest first)
    requests.sort((a, b) => {
      return new Date(b.requestDate) - new Date(a.requestDate);
    });

    return requests;
  } catch (error) {
    console.error("Error listing cover hours requests:", error);
    return [];
  }
};

/**
 * Get single cover hours request
 */
export const getCoverHoursRequest = async (requestId) => {
  try {
    const snapshot = await coverHoursRequests.doc(requestId).get();

    if (!snapshot.exists) {
      return null;
    }

    return { id: snapshot.id, ...snapshot.data() };
  } catch (error) {
    console.error("Error fetching cover hours request:", error);
    return null;
  }
};

/**
 * Approve cover hours request
 */
export const approveCoverHours = async (
  requestId,
  approvedHours,
  hrComments,
  user
) => {
  try {
    const ref = coverHoursRequests.doc(requestId);

    return await firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);

      if (!snapshot.exists) {
        throw new Error("Cover hours request not found");
      }

      const current = snapshot.data();

      if (current.status !== "pending") {
        throw new Error(
          `Cannot approve request with status: ${current.status}`
        );
      }

      if (approvedHours > current.requestedCoverHours) {
        throw new Error(
          "Approved hours cannot exceed requested cover hours"
        );
      }

      if (approvedHours <= 0) {
        throw new Error("Approved hours must be greater than zero");
      }

      // Check if extra hours are still available
      const availableResult = await getAvailableExtraHours(
        current.employeeId,
        current.coverDate
      );

      if (availableResult.error) {
        throw new Error(
          `Cover date validation failed: ${availableResult.message}`
        );
      }

      if (approvedHours > availableResult.availableHours) {
        throw new Error(
          `Approved hours (${approvedHours}) exceeds currently available extra hours (${availableResult.availableHours})`
        );
      }

      const isFullApproval =
        Math.abs(approvedHours - current.requestedCoverHours) < 0.01;
      const newStatus = isFullApproval ? "approved" : "partiallyApproved";

      const updated = {
        ...current,
        status: newStatus,
        reviewedAt: new Date().toISOString(),
        reviewedBy: user.name || user.email || user.id,
        hrComments: hrComments || "",
        approvedHours,
        updatedAt: new Date().toISOString(),
        auditHistory: [
          ...current.auditHistory,
          {
            action: newStatus,
            approvedHours,
            hrComments: hrComments || "",
            timestamp: new Date().toISOString(),
            actor: user.name || user.email || user.id,
          },
        ],
      };

      transaction.set(ref, updated);
      return { id: requestId, ...updated };
    });
  } catch (error) {
    console.error("Error approving cover hours:", error);
    throw error;
  }
};

/**
 * Reject cover hours request
 */
export const rejectCoverHours = async (requestId, reason, user) => {
  try {
    if (!reason || reason.trim().length === 0) {
      throw new Error("Rejection reason is required");
    }

    const ref = coverHoursRequests.doc(requestId);

    return await firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);

      if (!snapshot.exists) {
        throw new Error("Cover hours request not found");
      }

      const current = snapshot.data();

      if (current.status !== "pending") {
        throw new Error(`Cannot reject request with status: ${current.status}`);
      }

      const updated = {
        ...current,
        status: "rejected",
        reviewedAt: new Date().toISOString(),
        reviewedBy: user.name || user.email || user.id,
        rejectionReason: reason.trim(),
        updatedAt: new Date().toISOString(),
        auditHistory: [
          ...current.auditHistory,
          {
            action: "rejected",
            rejectionReason: reason.trim(),
            timestamp: new Date().toISOString(),
            actor: user.name || user.email || user.id,
          },
        ],
      };

      transaction.set(ref, updated);
      return { id: requestId, ...updated };
    });
  } catch (error) {
    console.error("Error rejecting cover hours:", error);
    throw error;
  }
};

/**
 * Detect if attendance records have changed after cover hours request was created
 */
export const detectAttendanceChanges = async (requestId) => {
  try {
    const request = await getCoverHoursRequest(requestId);

    if (!request) {
      return { error: "REQUEST_NOT_FOUND", message: "Request not found" };
    }

    // Check original date attendance
    const originalAttendance = await getAttendanceRecord(
      request.employeeId,
      request.originalDate
    );
    const originalChanged =
      !originalAttendance ||
      originalAttendance.workingHours !== request.actualHours;

    // Check cover date attendance
    const coverAttendance = await getAttendanceRecord(
      request.employeeId,
      request.coverDate
    );
    const coverChanged =
      !coverAttendance ||
      coverAttendance.workingHours !== request.coverActualHours;

    return {
      requestId,
      originalDateChanged: originalChanged,
      coverDateChanged: coverChanged,
      requiresReview: originalChanged || coverChanged,
    };
  } catch (error) {
    console.error("Error detecting attendance changes:", error);
    return {
      error: "DETECTION_ERROR",
      message: "Could not detect attendance changes",
    };
  }
};

/**
 * Get cover hours request history for an employee
 */
export const getEmployeeCoverHoursHistory = async (employeeId) => {
  try {
    const snapshot = await coverHoursRequests
      .where("employeeId", "==", employeeId)
      .get();

    const requests = snapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => new Date(b.requestDate) - new Date(a.requestDate));

    return requests;
  } catch (error) {
    console.error("Error fetching employee cover hours history:", error);
    return [];
  }
};
