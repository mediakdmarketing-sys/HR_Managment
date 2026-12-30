// Applicants page: joins applications with their candidate, job and AI score, and the
// search / filter / sort rules the page uses. Pure functions (unit-tested).
import { statusOf } from "./applicationStatus.js";

export { statusOptions } from "./applicationStatus.js";

const sameTitle = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
const stamp = (row) => String(row?.analyzedAt || row?.updatedAt || row?.createdAt || "");

/**
 * The AI score for this candidate and job, by the same rule as the server's applicant ranking:
 * a completed analysis made for the job, otherwise the job's entry in the candidate's latest
 * completed analysis. Null when there is none: no score is ever estimated.
 */
export const aiScoreFor = (aiResults, candidateId, job) => {
  if (!candidateId || !job) return null;
  const completed = (aiResults || [])
    .filter((row) => row?.candidateId === candidateId && row.status === "Completed")
    .sort((a, b) => stamp(b).localeCompare(stamp(a)));
  const forJob = completed.find((row) => row.jobId === job.id && typeof row.score === "number");
  if (forJob) return forJob.score;
  for (const row of completed) {
    const match = (row.result?.jobMatches || []).find((entry) => sameTitle(entry.jobTitle, job.title) && typeof entry.matchScore === "number");
    if (match) return match.matchScore;
  }
  return null;
};

export const buildApplicationRows = ({ applications = [], candidates = [], jobs = [], aiResults = [] } = {}) => {
  const candidateById = new Map(candidates.map((row) => [row.id, row]));
  const jobById = new Map(jobs.map((row) => [row.id, row]));
  return applications.map((application) => {
    const candidate = candidateById.get(application.candidateId) || null;
    // An application with a jobId whose job no longer exists is not a "general application".
    const job = application.jobId ? jobById.get(application.jobId) || null : null;
    return {
      id: application.id,
      application,
      candidate,
      job,
      jobMissing: Boolean(application.jobId) && !job,
      name: String(candidate?.name || "").trim(),
      email: candidate?.email || "",
      phone: candidate?.phone || "",
      jobTitle: job?.title || "",
      status: statusOf(application),
      appliedAt: application.appliedAt || application.createdAt || null,
      source: application.source || "",
      cvAttachmentId: candidate?.resumeAttachmentId || null,
      aiScore: aiScoreFor(aiResults, application.candidateId, job),
    };
  });
};

export const filterApplicationRows = (rows, { query = "", status = "all", jobId = "all" } = {}) => {
  const needle = String(query).trim().toLowerCase();
  return rows.filter((row) => {
    if (status !== "all" && row.status !== status) return false;
    if (jobId === "none" ? Boolean(row.application.jobId) : jobId !== "all" && row.application.jobId !== jobId) return false;
    if (!needle) return true;
    return [row.name, row.email, row.phone, row.jobTitle].some((value) => String(value).toLowerCase().includes(needle));
  });
};

export const SORTS = {
  newest: "Newest first",
  oldest: "Oldest first",
  name: "Name A–Z",
  score: "AI score (high to low)",
};

export const sortApplicationRows = (rows, sort = "newest") => {
  const byDate = (a, b) => String(b.appliedAt || "").localeCompare(String(a.appliedAt || ""));
  const label = (row) => (row.name || row.email || "").toLowerCase();
  const compare = {
    newest: byDate,
    oldest: (a, b) => -byDate(a, b),
    name: (a, b) => label(a).localeCompare(label(b)) || byDate(a, b),
    // Unscored applicants go last; they are not treated as a score of 0.
    score: (a, b) => (a.aiScore === null) - (b.aiScore === null) || (b.aiScore ?? 0) - (a.aiScore ?? 0) || byDate(a, b),
  }[sort] || byDate;
  return [...rows].sort(compare);
};

export const statusCounts = (rows) => {
  const counts = { all: rows.length };
  for (const row of rows) counts[row.status] = (counts[row.status] || 0) + 1;
  return counts;
};
