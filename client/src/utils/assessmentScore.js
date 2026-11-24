// What one application's assessment amounts to, from the saved record only (the server's hrView).
// A score is given only for a submitted attempt whose marks are all in; nothing is estimated.
export const percentOf = (score, max) => (max > 0 && Number.isFinite(score) ? Math.round((score / max) * 1000) / 10 : null);

export const ASSESSMENT_STATES = {
  none: { label: "Not assigned", tone: "slate" },
  pending: { label: "Pending: not started", tone: "amber" },
  incomplete: { label: "Incomplete: not submitted", tone: "red" },
  marking: { label: "Completed: awaiting marking", tone: "teal" },
  completed: { label: "Completed", tone: "green" },
  cancelled: { label: "Cancelled", tone: "slate" },
};

export const assessmentOutcome = (assessment) => {
  const nothing = { score: null, max: null, percent: null, completedAt: null, unanswered: 0 };
  if (!assessment) return { ...nothing, state: "none" };
  const attempt = [...(assessment.attempts || [])].reverse().find((item) => item.submittedAt) || null;
  if (!attempt) {
    if (assessment.status === "Cancelled") return { ...nothing, state: "cancelled" };
    // Started but never sent in, or the link ran out before it was.
    return { ...nothing, state: assessment.attempts?.length || assessment.linkState === "Expired" ? "incomplete" : "pending" };
  }
  const grade = assessment.grade || {};
  const scored = grade.max > 0 && !grade.writtenPending;
  return {
    state: grade.writtenPending ? "marking" : "completed",
    attempt,
    score: scored ? grade.total : null,
    max: grade.max > 0 ? grade.max : null,
    percent: scored ? percentOf(grade.total, grade.max) : null,
    completedAt: attempt.submittedAt,
    unanswered: attempt.unanswered?.length || 0,
  };
};
