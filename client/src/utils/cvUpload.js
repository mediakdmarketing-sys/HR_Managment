// CV file checks done in the browser before upload; the server checks again (type, content
// signature and size) and is the authority.
export const CV_EXTENSIONS = [".pdf", ".doc", ".docx"];
export const CV_ACCEPT = ".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const MAX_CV_BYTES = 5 * 1024 * 1024;

export const cvFileProblem = (file) => {
  if (!file) return "Choose a CV file.";
  const name = String(file.name || "");
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".")).toLowerCase() : "";
  if (!CV_EXTENSIONS.includes(extension)) return "Only PDF, DOC and DOCX CVs can be uploaded.";
  if (!file.size) return "This file is empty.";
  if (file.size > MAX_CV_BYTES) return `This file is ${(Math.ceil(file.size / 10485.76) / 100).toFixed(2)} MB, which is over the 5 MB limit for a CV. Choose a smaller file.`;
  return null;
};

// The file's content as base64 (without the data: prefix).
export const readFileAsBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
  reader.onerror = () => reject(new Error("The file could not be read."));
  reader.readAsDataURL(file);
});

export const EXTRACTION_LABELS = {
  completed: "Text extracted",
  no_text: "No text found (scanned?)",
  unsupported: "Text not readable (.doc)",
  failed: "File could not be read",
};
