// Checks for uploaded files. Nothing the browser (or an email) says about a file is trusted on
// its own: the extension, the declared type and the first bytes / inner structure must agree.

const MB = 1024 * 1024;
const PDF = "application/pdf";
const DOC = "application/msword";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const TYPES = {
  ".pdf": { type: PDF, accepts: [PDF] },
  ".png": { type: "image/png", accepts: ["image/png"] },
  ".jpg": { type: "image/jpeg", accepts: ["image/jpeg", "image/pjpeg"] },
  ".jpeg": { type: "image/jpeg", accepts: ["image/jpeg", "image/pjpeg"] },
  ".doc": { type: DOC, accepts: [DOC] },
  ".docx": { type: DOCX, accepts: [DOCX] },
  ".txt": { type: "text/plain", accepts: ["text/plain"] },
};

/** What each upload accepts. These match the file pickers in the app. */
export const UPLOAD_RULES = {
  personnelDocument: { extensions: [".pdf", ".doc", ".docx", ".png", ".jpg", ".jpeg", ".txt"], maxBytes: 5 * MB, label: "documents" },
  identityDocument: { extensions: [".pdf", ".png", ".jpg", ".jpeg"], maxBytes: 5 * MB, label: "identity documents" },
  workReport: { extensions: [".pdf"], maxBytes: 5 * MB, label: "work reports" },
  leaveAttachment: { extensions: [".pdf", ".png", ".jpg", ".jpeg"], maxBytes: 5 * MB, label: "leave attachments" },
  letterImage: { extensions: [".png", ".jpg", ".jpeg"], maxBytes: 525_000, label: "logo and signature images" },
};

export const extensionOfFile = (fileName) => {
  const name = String(fileName || "");
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot).toLowerCase();
};

const startsWith = (bytes, signature) => bytes.length >= signature.length && signature.every((byte, index) => bytes[index] === byte);

// Plain text only: no binary data, and not a web page, script or SVG carrying a .txt name.
const isPlainText = (bytes) => {
  let text;
  if (startsWith(bytes, [0xff, 0xfe])) text = bytes.subarray(2).toString("utf16le");
  else text = bytes.toString("utf8");
  // Text files hold no control characters; ZIP, program and Office headers do.
  if (/[\u0000-\u0008\u000B\u000E-\u001A\u001C-\u001F]/.test(text)) return false;
  const head = text.slice(0, 4096).replace(/^﻿/, "").trimStart();
  return !/^(<(!doctype|!--|html|head|body|svg|\?xml)|#!)/i.test(head) && !/<(script|html|iframe)[\s/>]/i.test(head);
};

/** Whether the bytes really are what the extension says. */
export const contentMatches = (bytes, extension) => {
  switch (extension) {
    case ".pdf": return bytes.subarray(0, 5).toString("latin1") === "%PDF-";
    case ".png": return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case ".jpg":
    case ".jpeg": return startsWith(bytes, [0xff, 0xd8, 0xff]);
    // Word 97-2003: an OLE file (so are .msi and .xls) that holds a Word stream and no macros.
    case ".doc": return startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
      && bytes.includes(Buffer.from("WordDocument", "utf16le"))
      && !bytes.includes(Buffer.from("_VBA_PROJECT", "utf16le"));
    // A .docx is a ZIP (so are .jar, .apk and plain archives) with Word's parts and no macros.
    case ".docx": return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])
      && bytes.includes("[Content_Types].xml")
      && bytes.includes("word/")
      && !bytes.includes("vbaProject.bin");
    case ".txt": return isPlainText(bytes);
    default: return false;
  }
};

const invalid = (code, message) => Object.assign(new Error(message), { code, statusCode: 400 });

/**
 * Checks one file against a rule from UPLOAD_RULES. `base64` may be a data: URL.
 * Returns { bytes, extension, contentType, safeName }; contentType comes from the verified
 * extension, never from the sender. Throws a 400 with a message for HR.
 */
export const validateUpload = ({ fileName, contentType, base64 }, rule) => {
  const names = rule.extensions.map((extension) => extension.slice(1).toUpperCase()).join(", ");
  if (!fileName || typeof fileName !== "string" || typeof base64 !== "string" || !base64) {
    throw invalid("INVALID_FILE", "A file name and the file content are required");
  }
  const extension = extensionOfFile(fileName);
  if (!rule.extensions.includes(extension)) {
    throw invalid("INVALID_FILE_TYPE", `Only ${names} files are accepted for ${rule.label}`);
  }
  const tooLarge = () => invalid("INVALID_FILE_SIZE", `The file is larger than ${Math.round((rule.maxBytes / MB) * 10) / 10} MB`);
  const data = base64.replace(/^data:[^;,]*(;[^;,]*)*;base64,/, "");
  if (data.length > Math.ceil(rule.maxBytes / 3) * 4) throw tooLarge();
  if (!data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
    throw invalid("INVALID_FILE", "The file content is not valid");
  }
  const bytes = Buffer.from(data, "base64");
  if (!bytes.length) throw invalid("INVALID_FILE_SIZE", "The file is empty");
  if (bytes.length > rule.maxBytes) throw tooLarge();
  // Browsers send an empty or generic type for formats they do not know; anything else must fit.
  const declared = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (declared && declared !== "application/octet-stream" && !TYPES[extension].accepts.includes(declared)) {
    throw invalid("INVALID_FILE_TYPE", "The file type does not match its name");
  }
  if (!contentMatches(bytes, extension)) {
    throw invalid("INVALID_FILE_TYPE", `The file content is not a valid ${extension.slice(1).toUpperCase()} file`);
  }
  return {
    bytes,
    extension,
    contentType: TYPES[extension].type,
    safeName: fileName.split(/[\\/]/).pop().replace(/[^a-zA-Z0-9._-]/g, "_"),
  };
};

/**
 * How a stored file is handed back. Only PDFs and images open in the browser; everything else,
 * including files stored before these checks existed, is downloaded.
 */
export const downloadHeadersFor = (storagePath) => {
  const extension = extensionOfFile(storagePath);
  const known = TYPES[extension];
  const preview = [".pdf", ".png", ".jpg", ".jpeg"].includes(extension);
  const name = String(storagePath).split("/").pop().replace(/[^a-zA-Z0-9._-]/g, "_");
  return {
    responseDisposition: `${preview ? "inline" : "attachment"}; filename="${name}"`,
    responseType: known && known.type !== "text/plain" ? known.type : "application/octet-stream",
  };
};
