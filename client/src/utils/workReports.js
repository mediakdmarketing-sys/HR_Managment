import { formatDate } from "./userTime.js";
// Shared by the upload link page and the HR section on an employee profile.
export const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
export const WORK_REPORT_MAX_BYTES = 5 * 1024 * 1024;
export const EDITABLE_STATUSES = ["Draft", "Needs Revision"];
// What a stored status is called on screen.
export const statusLabel = (status) => (status === "Needs Revision" ? "Correction Requested" : status);

export const periodLabel = (year, month) => `${MONTHS[Number(month) - 1] || ""} ${year}`.trim();

/** "" when the file can be uploaded, otherwise what to fix (the server checks the content too). */
export const reportFileProblem = (file) => {
  if (!file) return "Choose a PDF file.";
  if (!/\.pdf$/i.test(file.name || "")) return "Only PDF files are accepted.";
  if (file.size === 0) return "The file is empty.";
  if (file.size > WORK_REPORT_MAX_BYTES) return "The file is larger than 5 MB.";
  return "";
};

export const readFileAsDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

export const saveBlob = (blob, fileName) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName || "work-report.pdf";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const dateText = (value) => {
  const time = Date.parse(value || "");
  return Number.isFinite(time) ? formatDate(time) : "";
};
