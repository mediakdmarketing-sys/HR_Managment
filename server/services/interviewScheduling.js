// The one way an interview is created (manual and automatic scheduling), and the automatic
// scheduler wired to the real database, invitation email and notifications. Used by the routes
// and by the background jobs.
import { recruitmentFirestore } from "./recruitmentFirebaseService.js";
import { sendInterviewInvitation } from "./recruitmentEmailService.js";
import { createRecruitmentNotification } from "./recruitmentNotificationService.js";
import { syncInterviewReminders } from "./recruitmentReminderService.js";
import { createInterviewAutoScheduler } from "./interviewAutoScheduleService.js";
import { ACTIVE_INTERVIEW_STATUSES } from "./recruitmentService.js";
import { interviewBelongsTo } from "../utils/applicationStatus.js";

// Reminder sync never fails the request that changed the interview; the background sweep
// processes whatever was stored.
export const syncRemindersSafely = async (interviewId) => {
  try { await syncInterviewReminders(interviewId); }
  catch (error) { console.error(`[Reminders] Sync for interview ${interviewId} failed: ${error.code || "error"}`); }
};

// One interview for one candidate: the record and its reminders. Sends nothing by itself, and
// never changes the application's status: that is HR's decision. An application with an active or
// completed interview is not given another one.
export const createInterviewFor = async (entry, base, onCreated) => {
  const candidate = await recruitmentFirestore.get("recruitmentCandidates", entry.candidateId);
  const application = entry.applicationId
    ? await recruitmentFirestore.get("recruitmentApplications", entry.applicationId)
    : null;
  if (application && application.candidateId === candidate.id) {
    const [applications, interviews] = await Promise.all([
      recruitmentFirestore.list("recruitmentApplications", { candidateId: candidate.id }),
      recruitmentFirestore.list("recruitmentInterviews", { candidateId: candidate.id }),
    ]);
    const blocking = interviews.find((item) => {
      const status = item.status || "Scheduled";
      const open = ACTIVE_INTERVIEW_STATUSES.includes(status);
      return (open || status === "Completed") && interviewBelongsTo(item, application, applications, { open });
    });
    if (blocking) {
      const reason = blocking.status === "Completed" ? "a completed interview" : "an interview that is still open";
      throw Object.assign(new Error(`This job application already has ${reason}. See All Interviews.`), { code: "INTERVIEW_EXISTS" });
    }
  }
  const job = application?.jobId ? await recruitmentFirestore.get("recruitmentJobs", application.jobId).catch(() => null) : null;
  const interview = await recruitmentFirestore.create("recruitmentInterviews", {
    ...base,
    title: base.title || `Interview: ${candidate.name || "Candidate"}${job?.title ? ` — ${job.title}` : ""}`.slice(0, 200),
    candidateId: candidate.id,
    applicationId: application?.id || null,
    jobId: application?.jobId || null,
  });
  onCreated?.(interview);
  await syncRemindersSafely(interview.id);
  return interview;
};

export const interviewScheduler = createInterviewAutoScheduler({
  store: {
    list: (...args) => recruitmentFirestore.list(...args),
    get: (...args) => recruitmentFirestore.get(...args),
    update: (...args) => recruitmentFirestore.update(...args),
    rawCollection: (name) => recruitmentFirestore.rawCollection(name),
    rawTransaction: (work) => recruitmentFirestore.rawTransaction(work),
  },
  createInterview: (entry, base) => createInterviewFor(entry, base),
  invite: (interviewId, options) => sendInterviewInvitation(interviewId, options),
  notify: (notification) => createRecruitmentNotification(notification),
  syncReminders: syncRemindersSafely,
});

/** Background run: only on the live server, only in automatic mode, only once configured. */
export const runInterviewAutomation = async () => {
  try {
    return await interviewScheduler.runAutomatic({ background: true });
  } catch (error) {
    // Another run holds the lock: the next minute tries again.
    if (error.code === "DUPLICATE_RECORD") return { skipped: "busy" };
    throw error;
  }
};
