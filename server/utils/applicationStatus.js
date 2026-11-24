// The one HR decision on a candidate's job application: recruitmentApplications.status. Both the
// Applications table and every candidate view read this field, and only HR changes it.
export const APPLICATION_STATUSES = ["Pending", "Shortlisted", "Rejected", "Interview"];
export const DEFAULT_APPLICATION_STATUS = "Pending";

// Older records that mean "HR has not decided yet". They are shown as Pending, never rewritten.
const PENDING_ALIASES = new Set(["", "pending", "new", "to be reviewed"]);

/** The status to show for a stored value. Unknown older values (for example "Hired") are kept. */
export const displayStatus = (value) => {
  const text = String(value || "").trim();
  if (PENDING_ALIASES.has(text.toLowerCase())) return DEFAULT_APPLICATION_STATUS;
  return APPLICATION_STATUSES.find((status) => status.toLowerCase() === text.toLowerCase()) || text;
};

export const statusOf = (application) => displayStatus(application?.status);

// Applications that are finished: left out of invitations and "active candidate" groups.
const CLOSED = new Set(["rejected", "hired", "withdrawn"]);
export const isClosedStatus = (value) => CLOSED.has(String(value || "").trim().toLowerCase());

/**
 * Whether a candidate still takes part in recruitment: at least one open application, or, with no
 * application at all, not rejected on the candidate record.
 */
export const isActiveCandidate = (candidate, applications) => (applications.length
  ? applications.some((application) => !isClosedStatus(application.status))
  : !isClosedStatus(candidate?.status));

const sameTitle = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

/**
 * Whether an AI analysis is about this application: made for the application or its job, or its
 * job matches include the job. An analysis made only for another job does not count.
 */
export const analysisCovers = (analysis, application, jobTitle) => {
  if (!analysis || !application || analysis.candidateId !== application.candidateId) return false;
  if (analysis.applicationId && analysis.applicationId === application.id) return true;
  if (analysis.jobId && analysis.jobId === application.jobId) return true;
  return Boolean(jobTitle) && (analysis.result?.jobMatches || []).some((match) => sameTitle(match.jobTitle, jobTitle));
};

/**
 * Whether an interview belongs to this application. An old interview linked to neither an
 * application nor a job belongs to the candidate's only application; with several applications it
 * counts only while it is still open, because nobody can tell which job it was for.
 */
export const interviewBelongsTo = (interview, application, ownApplications, { open }) => {
  if (interview.candidateId !== application.candidateId) return false;
  if (interview.applicationId) return interview.applicationId === application.id;
  if (interview.jobId) return interview.jobId === application.jobId;
  return ownApplications.length <= 1 || open;
};
