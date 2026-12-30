// Where one application stands in the recruitment workflow, and when it got there. It is derived
// from the records that already exist (application, acknowledgement, assessment), so there is no
// second status to keep in step, and only HR's application status can shortlist or reject.
import { statusOf } from "./applicationStatus.js";
import { needsHrReading } from "./assessmentRules.js";

export const STAGES = [
  "CV Received", "To Be Reviewed", "Acknowledgement Sent", "Assessment Pending", "Assessment Submitted",
  "HR Review Pending", "Assessment Reviewed", "Shortlisted", "Interview", "Not Shortlisted",
];

const DECIDED = { Shortlisted: "Shortlisted", Interview: "Interview", Rejected: "Not Shortlisted" };
const live = (assessment) => (assessment && assessment.status !== "Cancelled" ? assessment : null);
const delivered = (notice) => ["Sent", "Simulated"].includes(notice?.status);
const written = (assessment) => assessment.writtenReview === "Pending";

export const stageOf = (application, assessment) => {
  const status = statusOf(application);
  if (DECIDED[status]) return DECIDED[status];
  const current = live(assessment);
  if (current?.submittedAt) {
    if (current.status === "Reviewed") return "Assessment Reviewed";
    if (current.status === "Submitted") return written(current) ? "HR Review Pending" : "Assessment Submitted";
  }
  if (current) return "Assessment Pending";
  return delivered(application.acknowledgement) ? "Acknowledgement Sent" : "To Be Reviewed";
};

/** Every step that has happened, oldest first. */
export const timelineOf = (application, assessment) => {
  const steps = [];
  const add = (stage, at, by = null, note = null) => { if (at) steps.push({ stage, at, by, note }); };
  const received = application.appliedAt || application.createdAt;
  add("CV Received", received, null, application.source || null);
  add("To Be Reviewed", application.createdAt || received);
  const ack = application.acknowledgement;
  if (delivered(ack)) add("Acknowledgement Sent", ack.at, ack.sentBy || null, ack.status === "Simulated" ? "Simulated, nothing was sent" : null);
  const current = live(assessment);
  if (current) {
    // The link that travelled in the acknowledgement is assigned a moment before the email leaves;
    // the two are one step for HR, so it is listed after the acknowledgement.
    const sentTogether = ack?.assessmentLink && delivered(ack) && current.assignedAt < ack.at;
    add("Assessment Pending", sentTogether ? ack.at : current.assignedAt, null, current.questionnaireName);
    add("Assessment Submitted", current.submittedAt, "Candidate", current.submittedBy === "time limit" ? "Submitted when the time ran out" : null);
    if (current.submittedAt && needsHrReading(current.questions)) add("HR Review Pending", current.submittedAt);
    if (current.review?.result) add("Assessment Reviewed", current.review.reviewedAt, current.review.reviewedBy, current.review.result);
  }
  for (const entry of application.statusHistory || []) add(DECIDED[entry.to] || entry.to, entry.at, entry.byName || null);
  return steps.sort((a, b) => String(a.at).localeCompare(String(b.at)));
};
