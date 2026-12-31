import { getEmploymentEnd, setEmploymentEnd } from "../services/employmentEndService.js";
import { isEmployeeId, MAX_PHOTO_IDS, validatePhoto } from "../utils/profilePhoto.js";
import * as userService
from "../services/userService.js";
import { logAudit } from "../services/auditService.js";
import { resetBirthdayReminderCheck } from "../services/birthdayService.js";
import {
  isRecentlyAuthenticated,
  maskAccountNumber,
} from "../utils/employeeDirectory.js";
import { hasPermission } from "../utils/permissions.js";

// Who did it, for the audit trail: the HR account's id and name.
const actorOf = (req) => ({ id: req.user?.id || "", name: req.user?.name || req.user?.email || "" });

// Account numbers leave the server in full only through the reauthenticated HR endpoint.
const canSeeBank = (employeeId, viewer) => viewer.role === "HR" || employeeId === viewer.id;

// Firebase sets auth_time when the user last entered their password (login or re-auth).
const recentlyAuthenticated = (viewer) =>
  isRecentlyAuthenticated(viewer.auth_time, Date.now());

const reauthRequired = (res) =>
  res.status(403).json({
    success: false,
    code: "REAUTH_REQUIRED",
    message: "Please confirm your password to continue.",
  });

const forViewer = (employee, viewer) => {
  if (!employee) return employee;
  const { accountNumber, uid, ...visible } = employee;
  visible.isAuthenticationLinked = Boolean(uid);
  if (!canSeeBank(employee.id, viewer)) {
    delete visible.bankName;
    return visible;
  }
  return { ...visible, accountNumberMasked: maskAccountNumber(accountNumber) };
};
export const getUsers = async (
  req,
  res
) => {

  try {

    const page =
      parseInt(req.query.page) || 1;

    const limit =
      parseInt(req.query.limit) || 10;

    const role =
      req.query.role || "all";

    const data =
      await userService.getUsersService(
        page,
        limit,
        role
      );

    res.status(200).json({
      success: true,
      data: { ...data, users: data.users.map((user) => forViewer(user, req.user)) },
    });

  } catch (error) {

    res.status(500).json({
      success: false,
      message: error.message,
    });

  }
};

export const getEmployeeOptions = async (req, res) => {
  try {
    const options = await userService.getEmployeeOptionsService();
    return res.status(200).json({ success: true, data: options });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const createUser = async (req, res) => {
  try {
    if (String(req.body?.role || "").trim() === "HR" && !hasPermission(req.user, "accounts")) {
      return res.status(403).json({ success: false, code: "PERMISSION_REQUIRED", message: "Your account cannot give HR access." });
    }
    if (
      Object.prototype.hasOwnProperty.call(req.body || {}, "password") ||
      Object.prototype.hasOwnProperty.call(req.body || {}, "uid")
    ) {
      return res.status(400).json({
        success: false,
        message: "Authentication credentials are not accepted for employee directory records.",
      });
    }

    const user = await userService.createUserService(req.body || {}, { joiningDateSource: req.body?.joiningDateSource, actor: actorOf(req), arrival: "manual" });
    return res.status(201).json({
      success: true,
      data: forViewer(user, req.user),
    });
  } catch (error) {
    const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    if (statusCode === 500) console.error("Could not create employee directory record.");
    return res.status(statusCode).json({
      success: false,
      message: statusCode === 500 ? "Could not create employee directory record." : error.message,
    });
  }
};

export const importEmployeesCsv = async (req, res) => {
  try {
    const result = await userService.importEmployeesCsvService(req.body?.content, {
      dryRun: req.body?.dryRun === true,
      canAssignHr: hasPermission(req.user, "accounts"),
      joiningDateSource: req.body?.joiningDateSource,
      fileName: req.body?.fileName,
      actor: actorOf(req),
    });
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    if (statusCode === 500) console.error("Could not import employee directory CSV.");
    return res.status(statusCode).json({
      success: false,
      message: statusCode === 500 ? "Could not import employee directory CSV." : error.message,
    });
  }
};

export const getUserById = async (req, res) => {
  try {
    const user = await userService.getUserByIdService(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: "Employee not found" });
    }
    return res.status(200).json({ success: true, data: forViewer(user, req.user) });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Personal details are optional; when present they must be well formed.
const personalDetailsError = ({ personalEmail, phone, dateOfBirth }) => {
  if (personalEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(personalEmail)) {
    return "Personal email is not valid";
  }
  if (phone && !/^\+?[0-9\s()-]{7,20}$/.test(phone)) return "Phone number is not valid";
  if (dateOfBirth) {
    const date = new Date(`${dateOfBirth}T00:00:00`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || Number.isNaN(date.getTime()) || date > new Date()) {
      return "Date of birth is not valid";
    }
  }
  return null;
};

const bankDetailsError = ({ bankName, accountNumber }) => {
  if (bankName !== undefined && String(bankName).trim().length > 80) return "Bank name is too long";
  if (accountNumber && !/^[0-9]{6,20}$/.test(String(accountNumber))) {
    return "Account number must be 6 to 20 digits";
  }
  return null;
};

export const getAccountNumber = async (req, res) => {
  try {
    if (!canSeeBank(req.params.id, req.user)) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }
    if (!recentlyAuthenticated(req.user)) return reauthRequired(res);
    const user = await userService.getUserByIdService(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: "Employee not found" });
    }
    await logAudit({
      action: "ACCOUNT_NUMBER_REVEALED",
      employeeId: req.params.id,
      performedBy: req.user.name || req.user.email,
    });
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ success: true, data: { accountNumber: user.accountNumber || "" } });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// For HR users with a limited permission list (utils/permissions.js): bank account numbers need
// payroll access, and changing someone's status, or who is HR, needs account management.
const accountChangeRefusal = async (req, body) => {
  if (body.accountNumber !== undefined && !hasPermission(req.user, "payroll")) {
    return "Your account does not have access to bank details.";
  }
  if (hasPermission(req.user, "accounts") || (body.role === undefined && body.status === undefined)) return null;
  const current = await userService.getUserByIdService(req.params.id);
  if (!current) return null;
  const changed = (field) => body[field] !== undefined && String(body[field]).trim() !== String(current[field] ?? "").trim();
  if (changed("status")) return "Your account cannot change an employee's status.";
  if (changed("role") && [current.role, String(body.role).trim()].includes("HR")) return "Your account cannot change who has HR access.";
  return null;
};

const endDateAnswer = async (res, work) => {
  try {
    return res.status(200).json({ success: true, data: await work() });
  } catch (error) {
    const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    if (statusCode === 500) console.error("Could not read or save the employment end date.");
    return res.status(statusCode).json({ success: false, message: statusCode === 500 ? "Could not read or save the employment end date." : error.message });
  }
};
export const readEmploymentEnd = (req, res) => endDateAnswer(res, () => getEmploymentEnd(req.params.id));
export const saveEmploymentEnd = (req, res) => endDateAnswer(res, () => setEmploymentEnd(req.params.id, req.body, actorOf(req)));

export const updateUser = async (req, res) => {
  try {
    const body = { ...(req.body || {}) };
    if (body.accountNumber !== undefined && !recentlyAuthenticated(req.user)) {
      return reauthRequired(res);
    }
    // Account numbers are stored as digits only, without spaces or dashes.
    if (typeof body.accountNumber === "string") {
      body.accountNumber = body.accountNumber.replace(/[\s-]/g, "");
    }
    if (typeof body.bankName === "string") body.bankName = body.bankName.trim();
    const validationError = personalDetailsError(body) || bankDetailsError(body);
    if (validationError) {
      return res.status(400).json({ success: false, message: validationError });
    }
    const refused = await accountChangeRefusal(req, body);
    if (refused) return res.status(403).json({ success: false, code: "PERMISSION_REQUIRED", message: refused });
    const user = await userService.updateUserService(req.params.id, body, req.user.name || req.user.email, { actor: actorOf(req), joiningDateSource: body.joiningDateSource });
    if (!user) {
      return res.status(404).json({ success: false, message: "Employee not found" });
    }
    if (body.dateOfBirth !== undefined) resetBirthdayReminderCheck();
    return res.status(200).json({ success: true, data: forViewer(user, req.user) });
  } catch (error) {
    const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    if (statusCode === 500) console.error("Could not update employee directory record.");
    return res.status(statusCode).json({
      success: false,
      message: statusCode === 500 ? "Could not update employee directory record." : error.message,
    });
  }
};

export const disableUser = async (req, res) => {
  try {
    const user = await userService.disableUserService(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: "Employee not found" });
    }
    return res.status(200).json({ success: true, data: forViewer(user, req.user) });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};
// ---- Profile photos (HR sessions only; see utils/profilePhoto.js for the checks) ----
const photoError = (res, error, fallback) => {
  const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
  if (statusCode === 500) console.error(fallback);
  return res.status(statusCode).json({ success: false, message: statusCode === 500 ? fallback : error.message });
};
const performer = (user) => user?.name || user?.email || "HR";

// HR's answer to "removed in WorkBuddy, remove here too?" when the answer is no.
export const keepAfterWorkbuddyRemoval = async (req, res) => {
  try {
    const user = await userService.keepAfterWorkbuddyRemovalService(req.params.id, actorOf(req));
    if (!user) return res.status(404).json({ success: false, message: "Employee not found" });
    return res.status(200).json({ success: true, data: forViewer(user, req.user) });
  } catch (error) {
    console.error("Could not record the decision about a removed employee:", error.message);
    return res.status(500).json({ success: false, message: "Could not save. Please try again." });
  }
};

export const getProfilePhoto = async (req, res) => {
  try {
    const photo = await userService.getProfilePhotoService(req.params.id);
    return res.status(200).json({ success: true, data: photo });
  } catch (error) {
    return photoError(res, error, "Could not load the profile photo.");
  }
};

// Photos for a list of employees in one request: { employeeId: { mime, data } }.
export const getProfilePhotos = async (req, res) => {
  try {
    const ids = [...new Set(String(req.query.ids || "").split(",").filter(Boolean))];
    if (ids.length > MAX_PHOTO_IDS || !ids.every(isEmployeeId)) {
      return res.status(400).json({ success: false, message: `Ask for up to ${MAX_PHOTO_IDS} employees at a time` });
    }
    const photos = await Promise.all(ids.map((id) => userService.getProfilePhotoService(id)));
    return res.status(200).json({ success: true, data: Object.fromEntries(ids.map((id, index) => [id, photos[index]]).filter(([, photo]) => photo)) });
  } catch (error) {
    return photoError(res, error, "Could not load profile photos.");
  }
};

// Stores (or replaces) one employee's photo. One document write: if it fails, the earlier
// photo is untouched.
const storePhoto = async (req, res, employeeId) => {
  try {
    const photo = validatePhoto(req.body);
    if (!(await userService.getUserByIdService(employeeId))) {
      return res.status(404).json({ success: false, message: "Employee not found" });
    }
    await userService.saveProfilePhotoService(employeeId, photo);
    await logAudit({ action: "PROFILE_PHOTO_UPDATED", employeeId, performedBy: performer(req.user) });
    return res.status(200).json({ success: true, data: photo });
  } catch (error) {
    return photoError(res, error, "Could not save the profile photo.");
  }
};
const deletePhoto = async (req, res, employeeId) => {
  try {
    await userService.removeProfilePhotoService(employeeId);
    await logAudit({ action: "PROFILE_PHOTO_REMOVED", employeeId, performedBy: performer(req.user) });
    return res.status(200).json({ success: true });
  } catch (error) {
    return photoError(res, error, "Could not remove the profile photo.");
  }
};

// The signed-in user's own photo.
export const saveProfilePhoto = (req, res) => storePhoto(req, res, req.user.id);
export const removeProfilePhoto = (req, res) => deletePhoto(req, res, req.user.id);
// Any employee's photo, from their record.
export const saveEmployeePhoto = (req, res) => storePhoto(req, res, req.params.id);
export const removeEmployeePhoto = (req, res) => deletePhoto(req, res, req.params.id);

// ==========================================
// Employee Personnel Documents Handlers
// ==========================================

export const listEmployeeDocuments = async (req, res) => {
  try {
    const { id } = req.params;
    const docs = await userService.listEmployeeDocumentsService(id);
    return res.status(200).json({ success: true, data: docs });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const uploadEmployeeDocument = async (req, res) => {
  try {
    const { id } = req.params;
    const { category, title, fileName, fileType, fileData, fileBase64, fileSize, notes } = req.body;
    if (!category || !title) {
      return res.status(400).json({ success: false, message: "Category and title are required" });
    }
    const doc = await userService.uploadEmployeeDocumentService({
      employeeId: id,
      category,
      title,
      fileName,
      fileType,
      // accept both old `fileData` key and new `fileBase64` key
      fileBase64: fileBase64 || fileData || null,
      fileSize,
      notes,
      uploadedBy: req.user.name || "HR Administrator",
    });
    return res.status(201).json({ success: true, data: doc });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const deleteEmployeeDocument = async (req, res) => {
  try {
    const { id, docId } = req.params;
    const deleted = await userService.deleteEmployeeDocumentService(docId, req.user.name || req.user.email, id);
    if (!deleted) return res.status(404).json({ success: false, message: "Document not found" });
    return res.status(200).json({ success: true, message: "Document deleted" });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const downloadEmployeeDocument = async (req, res) => {
  try {
    const { id, docId } = req.params;
    const doc = await userService.getEmployeeDocumentService(docId, id, req.user.name || req.user.email);
    if (!doc) {
      return res.status(404).json({ success: false, message: "Document not found" });
    }
    return res.status(200).json({ success: true, data: doc });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};
