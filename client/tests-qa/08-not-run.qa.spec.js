// Cases that belong in the plan but were NOT executed in this audit. They are listed so the gap is visible;
// each says why. They are never counted as passed.
import { tc } from "./support.js";

const blank = { pre: "-", steps: "-", data: "-" };
const NR = (id, module, feature, role, severity, scenario, expected, reason, kind = "notrun") =>
  tc.skip(id, { module, feature, role, severity, scenario, expected, ...blank }, reason, kind);

NR("NR-001", "Employee Management", "Profile photo upload", "HR", "Low", "Upload a profile photo for an employee and see it in the list", "Photo saved and shown", "Needs a real image file picker; not scripted in this audit. The photo API was not exercised.");
NR("NR-002", "Security & Permissions", "Identity document OCR", "HR", "Medium", "Upload an identity document and read the extracted details", "Details extracted for HR to confirm", "Hosted OCR is not part of the emulator sandbox and no fictional identity image was prepared.", "blocked");
NR("NR-003", "Questionnaires & Assessments", "Voice-note answers", "Candidate", "Medium", "Record a voice note as the answer to a voice-note question", "Audio saved; HR can play it", "Needs a microphone; the headless browser has none. Written answers to the same questions were tested (QJOB cases).", "blocked");
NR("NR-004", "Leave Management", "Leave attachment", "HR", "Low", "Attach a medical certificate to a leave request and download it", "File stored and downloadable", "File upload was not scripted in this audit.");
NR("NR-005", "Payroll & Salary", "Payslip PDF layout", "HR", "Medium", "Compare a generated payslip PDF with the approved layout", "Layout matches", "Needs a person to judge the layout; the calculations behind it were tested (PAY cases).");
NR("NR-006", "Payroll & Salary", "Real payroll run", "HR", "Critical", "Run payroll for a real month and pay staff", "Paid with reference", "Forbidden in this audit: no real payroll, no real payments.");
NR("NR-007", "Recruitment & Jobs", "Real email and WhatsApp to candidates", "HR", "Critical", "Send an interview invitation by email and WhatsApp", "Delivered once, recorded in send history", "Forbidden in this audit: no real messages may be sent. Sending was never switched on in the sandbox.");
NR("NR-008", "Recruitment & Jobs", "CV AI review", "HR", "Medium", "Upload a CV and read the AI summary", "Summary shown for HR to confirm", "Needs an AI service key; none is configured in the sandbox (the assistant correctly answers not set up: SET-014).", "blocked", "blocked");
NR("NR-009", "Recruitment & Jobs", "WhatsApp inbound webhook", "System", "Medium", "Receive a candidate's WhatsApp reply", "Reply stored in the chat", "Needs the real WhatsApp provider to call the webhook.", "blocked");
NR("NR-010", "Reports & Analytics", "Work report file upload", "Employee (link)", "Medium", "Upload a monthly report file through an employee's private link", "File stored; report waits for review", "File upload was not scripted; link creation and bad-token refusal were tested (WR-004).");
NR("NR-011", "UI & Responsive", "Other browsers", "HR", "Medium", "Repeat the responsive walk in Firefox, Safari and Edge", "Same results", "Only Chromium is installed for the test runner.");
NR("NR-012", "UI & Responsive", "Screen-reader and contrast audit", "HR", "Medium", "Check screen-reader order, labels and colour contrast on key pages", "No blocking accessibility problems", "Needs a dedicated accessibility tool or a person with a screen reader. Keyboard-only sign-in was tested (RESP-T01).");
NR("NR-013", "Security & Permissions", "Load and speed", "HR", "Medium", "Open the employee list with thousands of employees and many concurrent users", "Fast and stable", "No load-testing tool or large dataset was prepared; the sandbox holds a few dozen records.");
NR("NR-014", "Security & Permissions", "Live-site checks", "HR", "High", "Repeat key checks on the deployed website", "Same as local", "Forbidden in this audit: only the Firebase Emulator and fictional data were used.", "blocked");
