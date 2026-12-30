// Interview reminders. Each reminder is a stored record (recruitmentReminders) with a
// deterministic id per interview, schedule version, timing, audience, channel and recipient,
// so it can never be created twice. Records are processed by the server's background sweep
// (not browser timers), so they survive restarts.
//
// Lifecycle: scheduling creates reminders; a reschedule bumps the interview's reminderVersion,
// cancelling the old pending reminders and creating new ones; Completed, No-show and
// Cancelled interviews cancel every pending reminder. Before anything is sent the reminder is
// checked against the interview again, so a stale reminder is cancelled instead of sent.
//
// Channels: HR in-app notification, HR email (each active HR user), and, when HR turns them
// on, candidate email and candidate WhatsApp (recorded consent required).
import { createHash } from "node:crypto";
import { recruitmentFirestore } from "./recruitmentFirebaseService.js";
import { createRecruitmentNotification } from "./recruitmentNotificationService.js";
import { getRecruitmentSmtpConfig, isRecruitmentSmtpConfigured, sendInterviewReminderToCandidate } from "./recruitmentEmailService.js";
import { sendRecruitmentMail } from "./mailService.js";
import { newMessageId } from "./recruitmentMailbox.js";
import { ACTIVE_INTERVIEW_STATUSES } from "./recruitmentService.js";
import { interviewValues } from "./recruitmentTemplates.js";

const COLLECTION = "recruitmentReminders";
const STALE_MS = 10 * 60 * 1000;
const collection = () => recruitmentFirestore.rawCollection(COLLECTION);

export const offsetLabel = (minutes) => {
  if (minutes % 1440 === 0) return `${minutes / 1440} day${minutes === 1440 ? "" : "s"}`.replace("1 day", "24 hours");
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? "" : "s"}`;
  return `${minutes} minutes`;
};

const reminderId = ({ interviewId, version, offsetMinutes, audience, channel, recipientKey }) =>
  `${interviewId}_v${version}_${offsetMinutes}_${audience}_${channel}${recipientKey ? `_${createHash("sha256").update(recipientKey).digest("hex").slice(0, 12)}` : ""}`;

const getOrNull = async (table, id) => {
  if (!id) return null;
  try { return await recruitmentFirestore.get(table, id); } catch { return null; }
};

const isActive = (interview) =>
  ACTIVE_INTERVIEW_STATUSES.includes(interview?.status || "Scheduled") && Number.isFinite(Date.parse(interview?.scheduledAt));

/**
 * Makes the stored reminders match the interview's current schedule and the reminder
 * settings: creates missing ones (idempotently) and cancels pending ones that no longer apply.
 */
export const syncInterviewReminders = async (interviewId, { now = Date.now() } = {}) => {
  const interview = await getOrNull("recruitmentInterviews", interviewId);
  const templates = recruitmentFirestore.templates;
  const settings = await templates.getReminderSettings();
  const version = Number(interview?.reminderVersion) || 1;
  const scheduledAt = Date.parse(interview?.scheduledAt);
  const desired = [];
  if (interview && isActive(interview) && scheduledAt > now) {
    const hrStaff = settings.hrEmail ? await recruitmentFirestore.activeHrStaff() : [];
    for (const offsetMinutes of settings.offsetsMinutes) {
      const dueAt = scheduledAt - offsetMinutes * 60_000;
      if (dueAt <= now) continue; // too late for a reminder this far ahead
      const base = { interviewId, version, offsetMinutes, dueAt: new Date(dueAt).toISOString() };
      if (settings.hrInApp) desired.push({ ...base, audience: "hr", channel: "in_app" });
      for (const staff of hrStaff) desired.push({ ...base, audience: "hr", channel: "email", recipientKey: staff.id, recipient: staff.email, recipientName: staff.name });
      if (settings.candidateEmail) desired.push({ ...base, audience: "candidate", channel: "email" });
      if (settings.candidateWhatsapp) desired.push({ ...base, audience: "candidate", channel: "whatsapp" });
    }
  }
  const desiredIds = new Map(desired.map((item) => [reminderId(item), item]));
  const existing = (await collection().where("interviewId", "==", interviewId).get()).docs;
  const timestamp = new Date(now).toISOString();
  let cancelled = 0;
  let created = 0;

  for (const doc of existing) {
    if (desiredIds.has(doc.id) || !["Pending", "Failed"].includes(doc.data().status)) continue;
    const reason = !interview ? "The interview was deleted"
      : !isActive(interview) ? `The interview is ${interview.status}`
        : Number(doc.data().version) !== version ? "The interview was rescheduled"
          : "Reminder settings changed";
    const done = await recruitmentFirestore.rawTransaction(async (transaction) => {
      const ref = collection().doc(doc.id);
      const latest = (await transaction.get(ref)).data();
      if (!latest || !["Pending", "Failed"].includes(latest.status)) return false;
      transaction.set(ref, { status: "Cancelled", reason, updatedAt: timestamp }, { merge: true });
      return true;
    });
    if (done) cancelled += 1;
  }

  for (const [id, item] of desiredIds) {
    const made = await recruitmentFirestore.rawTransaction(async (transaction) => {
      const ref = collection().doc(id);
      if ((await transaction.get(ref)).exists) return false;
      transaction.set(ref, {
        interviewId,
        candidateId: interview.candidateId || null,
        jobId: interview.jobId || null,
        version: item.version,
        offsetMinutes: item.offsetMinutes,
        audience: item.audience,
        channel: item.channel,
        recipient: item.recipient || null,
        recipientName: item.recipientName || null,
        dueAt: item.dueAt,
        scheduledAtSnapshot: interview.scheduledAt,
        status: "Pending",
        reason: null,
        attempts: 0,
        history: [],
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      return true;
    });
    if (made) created += 1;
  }
  return { created, cancelled };
};

// After the reminder settings change, every upcoming interview is re-synced.
export const syncAllUpcomingReminders = async () => {
  const interviews = await recruitmentFirestore.list("recruitmentInterviews", { limit: 1000 });
  let created = 0;
  let cancelled = 0;
  for (const interview of interviews) {
    const result = await syncInterviewReminders(interview.id);
    created += result.created;
    cancelled += result.cancelled;
  }
  return { created, cancelled };
};

const reminderDetails = async (interview) => {
  const [candidate, application, templates] = [
    await getOrNull("recruitmentCandidates", interview.candidateId),
    await getOrNull("recruitmentApplications", interview.applicationId),
    recruitmentFirestore.templates,
  ];
  const job = await getOrNull("recruitmentJobs", interview.jobId || application?.jobId);
  const [company, settings] = await Promise.all([templates.companyName(), templates.getAutomationSettings()]);
  return {
    candidate,
    job,
    values: interviewValues({
      interview,
      candidateName: candidate?.name || "",
      jobTitle: job?.title || "",
      companyName: company,
      hrContact: settings.hrContact,
    }),
  };
};

// FIX: Don't expose meeting links/passcodes in HR notification preview text - only show basic interview info
const hrSummary = (values, candidate) =>
  `${candidate?.name || candidate?.email || "Candidate"}${values.job_title ? ` — ${values.job_title}` : ""}: ${values.interview_date} at ${values.interview_time} (${values.timezone}), ${values.interview_mode || "mode not set"}`;

const deliver = async (reminder, interview, { fetchImpl } = {}) => {
  const { candidate, values } = await reminderDetails(interview);
  const when = offsetLabel(reminder.offsetMinutes);
  if (reminder.audience === "hr" && reminder.channel === "in_app") {
    await createRecruitmentNotification({
      type: "interview_reminder",
      category: "interview",
      title: `Interview in ${when}`,
      message: hrSummary(values, candidate).slice(0, 500),
      candidateId: interview.candidateId || null,
      interviewId: interview.id,
      jobId: interview.jobId || null,
    });
    return { status: "Sent", reason: null };
  }
  if (reminder.audience === "hr" && reminder.channel === "email") {
    if (!isRecruitmentSmtpConfigured()) return { status: "Not sent", reason: "SMTP email delivery is not configured" };
    const smtp = getRecruitmentSmtpConfig();
    try {
      await sendRecruitmentMail({
        to: reminder.recipient,
        subject: `Interview reminder (${when}): ${candidate?.name || "Candidate"}${values.job_title ? ` — ${values.job_title}` : ""}`.slice(0, 300),
        text: [
          `Hello${reminder.recipientName ? ` ${reminder.recipientName}` : ""},`,
          "",
          `This is a reminder of an interview in ${when}.`,
          "",
          `Candidate: ${candidate?.name || candidate?.email || "Not recorded"}`,
          `Job: ${values.job_title || "Not linked to a job"}`,
          `Date: ${values.interview_date}`,
          `Time: ${values.interview_time} (${values.timezone})`,
          `Duration: ${values.duration || "Not set"}`,
          `Mode: ${values.interview_mode || "Not set"}`,
          `${values.location_label || "Location"}: ${values.meeting_link || "Not set"}`,
          ...(values.instructions ? [`Instructions: ${values.instructions}`] : []),
          "",
          "— HRMS interview reminders",
        ].join("\n"),
        smtp,
        messageId: newMessageId(smtp.user),
      });
      return { status: "Sent", reason: null };
    } catch (error) {
      console.error(`[Reminders] HR email for reminder ${reminder.id} failed: ${error.code || "error"}`);
      return { status: "Failed", reason: "Email provider delivery failed" };
    }
  }
  if (reminder.audience === "candidate") {
    return sendInterviewReminderToCandidate({ reminder, interview, candidate, values, when, fetchImpl });
  }
  return { status: "Not sent", reason: "Unknown reminder channel" };
};

const finish = async (id, claimed, outcome) => {
  const timestamp = new Date().toISOString();
  await collection().doc(id).set({
    ...outcome,
    updatedAt: timestamp,
    history: [...(claimed.history || []), { at: timestamp, status: outcome.status, reason: outcome.reason || null }].slice(-20),
  }, { merge: true });
};

/**
 * Sends every reminder that is due. Each is claimed atomically (Pending -> Sending) so two
 * sweeps never send the same reminder, then checked against the interview's current state.
 */
export const processDueReminders = async ({ now = Date.now(), fetchImpl } = {}) => {
  const pending = (await collection().where("status", "==", "Pending").get()).docs
    .map((doc) => ({ id: doc.id, ...doc.data() }))
    .filter((reminder) => Date.parse(reminder.dueAt) <= now);
  const results = [];
  for (const reminder of pending) {
    const ref = collection().doc(reminder.id);
    const claimed = await recruitmentFirestore.rawTransaction(async (transaction) => {
      const latest = (await transaction.get(ref)).data();
      const stale = latest?.status === "Sending" && Date.now() - Date.parse(latest.claimedAt || 0) > STALE_MS;
      if (!latest || (latest.status !== "Pending" && !stale)) return null;
      const timestamp = new Date().toISOString();
      const next = { ...latest, status: "Sending", claimedAt: timestamp, lastAttemptAt: timestamp, attempts: (Number(latest.attempts) || 0) + 1 };
      transaction.set(ref, next, { merge: true });
      return next;
    });
    if (!claimed) continue;
    const interview = await getOrNull("recruitmentInterviews", reminder.interviewId);
    let outcome;
    if (!interview || !isActive(interview)) outcome = { status: "Cancelled", reason: interview ? `The interview is ${interview.status}` : "The interview was deleted" };
    else if (Number(interview.reminderVersion || 1) !== Number(reminder.version) || interview.scheduledAt !== reminder.scheduledAtSnapshot) outcome = { status: "Cancelled", reason: "The interview was rescheduled" };
    else if (Date.parse(interview.scheduledAt) <= now) outcome = { status: "Skipped", reason: "The interview time had already passed when the reminder was processed" };
    else {
      try {
        outcome = await deliver({ ...claimed, id: reminder.id }, interview, { fetchImpl });
      } catch (error) {
        console.error(`[Reminders] Reminder ${reminder.id} failed: ${error.code || "error"}`);
        outcome = { status: "Failed", reason: "The reminder could not be sent" };
      }
    }
    await finish(reminder.id, claimed, outcome);
    results.push({ id: reminder.id, ...outcome });
  }
  return results;
};

// Retries a Failed or Not sent reminder of an active, upcoming interview. Sent reminders are
// never resent.
export const retryReminder = async (id, { now = Date.now(), fetchImpl } = {}) => {
  const ref = collection().doc(id);
  const reset = await recruitmentFirestore.rawTransaction(async (transaction) => {
    const latest = (await transaction.get(ref)).data();
    if (!latest) throw Object.assign(new Error("Reminder was not found"), { code: "NOT_FOUND" });
    if (!["Failed", "Not sent"].includes(latest.status)) return latest.status;
    transaction.set(ref, { status: "Pending", reason: null, dueAt: new Date(Math.min(Date.parse(latest.dueAt), now)).toISOString() }, { merge: true });
    return "Pending";
  });
  if (reset !== "Pending") return { status: "Skipped", reason: `This reminder is ${reset}; only failed or unsent reminders can be retried` };
  const [result] = (await processDueReminders({ now, fetchImpl })).filter((item) => item.id === id);
  return result || { status: "Pending" };
};

export const listReminders = async ({ interviewId = null } = {}) => {
  const snapshot = interviewId ? await collection().where("interviewId", "==", interviewId).get() : await collection().get();
  return snapshot.docs
    .map((doc) => ({ id: doc.id, ...doc.data() }))
    .map(({ history, ...reminder }) => ({ ...reminder, attemptsHistory: history || [] }))
    .sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));
};
