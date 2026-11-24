/**
 * Employee Deletion Management Controllers
 * 
 * Handles employee deletion, archival, and restoration operations.
 * All operations require HR authorization and recent re-authentication.
 */

import {
  calculateDeletionImpact,
  deleteAllEligibleData,
  deleteSelectedData,
  deleteEmployeeProfile,
  archiveEmployee,
  restoreEmployee,
  getArchivedEmployees,
  DATA_CATEGORIES,
  hasRecentPasswordProof,
} from "../services/employeeDeletionService.js";

/**
 * Check if admin is recently authenticated
 */
const requireRecentAuth = (req, res, next) => {
  if (!hasRecentPasswordProof(req.user, Date.now())) {
    return res.status(403).json({
      success: false,
      code: "REAUTH_REQUIRED",
      message: "Please confirm your password to continue with this sensitive operation.",
    });
  }
  next();
};

/**
 * GET /api/employees/:id/deletion-impact
 * Calculate and preview deletion impact for an employee
 */
export const getDeletionImpact = async (req, res) => {
  try {
    const { id } = req.params;
    const impact = await calculateDeletionImpact(id);
    
    return res.status(200).json({
      success: true,
      data: impact,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * POST /api/employees/:id/delete-all-eligible
 * Delete all eligible employee data (requires recent re-auth)
 */
export const deleteAllEligible = [
  requireRecentAuth,
  async (req, res) => {
    try {
      const { id } = req.params;
      const result = await deleteAllEligibleData(id, req.user);
      
      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      console.error("[DELETE ALL ELIGIBLE CONTROLLER ERROR]", error);
      return res.status(statusCode).json({
        success: false,
        message: error.message,
        code: error.code,
      });
    }
  },
];

/**
 * POST /api/employees/:id/delete-selected
 * Delete selected data categories (requires recent re-auth)
 */
export const deleteSelected = [
  requireRecentAuth,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { categories } = req.body;
      
      if (!Array.isArray(categories) || categories.some((item) => typeof item !== "string")) {
        return res.status(400).json({
          success: false,
          message: "Categories must be a list of data types",
        });
      }
      
      const result = await deleteSelectedData(id, req.user, categories);
      
      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      console.error("[DELETE SELECTED CONTROLLER ERROR]", error);
      return res.status(statusCode).json({
        success: false,
        message: error.message,
        code: error.code,
      });
    }
  },
];

/**
 * POST /api/employees/:id/delete-profile
 * Delete an employee profile that has no linked records, without archiving it first
 * (requires recent re-auth; the service checks the linked records again itself).
 */
export const deleteEmployeeProfileController = [
  requireRecentAuth,
  async (req, res) => {
    try {
      const result = await deleteEmployeeProfile(req.params.id, req.user);
      return res.status(200).json({ success: true, data: result });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      console.error("[DELETE EMPLOYEE PROFILE CONTROLLER ERROR]", error);
      return res.status(statusCode).json({
        success: false,
        message: statusCode >= 500 ? "The profile could not be deleted. Nothing was removed." : error.message,
        code: error.code,
        // Which records block the deletion, so the screen can list them.
        blockers: error.details?.blockers,
      });
    }
  },
];

/**
 * POST /api/employees/:id/archive
 * Archive an employee (requires recent re-auth)
 */
export const archiveEmployeeController = [
  requireRecentAuth,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { reason } = req.body;
      
      const result = await archiveEmployee(id, req.user, reason);
      
      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      console.error("[ARCHIVE EMPLOYEE CONTROLLER ERROR]", error);
      return res.status(statusCode).json({
        success: false,
        message: error.message,
        code: error.code,
      });
    }
  },
];

/**
 * POST /api/employees/:id/restore
 * Restore an archived employee
 */
export const restoreEmployeeController = [
  requireRecentAuth,
  async (req, res) => {
    try {
      const { id } = req.params;
      const result = await restoreEmployee(id, req.user);

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      const statusCode = error.statusCode || 500;
      console.error("[RESTORE EMPLOYEE CONTROLLER ERROR]", error);
      return res.status(statusCode).json({
        success: false,
        message: error.message,
        code: error.code,
      });
    }
  },
];

/**
 * GET /api/employees/archived
 * Get list of archived employees
 */
export const getArchivedEmployeesController = async (req, res) => {
  try {
    const archivedEmployees = await getArchivedEmployees(req.user);
    
    return res.status(200).json({
      success: true,
      data: archivedEmployees,
    });
  } catch (error) {
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * GET /api/employees/deletion-categories
 * Get list of data categories and their deletion rules
 */
export const getDeletionCategories = async (req, res) => {
  try {
    return res.status(200).json({
      success: true,
      data: Object.values(DATA_CATEGORIES),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
