import { UPLOAD_RULES, validateUpload } from "../utils/fileValidation.js";
import * as templateService from "../services/templateService.js";

const allowedImageTypes = ["image/png", "image/jpeg"];

export const getSettings = async (req, res) => {
  try {
    const data = await templateService.getLetterSettings();
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Logo and company details only (no signature), for documents any role can print, like payslips.
export const getLetterhead = async (req, res) => {
  try {
    const { logo, company, appearance } = await templateService.getLetterSettings();
    return res.json({ success: true, data: { logo, company, appearance } });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// An uploaded picture, checked by its content.
const readImage = ({ fileName, mime, data } = {}) => {
  const refuse = (message) => Object.assign(new Error(message), { statusCode: 400 });
  if (!fileName || !data || !allowedImageTypes.includes(mime)) throw refuse("Only PNG and JPEG images are allowed");
  // Stored inline in a Firestore document, which is capped at 1 MiB.
  if (data.length > 700_000) throw refuse("Image must be 500 KB or smaller");
  let verified;
  try {
    verified = validateUpload({ fileName, contentType: mime, base64: data }, UPLOAD_RULES.letterImage);
  } catch (invalidFile) {
    throw refuse(invalidFile.message);
  }
  return { fileName, mime: verified.contentType, data: verified.bytes.toString("base64") };
};

// The library: a refusal carries its own words; anything else gets a plain message.
const reply = (work, fallback) => async (req, res) => {
  try {
    return res.json({ success: true, data: await work(req) });
  } catch (error) {
    if (!error.statusCode) console.error(fallback, error);
    return res.status(error.statusCode || 500).json({ success: false, message: error.statusCode ? error.message : fallback });
  }
};
const { library } = templateService;
export const listAssets = reply(() => library.listAssets(), "Unable to load the images.");
export const addAsset = reply(async (req) => {
  await library.addAsset(req.body?.kind, { ...readImage(req.body), name: req.body?.name, owner: req.body?.owner }, req.user);
  return library.listAssets();
}, "Unable to save the image.");
export const setDefaultAsset = reply(async (req) => { await library.setDefault(req.params.id, req.user); return library.listAssets(); }, "Unable to change the default.");
export const archiveAsset = reply(async (req) => { await library.archive(req.params.id, req.user); return library.listAssets(); }, "Unable to archive the image.");
export const listImages = reply((req) => library.imagesByIds(String(req.query.ids || "").split(",")), "Unable to load the images.");
export const listTemplates = reply(() => library.listTemplates(), "Unable to load the saved templates.");
export const saveTemplate = reply(async (req) => { await library.saveTemplate(req.body, req.user); return library.listTemplates(); }, "Unable to save the template.");
export const issueLetter = reply((req) => library.issue(req.body, req.user), "Unable to record the letter.");
export const listIssued = reply((req) => library.listIssued(req.query.employeeId), "Unable to load the issued letters.");

// The letterhead logo and the authorised signature image.
export const saveImage = (kind) => async (req, res) => {
  try {
    const image = await templateService.saveImage(kind, readImage(req.body), req.user);
    return res.json({ success: true, data: image });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const removeImage = (kind) => async (req, res) => {
  try {
    await templateService.removeImage(kind, req.user);
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const saveCompany = async (req, res) => {
  try {
    if (!req.body?.name?.trim()) {
      return res.status(400).json({ success: false, message: "Company name is required" });
    }
    const company = await templateService.saveCompany(req.body, req.user);
    return res.json({ success: true, data: company });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const listDutyTemplates = async (req, res) => {
  try {
    return res.json({ success: true, data: await templateService.listDutyTemplates() });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Unable to load the saved duties." });
  }
};

export const saveDutyTemplate = async (req, res) => {
  try {
    return res.json({ success: true, data: await templateService.saveDutyTemplate(req.body, req.user) });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.statusCode ? error.message : "Unable to save the duties." });
  }
};

export const saveAppearance = async (req, res) => {
  try {
    const appearance = await templateService.saveAppearance(req.body || {}, req.user);
    return res.json({ success: true, data: appearance });
  } catch (error) {
    const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    return res.status(statusCode).json({
      success: false,
      message: statusCode === 500 ? "Unable to save document appearance." : error.message,
    });
  }
};
