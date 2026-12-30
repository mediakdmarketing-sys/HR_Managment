// Auto-fill from the Offer Letters and Employment Contracts already uploaded to an employee's file.
// It only READS: the stored file, the document's entry and the employee's name. Nothing it works out is saved
// or used by payroll; HR reviews the filled-in forms and saves them through the normal, validated routes.
import { extensionOfFile, UPLOAD_RULES } from "../utils/fileValidation.js";
import { readDocumentPages, MAX_PAGES, READABLE_EXTENSIONS } from "../utils/documentText.js";
import { compareNames, conflictsBetween, parseOfferLetter } from "../utils/offerLetterParser.js";
import { officialToday } from "../utils/officialTime.js";

export const SOURCE_CATEGORIES = ["Offer Letter", "Employment Contract"];
export const MAX_DOCUMENTS = 6;
// Below this OCR confidence a page is treated as unreadable rather than half-trusted.
export const MIN_OCR_CONFIDENCE = 60;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const failure = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const maxBytes = UPLOAD_RULES.personnelDocument.maxBytes;

export const createOfferLetterService = ({ database, download, audit = async () => {}, read = readDocumentPages, today = officialToday }) => {
  const collection = () => database.collection("personnelDocuments");

  const employeeOf = async (employeeId) => {
    const snapshot = ID.test(String(employeeId || "")) ? await database.collection("employees").doc(employeeId).get() : null;
    if (!snapshot?.exists) throw failure(404, "The employee was not found");
    return snapshot.data();
  };

  const documentOf = async (employeeId, documentId) => {
    const snapshot = ID.test(String(documentId || "")) ? await collection().doc(documentId).get() : null;
    const data = snapshot?.exists ? snapshot.data() : null;
    if (!data || data.employeeId !== employeeId || !SOURCE_CATEGORIES.includes(data.category)) throw failure(404, "The document was not found");
    return { id: documentId, ...data };
  };

  const summary = (document) => {
    const extension = extensionOfFile(document.fileName);
    const attached = Boolean(document.storagePath || document.fileData);
    return {
      documentId: document.id, title: document.title || "", fileName: document.fileName || "", category: document.category,
      version: document.version || 1, uploadedAt: document.uploadedAt || "",
      readable: attached && READABLE_EXTENSIONS.includes(extension),
      reason: !attached ? "No file is attached to this entry." : READABLE_EXTENSIONS.includes(extension) ? "" : "Old Word (.doc) and other file types cannot be read. Upload a PDF or .docx copy.",
    };
  };

  const list = async (employeeId) => {
    await employeeOf(employeeId);
    const snapshot = await collection().where("employeeId", "==", employeeId).get();
    const documents = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((document) => SOURCE_CATEGORIES.includes(document.category))
      .sort((a, b) => SOURCE_CATEGORIES.indexOf(a.category) - SOURCE_CATEGORIES.indexOf(b.category) || String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
    return { documents: documents.slice(0, MAX_DOCUMENTS).map(summary), more: Math.max(0, documents.length - MAX_DOCUMENTS) };
  };

  const bytesOf = async (document) => {
    if (document.storagePath) return download(document.storagePath);
    const data = String(document.fileData || "").split(";base64,")[1];
    if (!data) throw failure(422, "No file is attached to this entry.");
    return Buffer.from(data, "base64");
  };

  const readPages = async (employeeId, documentId, from, user) => {
    await employeeOf(employeeId);
    const document = await documentOf(employeeId, documentId);
    const bytes = await bytesOf(document);
    if (bytes.length > maxBytes) throw failure(422, "The file is larger than 5 MB, so it was not read.");
    const page = from === undefined ? 1 : Number(from);
    if (page === 1) await audit({ action: "PERSONNEL_DOC_READ", employeeId, performedBy: user?.name || user?.email || "HR", details: { docId: documentId, purpose: "salary terms auto-fill" } });
    return { documentId, ...(await read(bytes, extensionOfFile(document.fileName), { from: page })) };
  };

  // The pages are the ones readPages returned. HR could type anything into the forms anyway, so they are only
  // bounded here; every value is validated again when HR saves it.
  const parse = async (employeeId, body) => {
    const employee = await employeeOf(employeeId);
    const given = Array.isArray(body?.documents) ? body.documents : [];
    if (!given.length || given.length > MAX_DOCUMENTS) throw failure(400, "Nothing to read");
    const documents = [];
    for (const item of given) {
      const document = await documentOf(employeeId, item?.documentId);
      const pages = Array.isArray(item?.pages) ? item.pages.slice(0, MAX_PAGES) : [];
      const usable = [];
      const unreadablePages = [];
      let fromScan = false;
      for (const [index, page] of pages.entries()) {
        const text = String(page?.text ?? "").slice(0, 40_000);
        if (page?.source === "ocr") fromScan = true;
        if (!text.trim() || (page?.source === "ocr" && !(Number(page.confidence) >= MIN_OCR_CONFIDENCE))) unreadablePages.push(Number(page?.page) || index + 1);
        else usable.push(text);
      }
      const facts = usable.length ? parseOfferLetter(usable.join("\n"), { today: today() }) : null;
      documents.push({
        ...summary(document), fromScan, unreadablePages, truncated: item?.truncated === true,
        nameCheck: facts ? compareNames(facts.employeeName, employee.name) : "unknown", facts,
      });
    }
    // A letter addressed to somebody else is shown, but it is not compared as one of this employee's.
    return { documents, conflicts: conflictsBetween(documents.filter((document) => document.facts && document.nameCheck !== "differs")) };
  };

  return { list, readPages, parse };
};
