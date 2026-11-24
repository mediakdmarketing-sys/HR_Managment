// Candidates page: one row per candidate with the jobs they applied for, latest application date
// and best AI score; plus search / status / job filters and sorting. Pure, unit-tested.
import { aiScoreFor } from "./applicationList.js";
import { NO_APPLICATION, statusOf } from "./applicationStatus.js";

export const CANDIDATE_SORTS = {
  newest: "Newest first",
  oldest: "Oldest first",
  name: "Name A–Z",
  score: "AI score (high to low)",
};

const candidateLabel = (candidate) => String(candidate.name || candidate.email || "").trim();

export const buildCandidateRows = ({ candidates = [], applications = [], jobs = [], aiResults = [] } = {}) => {
  const jobById = new Map(jobs.map((job) => [job.id, job]));
  const byCandidate = new Map();
  for (const application of applications) {
    if (!byCandidate.has(application.candidateId)) byCandidate.set(application.candidateId, []);
    byCandidate.get(application.candidateId).push(application);
  }
  return candidates.map((candidate) => {
    const own = byCandidate.get(candidate.id) || [];
    const positions = own.map((application) => ({
      applicationId: application.id,
      jobId: application.jobId || "",
      title: application.jobId ? jobById.get(application.jobId)?.title || "" : "",
      missing: Boolean(application.jobId) && !jobById.has(application.jobId),
      status: statusOf(application),
      application,
      appliedAt: application.appliedAt || application.createdAt || "",
    }));
    const scores = own
      .map((application) => aiScoreFor(aiResults, candidate.id, jobById.get(application.jobId)))
      .filter((score) => typeof score === "number");
    const appliedAt = positions.map((position) => position.appliedAt).filter(Boolean).sort().pop() || "";
    return {
      id: candidate.id,
      candidate,
      // A candidate's status is their applications' status; there is no second field.
      statuses: positions.length ? [...new Set(positions.map((position) => position.status))] : [NO_APPLICATION],
      positions,
      jobIds: positions.map((position) => position.jobId).filter(Boolean),
      appliedAt,
      // Newest of the application date and the date the candidate was added.
      addedAt: [appliedAt, candidate.createdAt].filter(Boolean).sort().pop() || "",
      aiScore: scores.length ? Math.max(...scores) : null,
    };
  });
};

export const filterCandidateRows = (rows, { query = "", status = "all", jobId = "all" } = {}) => {
  const needle = String(query).trim().toLowerCase();
  return rows.filter((row) => {
    // With a job chosen, the status is that job's application.
    const considered = jobId !== "all" && jobId !== "none" ? row.positions.filter((position) => position.jobId === jobId).map((position) => position.status) : row.statuses;
    if (status !== "all" && !considered.includes(status)) return false;
    if (jobId === "none" ? row.positions.length > 0 : jobId !== "all" && !row.jobIds.includes(jobId)) return false;
    if (!needle) return true;
    const { candidate } = row;
    return `${candidate.name || ""} ${candidate.email || ""} ${candidate.phone || ""} ${row.statuses.join(" ")} ${row.positions.map((p) => p.title).join(" ")}`
      .toLowerCase().includes(needle);
  });
};

export const sortCandidateRows = (rows, sort = "newest") => {
  const byDate = (a, b) => String(b.addedAt).localeCompare(String(a.addedAt));
  const compare = {
    newest: byDate,
    oldest: (a, b) => -byDate(a, b),
    name: (a, b) => candidateLabel(a.candidate).toLowerCase().localeCompare(candidateLabel(b.candidate).toLowerCase()) || byDate(a, b),
    // Candidates without an AI score go last; they are not treated as a score of 0.
    score: (a, b) => (a.aiScore === null) - (b.aiScore === null) || (b.aiScore ?? 0) - (a.aiScore ?? 0) || byDate(a, b),
  }[sort] || byDate;
  return [...rows].sort(compare);
};

export const candidateStatusCounts = (rows) => {
  const counts = { all: rows.length };
  // Candidates with at least one application in the status.
  for (const row of rows) for (const status of row.statuses) counts[status] = (counts[status] || 0) + 1;
  return counts;
};
