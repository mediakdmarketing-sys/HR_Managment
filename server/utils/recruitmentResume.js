import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import mammoth from "mammoth";
import { contentMatches } from "./fileValidation.js";
import { screenPdfUpload } from "./uploadScreening.js";

export const MAX_RESUME_BYTES = 5 * 1024 * 1024;
export const RESUME_FILE_EXTENSIONS = [".pdf", ".doc", ".docx", ".txt"];
const EXTENSIONS = new Set(RESUME_FILE_EXTENSIONS);

export const validateResumeUpload = ({ fileName, base64, contentType }) => {
  if (!fileName || typeof fileName !== "string" || !base64 || typeof base64 !== "string") {
    throw Object.assign(new Error("Resume file name and content are required"), { code: "INVALID_FILE" });
  }
  const extension = fileName.slice(fileName.lastIndexOf(".")).toLowerCase();
  if (!EXTENSIONS.has(extension)) {
    throw Object.assign(new Error("Only PDF, DOC, DOCX and TXT CVs are supported"), { code: "INVALID_FILE_TYPE" });
  }
  // Linear check (the earlier grouped pattern overflowed the stack on multi-megabyte CVs).
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
    throw Object.assign(new Error("Resume content must be valid base64"), { code: "INVALID_FILE" });
  }
  const bytes = Buffer.from(base64, "base64");
  if (!bytes.length || bytes.length > MAX_RESUME_BYTES) {
    throw Object.assign(new Error("CV files must be between 1 byte and 5 MB"), { code: "INVALID_FILE_SIZE" });
  }
  // Real structure, not just the name: no archives or installers dressed as Word, no web pages
  // dressed as text.
  if (!contentMatches(bytes, extension)) {
    throw Object.assign(new Error("Resume content does not match its file type"), { code: "INVALID_FILE_TYPE" });
  }
  const allowedTypes = {
    ".pdf": ["application/pdf", "application/octet-stream"],
    ".doc": ["application/msword", "application/octet-stream"],
    ".docx": ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/octet-stream"],
    ".txt": ["text/plain", "application/octet-stream"],
  };
  if (contentType && !allowedTypes[extension].includes(contentType)) {
    throw Object.assign(new Error("Resume content type does not match its file type"), { code: "INVALID_FILE_TYPE" });
  }
  return {
    bytes,
    extension,
    safeName: fileName.split(/[\\/]/).pop().replace(/[^a-zA-Z0-9._-]/g, "_"),
  };
};

/**
 * Full check of a CV before it is stored: type, size and signature (validateResumeUpload) and, for a
 * PDF, the same active-content screening that monthly work reports get (scripts, launch actions,
 * attached files; plus the optional ClamAV scan). CVs come from anonymous senders and HR opens
 * them, so every path that stores a CV (manual upload and e-mail intake) must use this one.
 * Defect B-15 / TC-CAND-009.
 */
export const screenResumeUpload = async (input, options) => {
  const checked = validateResumeUpload(input);
  if (checked.extension === ".pdf") await screenPdfUpload(checked.bytes, { ...options, allowUnreadable: true });
  return checked;
};

export const extractResumeText = async (bytes, extension) => {
  if (extension === ".txt") return bytes.toString("utf8").slice(0, 200_000);
  if (extension === ".docx") {
    const result = await mammoth.extractRawText({ buffer: bytes });
    return result.value.slice(0, 200_000);
  }

  const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  const pages = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    // Line ends are kept: names and section headings are found line by line.
    pages.push(content.items.map((item) => `${item.str || ""}${item.hasEOL ? "\n" : " "}`).join(""));
  }
  return pages.join("\n").slice(0, 200_000);
};

/**
 * Text of a CV with how it went: "completed", "no_text" (e.g. a scanned PDF), "unsupported"
 * (Word 97-2003 .doc: stored, but its text cannot be read here) or "failed" (unreadable file).
 * Never throws, so the original CV is always kept and HR can enter the details by hand.
 */
export const extractResumeTextSafely = async (bytes, extension) => {
  if (extension === ".doc") return { text: "", status: "unsupported" };
  try {
    const text = await extractResumeText(bytes, extension);
    return text.trim() ? { text, status: "completed" } : { text: "", status: "no_text" };
  } catch {
    return { text: "", status: "failed" };
  }
};

export const EXTRACTION_MESSAGES = {
  completed: null,
  no_text: "No text could be read from this CV (it may be a scanned image). The CV is saved; enter the candidate's details by hand.",
  unsupported: "Text cannot be read from Word 97-2003 (.doc) files. The CV is saved; enter the details by hand or upload a PDF or DOCX copy.",
  failed: "The CV file could not be read. It is saved; enter the details by hand or upload another copy.",
};
