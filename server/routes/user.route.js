import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import authorize from "../middleware/roleMiddleware.js";
import {
  createUser,
  disableUser,
  getEmployeeOptions,
  getAccountNumber,
  getProfilePhoto,
  getProfilePhotos,
  saveEmployeePhoto,
  removeEmployeePhoto,
  removeProfilePhoto,
  saveProfilePhoto,
  getUserById,
  getUsers,
  importEmployeesCsv,
  updateUser,
  readEmploymentEnd,
  saveEmploymentEnd,
  listEmployeeDocuments,
  keepAfterWorkbuddyRemoval,
  uploadEmployeeDocument,
  deleteEmployeeDocument,
  downloadEmployeeDocument,
} from "../controllers/user.controller.js";
import {
  getDeletionImpact,
  deleteAllEligible,
  deleteSelected,
  deleteEmployeeProfileController,
  archiveEmployeeController,
  restoreEmployeeController,
  getArchivedEmployeesController,
  getDeletionCategories,
} from "../controllers/employeeDeletion.controller.js";
import identityDocRoute from "./identityDoc.route.js";
import requirePermission from "../middleware/permissionMiddleware.js";

const router = express.Router();
router.use(authMiddleware, authorize("HR"));
// Optional per-user limits (utils/permissions.js); users without a list keep full access.
const editsEmployees = requirePermission("employees");
const managesAccounts = requirePermission("accounts");

router.get("/all", getUsers);
router.get("/options", getEmployeeOptions);
router.get("/photos", getProfilePhotos);

router.put("/me/photo", saveProfilePhoto);
router.delete("/me/photo", removeProfilePhoto);

router.post("/", editsEmployees, createUser);
router.post("/import", editsEmployees, importEmployeesCsv);
// Employee Deletion Management (static paths must precede "/:id")
router.get("/deletion-categories", getDeletionCategories);
router.get("/archived", getArchivedEmployeesController);
router.get("/:id", getUserById);
router.get("/:id/account-number", requirePermission("payroll"), getAccountNumber);
router.get("/:id/photo", getProfilePhoto);
router.put("/:id/photo", saveEmployeePhoto);
router.delete("/:id/photo", removeEmployeePhoto);
router.patch("/:id", editsEmployees, updateUser);
router.get("/:id/employment-end", readEmploymentEnd);
router.put("/:id/employment-end", managesAccounts, saveEmploymentEnd);
router.patch("/:id/disable", managesAccounts, disableUser);
router.post("/:id/keep-after-workbuddy-removal", managesAccounts, keepAfterWorkbuddyRemoval);

// Identity Documents
router.use("/:id/identity", identityDocRoute);

// Personnel Documents
router.get("/:id/documents", editsEmployees, listEmployeeDocuments);
router.post("/:id/documents", editsEmployees, uploadEmployeeDocument);
router.get("/:id/documents/:docId/download", editsEmployees, downloadEmployeeDocument);
router.delete("/:id/documents/:docId", editsEmployees, deleteEmployeeDocument);

// Employee Deletion Management
router.get("/:id/deletion-impact", getDeletionImpact);
router.post("/:id/delete-all-eligible", managesAccounts, deleteAllEligible);
router.post("/:id/delete-selected", managesAccounts, deleteSelected);
router.post("/:id/delete-profile", managesAccounts, deleteEmployeeProfileController);
router.post("/:id/archive", managesAccounts, archiveEmployeeController);
router.post("/:id/restore", managesAccounts, restoreEmployeeController);

export default router;
