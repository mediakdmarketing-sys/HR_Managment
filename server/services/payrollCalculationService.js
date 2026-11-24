import { firestore } from "../config/firebase.js";

const employees = firestore.collection("employees");
const attendanceRecords = firestore.collection("attendanceRecords");
const attendanceMonthlySummaries = firestore.collection("attendanceMonthlySummaries");
const employmentContracts = firestore.collection("employmentContracts");
const payrollCalculations = firestore.collection("payrollCalculations");
const coverHoursRequests = firestore.collection("coverHoursRequests");
const leaveRequests = firestore.collection("leaveRequests");

// Policy configuration (will be configurable via payrollPolicies collection in future)
const PAYROLL_POLICY = {
  workingDaysOfWeek: [1, 2, 3, 4, 5, 6], // Mon-Sat
  excludedDaysOfWeek: [0], // Sunday
  requiredHoursPerDay: 9,
  scheduledStartTime: "08:00",
  scheduledEndTime: "18:00",
  scheduledBreakDuration: 1, // hours
  defaultCurrency: "LKR",
  roundingDecimalPlaces: 2,
};

/**
 * Round number to specified decimal places
 */
const round = (value, decimals = 2) => {
  const multiplier = Math.pow(10, decimals);
  return Math.round(value * multiplier) / multiplier;
};

/**
 * Get all dates in a month with day-of-week information
 */
export const getCalendarMonth = (period) => {
  const [year, month] = period.split("-").map(Number);
  const firstDay = new Date(year, month - 1, 1);
  const lastDay = new Date(year, month, 0);

  const dates = [];
  const workingDays = [];
  const excludedDays = [];

  for (let date = new Date(firstDay); date <= lastDay; date.setDate(date.getDate() + 1)) {
    const dayOfWeek = date.getDay();
    const dateStr = date.toISOString().split("T")[0];
    const dayName = date.toLocaleDateString("en-US", { weekday: "long" });

    const dateInfo = {
      date: dateStr,
      dayOfWeek,
      dayName,
      isWorkingDay: PAYROLL_POLICY.workingDaysOfWeek.includes(dayOfWeek),
      isSunday: dayOfWeek === 0,
      isHoliday: false, // Future feature
    };

    dates.push(dateInfo);

    if (dateInfo.isWorkingDay) {
      workingDays.push(dateInfo);
    } else {
      excludedDays.push(dateInfo);
    }
  }

  return {
    period,
    year,
    month,
    monthStartDate: firstDay.toISOString().split("T")[0],
    monthEndDate: lastDay.toISOString().split("T")[0],
    totalCalendarDays: lastDay.getDate(),
    dates,
    workingDays,
    excludedDays,
    totalWorkingDays: workingDays.length,
    totalSundays: excludedDays.filter((d) => d.isSunday).length,
    totalHolidays: 0, // Future feature
  };
};

/**
 * Get approved offer letter for employee for specific period
 */
export const getApprovedOfferLetter = async (employeeId, period) => {
  try {
    const [year, month] = period.split("-").map(Number);
    const periodDate = new Date(year, month - 1, 1);

    const contractsSnapshot = await employmentContracts
      .where("partyType", "==", "employee")
      .where("partyId", "==", employeeId)
      .get();

    if (contractsSnapshot.empty) {
      return { error: "NO_CONTRACTS", message: "No employment contract found" };
    }

    // Find approved contracts with salary information
    const approvedContracts = contractsSnapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((contract) => {
        const hasRequiredFields =
          contract.contract &&
          contract.contract.salaryAmount &&
          contract.contract.startDate;

        if (!hasRequiredFields) return false;

        // Check if contract is effective for the payroll period
        const startDate = new Date(contract.contract.startDate + "T00:00:00Z");
        const endDate = contract.contract.endDate
          ? new Date(contract.contract.endDate + "T00:00:00Z")
          : null;

        const isEffective =
          startDate <= periodDate && (!endDate || endDate >= periodDate);

        return isEffective;
      });

    if (approvedContracts.length === 0) {
      return {
        error: "NO_APPROVED_CONTRACT",
        message: "No approved contract found for this period",
      };
    }

    if (approvedContracts.length > 1) {
      return {
        error: "MULTIPLE_CONTRACTS",
        message: "Multiple contracts found for this period",
        contracts: approvedContracts,
      };
    }

    return { contract: approvedContracts[0] };
  } catch (error) {
    console.error("Error fetching approved offer letter:", error);
    return {
      error: "FETCH_ERROR",
      message: "Could not fetch employment contract",
    };
  }
};

/**
 * Extract and parse salary from offer letter
 */
export const extractSalaryFromContract = (contract) => {
  try {
    const salaryAmount = contract.contract.salaryAmount;
    const currency = contract.contract.currency || PAYROLL_POLICY.defaultCurrency;

    // Remove commas and parse as float
    const cleanedAmount = String(salaryAmount).replace(/,/g, "").trim();
    const salary = parseFloat(cleanedAmount);

    if (!Number.isFinite(salary) || salary <= 0) {
      return {
        error: "INVALID_SALARY",
        message: "Salary amount is invalid",
      };
    }

    return {
      monthlySalary: round(salary),
      currency,
      effectiveDate: contract.contract.startDate,
      contractId: contract.id,
    };
  } catch (error) {
    console.error("Error extracting salary:", error);
    return {
      error: "EXTRACTION_ERROR",
      message: "Could not extract salary from contract",
    };
  }
};

/**
 * Get daily attendance records for employee for specific period
 */
export const getDailyAttendance = async (employeeId, period) => {
  try {
    const [year, month] = period.split("-").map(Number);
    const monthStr = period; // YYYY-MM format

    // Get all daily records for the month
    const snapshot = await attendanceRecords
      .where("employeeId", "==", employeeId)
      .get();

    const records = snapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((record) => record.date && record.date.startsWith(monthStr))
      .sort((a, b) => a.date.localeCompare(b.date));

    return records;
  } catch (error) {
    console.error("Error fetching daily attendance:", error);
    return [];
  }
};

/**
 * Get monthly attendance summary for employee
 */
export const getMonthlyAttendanceSummary = async (employeeId, period) => {
  try {
    const documentId = `${employeeId}_${period}`;
    const snapshot = await attendanceMonthlySummaries.doc(documentId).get();

    if (!snapshot.exists) {
      return null;
    }

    return { id: snapshot.id, ...snapshot.data() };
  } catch (error) {
    console.error("Error fetching monthly attendance summary:", error);
    return null;
  }
};

/**
 * Get approved cover hours for employee for specific period
 */
export const getApprovedCoverHours = async (employeeId, period) => {
  try {
    const snapshot = await coverHoursRequests
      .where("employeeId", "==", employeeId)
      .where("status", "==", "approved")
      .get();

    const requests = snapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((request) => {
        // Filter to requests where originalDate is in the payroll period
        return request.originalDate && request.originalDate.startsWith(period);
      });

    return requests;
  } catch (error) {
    console.error("Error fetching approved cover hours:", error);
    return [];
  }
};

/**
 * Get approved leave requests for employee for specific period
 */
export const getApprovedLeave = async (employeeId, period) => {
  try {
    const [year, month] = period.split("-").map(Number);
    const monthStart = new Date(year, month - 1, 1);
    const monthEnd = new Date(year, month, 0);

    const snapshot = await leaveRequests
      .where("employeeId", "==", employeeId)
      .where("status", "==", "approved")
      .get();

    const requests = snapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((request) => {
        const startDate = new Date(request.startDate + "T00:00:00Z");
        const endDate = new Date(request.endDate + "T00:00:00Z");

        // Check if leave overlaps with payroll period
        return startDate <= monthEnd && endDate >= monthStart;
      });

    return requests;
  } catch (error) {
    console.error("Error fetching approved leave:", error);
    return [];
  }
};

/**
 * Calculate payroll for an employee for a specific period
 */
export const calculatePayroll = async (employeeId, period, options = {}) => {
  try {
    const { force = false } = options;

    // Check if calculation already exists
    const calculationId = `${employeeId}_${period}`;
    const existingSnapshot = await payrollCalculations.doc(calculationId).get();

    if (existingSnapshot.exists && !force) {
      const existing = existingSnapshot.data();
      if (existing.status === "approved" || existing.status === "paid") {
        return {
          error: "ALREADY_APPROVED",
          message: "Payroll is already approved and cannot be recalculated",
          calculation: { id: existingSnapshot.id, ...existing },
        };
      }
    }

    // 1. Get employee details
    const employeeSnapshot = await employees.doc(employeeId).get();
    if (!employeeSnapshot.exists) {
      return { error: "EMPLOYEE_NOT_FOUND", message: "Employee not found" };
    }

    const employee = { id: employeeSnapshot.id, ...employeeSnapshot.data() };

    if (employee.status !== "Active") {
      return {
        error: "EMPLOYEE_INACTIVE",
        message: "Employee is not active",
      };
    }

    // 2. Get calendar month
    const calendar = getCalendarMonth(period);

    // 3. Get approved offer letter
    const offerLetterResult = await getApprovedOfferLetter(employeeId, period);
    if (offerLetterResult.error) {
      return {
        error: offerLetterResult.error,
        message: offerLetterResult.message,
        reviewFlags: [`Offer Letter: ${offerLetterResult.message}`],
      };
    }

    // 4. Extract salary
    const salaryResult = extractSalaryFromContract(offerLetterResult.contract);
    if (salaryResult.error) {
      return {
        error: salaryResult.error,
        message: salaryResult.message,
        reviewFlags: [`Salary: ${salaryResult.message}`],
      };
    }

    // 5. Get attendance records
    const dailyAttendance = await getDailyAttendance(employeeId, period);
    const monthlySummary = await getMonthlyAttendanceSummary(employeeId, period);

    // 6. Get approved cover hours
    const approvedCoverHours = await getApprovedCoverHours(employeeId, period);

    // 7. Get approved leave
    const approvedLeave = await getApprovedLeave(employeeId, period);

    // 8. Calculate daily breakdown
    const reviewFlags = [];
    const dailyBreakdown = calendar.workingDays.map((dateInfo) => {
      const attendance = dailyAttendance.find((a) => a.date === dateInfo.date);

      const requiredHours = PAYROLL_POLICY.requiredHoursPerDay;
      const actualHours = attendance?.workingHours || 0;
      const breakTime = attendance?.totalBreakTime || 0;

      // Check for leave on this date
      const leaveOnDate = approvedLeave.find((leave) => {
        const leaveStart = new Date(leave.startDate + "T00:00:00Z");
        const leaveEnd = new Date(leave.endDate + "T00:00:00Z");
        const checkDate = new Date(dateInfo.date + "T00:00:00Z");
        return checkDate >= leaveStart && checkDate <= leaveEnd;
      });

      // Calculate missing and extra hours
      let missingHours = 0;
      let extraHours = 0;

      if (leaveOnDate) {
        // Leave policy: Treat as special case (future feature)
        // For now, don't count missing hours on leave days
        missingHours = 0;
        extraHours = 0;
      } else if (attendance && attendance.attendanceStatus === "Present") {
        missingHours = Math.max(0, requiredHours - actualHours);
        extraHours = Math.max(0, actualHours - requiredHours);
      } else if (!attendance || attendance.attendanceStatus === "Absent") {
        missingHours = requiredHours; // Full day absent
      }

      // Find approved cover hours for this date
      const approvedCoverForDate = approvedCoverHours
        .filter((c) => c.originalDate === dateInfo.date)
        .reduce((sum, c) => sum + (c.approvedHours || 0), 0);

      // Net missing hours after cover
      const netMissingHours = Math.max(0, missingHours - approvedCoverForDate);

      // Flags for HR review
      const flags = [];
      if (!attendance) {
        flags.push("No attendance record");
      }
      if (leaveOnDate) {
        flags.push(`Approved leave: ${leaveOnDate.type || "Leave"}`);
      }
      if (approvedCoverForDate > 0) {
        flags.push(`Cover hours applied: ${approvedCoverForDate}h`);
      }

      return {
        date: dateInfo.date,
        day: dateInfo.dayName,
        isWorkingDay: true,
        isSunday: false,
        isHoliday: false,
        attendanceStatus: leaveOnDate
          ? "On Leave"
          : attendance?.attendanceStatus || "Absent",
        requiredHours: round(requiredHours),
        actualHours: round(actualHours),
        breakTime: round(breakTime),
        missingHours: round(missingHours),
        extraHours: round(extraHours),
        approvedCoverHours: round(approvedCoverForDate),
        netMissingHours: round(netMissingHours),
        leaveType: leaveOnDate?.type || null,
        leaveApproved: !!leaveOnDate,
        flags,
      };
    });

    // Add Sunday entries (not counted in calculations)
    calendar.excludedDays.forEach((dateInfo) => {
      dailyBreakdown.push({
        date: dateInfo.date,
        day: dateInfo.dayName,
        isWorkingDay: false,
        isSunday: dateInfo.isSunday,
        isHoliday: dateInfo.isHoliday,
        attendanceStatus: "Sunday",
        requiredHours: 0,
        actualHours: 0,
        breakTime: 0,
        missingHours: 0,
        extraHours: 0,
        approvedCoverHours: 0,
        netMissingHours: 0,
        leaveType: null,
        leaveApproved: false,
        flags: ["Not a working day"],
      });
    });

    // Sort by date
    dailyBreakdown.sort((a, b) => a.date.localeCompare(b.date));

    // 9. Calculate totals
    const daysPresent = dailyBreakdown.filter(
      (d) => d.isWorkingDay && d.attendanceStatus === "Present"
    ).length;
    const daysAbsent = dailyBreakdown.filter(
      (d) => d.isWorkingDay && d.attendanceStatus === "Absent"
    ).length;
    const daysOnLeave = dailyBreakdown.filter(
      (d) => d.isWorkingDay && d.leaveApproved
    ).length;

    const totalActualHours = dailyBreakdown
      .filter((d) => d.isWorkingDay)
      .reduce((sum, d) => sum + d.actualHours, 0);

    const totalBreakTime = dailyBreakdown
      .filter((d) => d.isWorkingDay)
      .reduce((sum, d) => sum + d.breakTime, 0);

    const totalMissingHours = dailyBreakdown
      .filter((d) => d.isWorkingDay)
      .reduce((sum, d) => sum + d.missingHours, 0);

    const totalExtraHours = dailyBreakdown
      .filter((d) => d.isWorkingDay)
      .reduce((sum, d) => sum + d.extraHours, 0);

    const totalApprovedCoverHours = dailyBreakdown
      .filter((d) => d.isWorkingDay)
      .reduce((sum, d) => sum + d.approvedCoverHours, 0);

    const remainingMissingHours = dailyBreakdown
      .filter((d) => d.isWorkingDay)
      .reduce((sum, d) => sum + d.netMissingHours, 0);

    // 10. Calculate salary breakdown
    const monthlySalary = salaryResult.monthlySalary;
    const dailySalary = monthlySalary / calendar.totalWorkingDays;
    const hourlySalary = dailySalary / PAYROLL_POLICY.requiredHoursPerDay;

    const noPayDeduction = remainingMissingHours * hourlySalary;
    const finalSalary = monthlySalary - noPayDeduction;

    // 11. Generate review flags
    const missingAttendanceCount = dailyBreakdown.filter(
      (d) => d.isWorkingDay && d.flags.includes("No attendance record")
    ).length;

    if (missingAttendanceCount > 0) {
      reviewFlags.push(
        `${missingAttendanceCount} day(s) without attendance records`
      );
    }

    if (offerLetterResult.contracts && offerLetterResult.contracts.length > 1) {
      reviewFlags.push("Multiple contracts found - manual review needed");
    }

    if (totalApprovedCoverHours > 0) {
      reviewFlags.push(
        `${totalApprovedCoverHours} cover hours applied from ${approvedCoverHours.length} request(s)`
      );
    }

    // 12. Build payroll calculation object
    const calculation = {
      employeeId,
      employeeName: employee.name,
      department: employee.department || "Unassigned",
      designation: employee.designation || employee.role || "Employee",
      period,

      // Salary source
      salarySource: "offerLetter",
      offerLetterId: salaryResult.contractId,
      monthlySalary: round(monthlySalary),
      currency: salaryResult.currency,

      // Calendar
      monthStartDate: calendar.monthStartDate,
      monthEndDate: calendar.monthEndDate,
      totalCalendarDays: calendar.totalCalendarDays,
      totalWorkingDays: calendar.totalWorkingDays,
      totalSundays: calendar.totalSundays,
      totalHolidays: calendar.totalHolidays,

      // Required hours
      requiredHoursPerDay: PAYROLL_POLICY.requiredHoursPerDay,
      totalRequiredHours: calendar.totalWorkingDays * PAYROLL_POLICY.requiredHoursPerDay,

      // Actual attendance
      daysPresent,
      daysAbsent,
      daysOnLeave,
      totalActualHours: round(totalActualHours),
      totalBreakTime: round(totalBreakTime),

      // Daily breakdown
      dailyAttendance: dailyBreakdown,

      // Salary calculations
      dailySalary: round(dailySalary),
      hourlySalary: round(hourlySalary),
      totalMissingHours: round(totalMissingHours),
      totalExtraHours: round(totalExtraHours),
      totalApprovedCoverHours: round(totalApprovedCoverHours),
      remainingMissingHours: round(remainingMissingHours),
      noPayDeduction: round(noPayDeduction),
      finalSalary: round(finalSalary),

      // Status
      status: reviewFlags.length > 0 ? "needsAttention" : "draft",
      reviewFlags,
      hrNotes: "",

      // Audit trail
      calculatedAt: new Date().toISOString(),
      calculatedBy: "System",
      approvedAt: null,
      approvedBy: null,
      lastModifiedAt: new Date().toISOString(),
      lastModifiedBy: "System",
      version: 1,
    };

    // 13. Save to Firestore
    await payrollCalculations.doc(calculationId).set(calculation);

    return {
      success: true,
      calculation: { id: calculationId, ...calculation },
    };
  } catch (error) {
    console.error("Error calculating payroll:", error);
    return {
      error: "CALCULATION_ERROR",
      message: "Failed to calculate payroll",
      details: error.message,
    };
  }
};

/**
 * Get payroll calculation for employee
 */
export const getPayrollCalculation = async (employeeId, period) => {
  try {
    const calculationId = `${employeeId}_${period}`;
    const snapshot = await payrollCalculations.doc(calculationId).get();

    if (!snapshot.exists) {
      return null;
    }

    return { id: snapshot.id, ...snapshot.data() };
  } catch (error) {
    console.error("Error fetching payroll calculation:", error);
    return null;
  }
};

/**
 * List all payroll calculations for a period
 */
export const listPayrollCalculations = async (period) => {
  try {
    const snapshot = await payrollCalculations
      .where("period", "==", period)
      .get();

    const calculations = snapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => a.employeeName.localeCompare(b.employeeName));

    return calculations;
  } catch (error) {
    console.error("Error listing payroll calculations:", error);
    return [];
  }
};

/**
 * Batch calculate payroll for all active employees
 */
export const batchCalculatePayroll = async (period, employeeIds = null) => {
  try {
    let targetEmployees;

    if (employeeIds && Array.isArray(employeeIds)) {
      // Calculate for specific employees
      const promises = employeeIds.map((id) => employees.doc(id).get());
      const snapshots = await Promise.all(promises);
      targetEmployees = snapshots
        .filter((snapshot) => snapshot.exists)
        .map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }));
    } else {
      // Calculate for all active employees
      const snapshot = await employees.where("status", "==", "Active").get();
      targetEmployees = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      }));
    }

    const results = {
      total: targetEmployees.length,
      successful: 0,
      failed: 0,
      errors: [],
    };

    // Process in batches to avoid overwhelming Firestore
    const BATCH_SIZE = 10;
    for (let i = 0; i < targetEmployees.length; i += BATCH_SIZE) {
      const batch = targetEmployees.slice(i, i + BATCH_SIZE);
      const promises = batch.map((employee) =>
        calculatePayroll(employee.id, period, { force: false })
          .then((result) => {
            if (result.success || result.calculation) {
              results.successful++;
            } else {
              results.failed++;
              results.errors.push({
                employeeId: employee.id,
                employeeName: employee.name,
                error: result.error || "Unknown error",
                message: result.message,
              });
            }
          })
          .catch((error) => {
            results.failed++;
            results.errors.push({
              employeeId: employee.id,
              employeeName: employee.name,
              error: "EXCEPTION",
              message: error.message,
            });
          })
      );

      await Promise.all(promises);
    }

    return results;
  } catch (error) {
    console.error("Error in batch payroll calculation:", error);
    throw error;
  }
};

/**
 * Approve payroll calculation
 */
export const approvePayroll = async (employeeId, period, user, hrNotes = "") => {
  try {
    const calculationId = `${employeeId}_${period}`;
    const ref = payrollCalculations.doc(calculationId);

    return await firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);

      if (!snapshot.exists) {
        throw new Error("Payroll calculation not found");
      }

      const current = snapshot.data();

      if (current.status === "paid") {
        throw new Error("Cannot modify paid payroll");
      }

      const updated = {
        ...current,
        status: "approved",
        hrNotes: hrNotes || current.hrNotes,
        approvedAt: new Date().toISOString(),
        approvedBy: user.name || user.email || user.id,
        lastModifiedAt: new Date().toISOString(),
        lastModifiedBy: user.name || user.email || user.id,
        version: current.version + 1,
      };

      transaction.set(ref, updated);
      return { id: calculationId, ...updated };
    });
  } catch (error) {
    console.error("Error approving payroll:", error);
    throw error;
  }
};

/**
 * Get payroll summary for dashboard
 */
export const getPayrollSummary = async (period) => {
  try {
    const calculations = await listPayrollCalculations(period);

    const summary = {
      period,
      totalEmployees: calculations.length,
      byStatus: {
        draft: 0,
        pendingReview: 0,
        needsAttention: 0,
        approved: 0,
        paid: 0,
      },
      totalMonthlySalary: 0,
      totalNoPayDeductions: 0,
      finalNetPayroll: 0,
      reviewFlagsCount: 0,
    };

    calculations.forEach((calc) => {
      summary.byStatus[calc.status] = (summary.byStatus[calc.status] || 0) + 1;
      summary.totalMonthlySalary += calc.monthlySalary || 0;
      summary.totalNoPayDeductions += calc.noPayDeduction || 0;
      summary.finalNetPayroll += calc.finalSalary || 0;
      summary.reviewFlagsCount +=
        calc.reviewFlags && calc.reviewFlags.length > 0 ? 1 : 0;
    });

    summary.totalMonthlySalary = round(summary.totalMonthlySalary);
    summary.totalNoPayDeductions = round(summary.totalNoPayDeductions);
    summary.finalNetPayroll = round(summary.finalNetPayroll);

    return summary;
  } catch (error) {
    console.error("Error getting payroll summary:", error);
    throw error;
  }
};
