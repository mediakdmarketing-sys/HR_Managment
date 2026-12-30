import { fromInputValue } from "./userTime.js";
// Selection helpers for the Applicant Ranking page (PDF §4–§6). Pure functions, unit-tested.

export const TOP_OPTIONS = [5, 10, 25, 50, 100];

// The first `count` ranked applicants. Unanalysed applicants have no rank and are never
// picked by a Top N selection.
export const topRankedIds = (applicants, count) =>
  (Array.isArray(applicants) ? applicants : [])
    .filter((row) => typeof row.rank === "number")
    .sort((a, b) => a.rank - b.rank)
    .slice(0, count)
    .map((row) => row.candidateId);

export const shortlistedIds = (applicants) =>
  (Array.isArray(applicants) ? applicants : [])
    .filter((row) => String(row.applicationStatus || "").toLowerCase() === "shortlisted")
    .map((row) => row.candidateId);

export const toggleId = (ids, id) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]);

// "Selected: 1 Candidate" / "Selected: 12 Candidates"
export const selectedLabel = (count) => `Selected: ${count} Candidate${count === 1 ? "" : "s"}`;

// The separate interview email status (the application status is never changed by it).
export const interviewEmailLabel = (interviewEmail) => {
  if (!interviewEmail?.status) return "Not sent";
  if (interviewEmail.respondedAt && ["Sent", "Delivered"].includes(interviewEmail.status)) return "Replied";
  return interviewEmail.status;
};

// The confirmation sentence the PDF specifies.
export const confirmationText = (count) =>
  `You are about to send an interview invitation to ${count} candidate${count === 1 ? "" : "s"}. Continue?`;

// A <input type="datetime-local"> value (the signed-in user's clock) as an ISO instant, or null.
export const localInputToIso = (value) => {
  return fromInputValue(value);
};
