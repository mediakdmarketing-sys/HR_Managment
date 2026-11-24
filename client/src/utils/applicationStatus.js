// The one HR decision on a job application: its status. Every screen reads it through here, so an
// application and its candidate always show the same thing. Same rules as the server.
export const APPLICATION_STATUSES = ["Pending", "Shortlisted", "Rejected", "Interview"];
export const NO_APPLICATION = "No application";

// Older records that mean "HR has not decided yet": shown as Pending.
const PENDING_ALIASES = new Set(["", "pending", "new", "to be reviewed"]);

export const displayStatus = (value) => {
  const text = String(value || "").trim();
  if (PENDING_ALIASES.has(text.toLowerCase())) return "Pending";
  return APPLICATION_STATUSES.find((status) => status.toLowerCase() === text.toLowerCase()) || text;
};

export const statusOf = (application) => displayStatus(application?.status);

/** The four choices, plus an older stored value ("Hired") so it is never shown as another one. */
export const statusOptions = (current) =>
  current && !APPLICATION_STATUSES.includes(current) ? [...APPLICATION_STATUSES, current] : APPLICATION_STATUSES;

/** The four statuses, followed by older values that records still carry. */
export const statusFilters = (counts = {}) => [
  ...APPLICATION_STATUSES,
  ...Object.keys(counts).filter((key) => key !== "all" && key !== NO_APPLICATION && !APPLICATION_STATUSES.includes(key) && counts[key] > 0),
];

/** What choosing a status leads to, in plain words. */
export const statusConsequence = (status) => ({
  Shortlisted: "It can then be booked for an interview automatically, once its AI review is complete. If the shortlist email is switched on, the candidate is emailed.",
  Rejected: "It will not be booked for an interview. If the rejection email is switched on, the candidate is emailed.",
  Interview: "It will not be booked automatically. No email is sent by this change.",
  Pending: "It will not be booked for an interview. No email is sent by this change.",
}[status] || "");
