/**
 * Identity Documents Service
 * Handles Aadhaar (IN), NIC (LK), Passport identity docs with masking.
 * Files stored in Cloud Storage; metadata + masked number in Firestore `employeeIdentityDocs`.
 * Full numbers are stored encrypted (utils/identityCrypto.js); lists show only the last 4.
 */
import { firestore } from "../config/firebase.js";
import {
  uploadToStorage,
  generateSignedUrl,
  deleteFromStorage,
  buildIdentityDocPath,
} from "../utils/storageUtils.js";
import { logAudit } from "./auditService.js";
import { UPLOAD_RULES, validateUpload } from "../utils/fileValidation.js";
import { decryptIdentityNumber, encryptIdentityNumber } from "../utils/identityCrypto.js";

const identityCollection = firestore.collection("employeeIdentityDocs");

export const IDENTITY_DOC_TYPES = {
  IN: { label: "Aadhaar Card", code: "AADHAAR", digits: 12, pattern: /^\d{12}$/ },
  LK: { label: "National Identity Card (NIC)", code: "NIC", pattern: /^\d{9}[VX]$|^\d{12}$/i },
  OTHER: { label: "Passport / ID", code: "PASSPORT", pattern: /^.{4,20}$/ },
};

export const maskIdentityNumber = (number, type) => {
  const s = String(number || "").trim();
  if (!s) return "";
  // Show the last 4 characters of a longer number; a short one is hidden completely.
  if (s.length <= 4) return "*".repeat(s.length);
  return "*".repeat(s.length - 4) + s.slice(-4);
};

const notFound = () => Object.assign(new Error("Identity document not found."), { statusCode: 404 });

// A document id is only accepted together with the employee it belongs to.
const findOwned = async (docId, employeeId) => {
  const ref = identityCollection.doc(docId);
  const snap = await ref.get();
  if (!snap.exists || snap.data().employeeId !== employeeId) throw notFound();
  return { ref, data: snap.data() };
};

export const listIdentityDocsService = async (employeeId) => {
  const snap = await identityCollection.where("employeeId", "==", employeeId).get();
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      employeeId: data.employeeId,
      type: data.type,
      typeLabel: data.typeLabel,
      maskedNumber: data.maskedNumber,
      verificationStatus: data.verificationStatus,
      uploadedAt: data.uploadedAt,
      uploadedBy: data.uploadedBy,
      hasDocument: !!data.storagePath,
      // fullNumber is NEVER returned from list; use getFullIdentityNumber for HR reveal
    };
  });
};

export const addIdentityDocService = async ({
  employeeId,
  type,
  fullNumber,
  fileBuffer,
  fileName,
  fileContentType,
  uploadedBy,
}) => {
  if (!employeeId || !type || !fullNumber) {
    const err = new Error("employeeId, type, and fullNumber are required.");
    err.statusCode = 400;
    throw err;
  }

  // The attached scan, when there is one, is checked before anything is stored.
  const scan = fileBuffer
    ? validateUpload({ fileName, contentType: fileContentType, base64: fileBuffer.toString("base64") }, UPLOAD_RULES.identityDocument)
    : null;

  const docType = IDENTITY_DOC_TYPES[type] || IDENTITY_DOC_TYPES.OTHER;
  const masked = maskIdentityNumber(fullNumber, type);
  // Encrypted before anything is stored, so a missing key saves nothing at all.
  const protectedNumber = encryptIdentityNumber(fullNumber, employeeId);

  // Upload image to Cloud Storage if provided
  let storagePath = null;
  let fileDataFallback = null;
  if (scan) {
    const candidatePath = buildIdentityDocPath(employeeId, fileName);
    try {
      await uploadToStorage(scan.bytes, candidatePath, scan.contentType);
      storagePath = candidatePath;
    } catch (storageErr) {
      console.warn("Storage upload failed for identity doc, saving fallback:", storageErr.message);
      storagePath = null;
      fileDataFallback = `data:${scan.contentType};base64,${scan.bytes.toString("base64")}`;
    }
  }

  const data = {
    employeeId,
    type: docType.code,
    typeLabel: docType.label,
    maskedNumber: masked,
    // Last 4 for identity confirmation without a full reveal
    last4: String(fullNumber).length > 4 ? String(fullNumber).slice(-4) : "",
    _fullNumber: protectedNumber, // encrypted; server-only, never sent in lists
    verificationStatus: "Pending",
    storagePath,
    fileData: fileDataFallback,
    uploadedBy: uploadedBy || "HR Administrator",
    uploadedAt: new Date().toISOString(),
  };

  const ref = await identityCollection.add(data);
  await logAudit({ action: "IDENTITY_DOC_ADDED", employeeId, performedBy: uploadedBy || "HR", details: { type: docType.code, docId: ref.id } });
  return { id: ref.id, ...data, _fullNumber: undefined };
};

export const getFullIdentityNumberService = async (docId, requestedBy, employeeId) => {
  const { data } = await findOwned(docId, employeeId);
  const fullNumber = decryptIdentityNumber(data._fullNumber, data.employeeId);
  await logAudit({
    action: "IDENTITY_NUMBER_REVEALED",
    employeeId: data.employeeId,
    performedBy: requestedBy,
    details: { docId, type: data.type },
  });
  return { fullNumber, type: data.type };
};

export const getIdentityDocDownloadUrlService = async (docId, requestedBy, employeeId) => {
  const { data } = await findOwned(docId, employeeId);
  const { storagePath, fileData } = data;
  if (!storagePath && !fileData) {
    const err = new Error("No document file attached.");
    err.statusCode = 404;
    throw err;
  }
  await logAudit({ action: "IDENTITY_DOC_DOWNLOADED", employeeId: data.employeeId, performedBy: requestedBy, details: { docId, type: data.type } });
  if (storagePath) {
    try {
      const url = await generateSignedUrl(storagePath, 15);
      return url;
    } catch (_) {
      if (fileData) return fileData;
    }
  }
  return fileData;
};

export const updateIdentityVerificationService = async (docId, verificationStatus, reviewedBy, employeeId) => {
  const allowed = ["Pending", "Verified", "Rejected"];
  if (!allowed.includes(verificationStatus)) {
    const err = new Error("Invalid verification status.");
    err.statusCode = 400;
    throw err;
  }
  const { ref, data } = await findOwned(docId, employeeId);
  await ref.update({ verificationStatus, reviewedBy, reviewedAt: new Date().toISOString() });
  await logAudit({ action: "IDENTITY_DOC_VERIFIED", employeeId: data.employeeId, performedBy: reviewedBy, details: { docId, verificationStatus } });
  return { id: docId, verificationStatus };
};

export const deleteIdentityDocService = async (docId, performedBy, employeeId) => {
  const { ref, data } = await findOwned(docId, employeeId);
  if (data.storagePath) await deleteFromStorage(data.storagePath);
  await ref.delete();
  await logAudit({ action: "IDENTITY_DOC_DELETED", employeeId: data.employeeId, performedBy, details: { docId } });
  return true;
};
