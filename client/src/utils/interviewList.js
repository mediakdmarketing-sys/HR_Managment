// All Interviews list: filters, invitation state and which actions are valid. Pure, tested.
export const ACTIVE_STATUSES = ["Scheduled", "Rescheduled"];
export const INTERVIEW_STATUSES = ["Scheduled", "Rescheduled", "Completed", "No-show", "Cancelled"];

export const INTERVIEW_FILTERS = [
  { id: "all", label: "All interviews" },
  { id: "upcoming", label: "Upcoming" },
  { id: "scheduled", label: "Scheduled" },
  { id: "completed", label: "Completed" },
  { id: "cancelled", label: "Cancelled" },
  { id: "no-show", label: "No-show" },
  { id: "needs-outcome", label: "Needs an outcome" },
  { id: "invitation-failed", label: "Invitation failed or not sent" },
  { id: "invitation-outdated", label: "Outdated invitation" },
];

export const interviewStatus = (interview) => interview?.status || "Scheduled";
export const isActive = (interview) => ACTIVE_STATUSES.includes(interviewStatus(interview));
const startOf = (interview) => Date.parse(interview?.scheduledAt || interview?.interview_date || "");

// An interview that is still Scheduled or Rescheduled long after it should have ended needs an outcome:
// Completed, No-show or Cancelled (QA B-11). The grace covers the interview itself and a late finish.
export const OUTCOME_GRACE_HOURS = 3;
export const needsOutcome = (interview, now = Date.now()) => isActive(interview) &&
  Number.isFinite(startOf(interview)) && now - startOf(interview) > OUTCOME_GRACE_HOURS * 3600000;

// The sent invitation no longer matches the interview (rescheduled after it was sent).
export const invitationOutdated = (interview) => Boolean(interview?.invitation?.outdated) ||
  Boolean(interview?.invitation?.scheduledAtSent && interview.invitation.scheduledAtSent !== interview.scheduledAt);
export const invitationProblem = (interview) => ["Failed", "Not sent"].includes(interview?.invitation?.status);

export const matchesFilter = (interview, filter, now = Date.now()) => {
  const status = interviewStatus(interview);
  switch (filter) {
    case "upcoming": return isActive(interview) && startOf(interview) >= now;
    case "scheduled": return isActive(interview);
    case "completed": return status === "Completed";
    case "cancelled": return status === "Cancelled";
    case "no-show": return status === "No-show";
    case "needs-outcome": return needsOutcome(interview, now);
    case "invitation-failed": return isActive(interview) && invitationProblem(interview);
    case "invitation-outdated": return isActive(interview) && invitationOutdated(interview);
    default: return true;
  }
};

export const INTERVIEW_SORTS = { upcoming: "Upcoming first", newest: "Date: newest first", oldest: "Date: oldest first" };

// Upcoming first (soonest first), then past interviews (most recent first).
export const sortInterviews = (interviews, now = Date.now(), order = "upcoming") => [...interviews].sort((a, b) => {
  const ta = startOf(a) || 0;
  const tb = startOf(b) || 0;
  if (order === "newest") return tb - ta;
  if (order === "oldest") return ta - tb;
  const futureA = ta >= now;
  const futureB = tb >= now;
  if (futureA !== futureB) return futureA ? -1 : 1;
  return futureA ? ta - tb : tb - ta;
});

/**
 * Actions that make sense for this interview right now. Ended interviews (Completed,
 * No-show, Cancelled) can only be viewed or have their status corrected.
 */
export const allowedActions = (interview, now = Date.now()) => {
  const active = isActive(interview);
  const started = startOf(interview) <= now;
  return {
    edit: active,
    reschedule: active,
    cancel: active,
    complete: active,
    noShow: active,
    beforeStart: active && !started,
    invite: active && Boolean(interview?.candidateId),
  };
};
