// What happens after a submission, whether the candidate pressed Submit or the time ran out:
// HR is told in the app, and the audit log records it. A failure here never loses the answers.
import { writeAuditEntry } from "./auditService.js";
import { recruitmentFirestore } from "./recruitmentFirebaseService.js";
import { createRecruitmentNotification } from "./recruitmentNotificationService.js";

export const auditCandidate = async (action, record, details = {}) => {
  try {
    await writeAuditEntry("adminAuditLog", { action, performedBy: "Candidate (assessment link)", details: { applicationId: record.id, candidateId: record.candidateId, ...details } });
  } catch { console.error("[Assessment] audit entry could not be written"); }
};

export const announceSubmission = async (record) => {
  if (!record) return;
  const attempt = record.attempts[record.attempts.length - 1];
  await auditCandidate("ASSESSMENT_SUBMITTED", record, { attempt: attempt.number, submittedBy: attempt.submittedBy });
  try {
    const candidate = await recruitmentFirestore.get("recruitmentCandidates", record.candidateId).catch(() => null);
    await createRecruitmentNotification({
      type: "assessment_submitted", category: "application", title: "Assessment submitted",
      message: `${candidate?.name || "A candidate"} submitted the ${record.questionnaireName} assessment${attempt.submittedBy === "time limit" ? " (time ran out)" : ""}`,
      candidateId: record.candidateId, jobId: record.jobId, applicationId: record.id,
    });
  } catch (error) { console.error(`[Assessment] HR notification failed: ${error.code || "error"}`); }
};
