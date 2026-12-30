import axios from "axios";
import { configureApiAuth } from "../config/axiosAuth";
import { firebaseAuth } from "../config/firebase";
import { shareSimultaneousGets } from "./sameRequestOnce";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";
const TEST_BATCH_ID = import.meta.env.DEV &&
  import.meta.env.VITE_RECRUITMENT_TEST_BATCH_ID === "hrms-recruitment-dev-v1"
  ? "hrms-recruitment-dev-v1"
  : null;
const recruitment = axios.create({ baseURL: `${API_BASE}/recruitment` });
configureApiAuth(recruitment);
shareSimultaneousGets(recruitment);

const withTestMetadata = (payload) => TEST_BATCH_ID
  ? { ...payload, isTestData: true, seedBatchId: TEST_BATCH_ID }
  : payload;

export const getRecruitmentStatus = () => recruitment.get("/status");
export const getRecruitmentRows = (table, limit) =>
  recruitment.get(`/data/${encodeURIComponent(table)}`, { params: { limit } });
export const getRecruitmentRow = (table, id) =>
  recruitment.get(`/data/${encodeURIComponent(table)}/${encodeURIComponent(id)}`);
export const createRecruitmentRow = (table, payload) =>
  recruitment.post(`/data/${table}`, withTestMetadata(payload));
export const updateRecruitmentRow = (table, id, payload) =>
  recruitment.patch(`/data/${table}/${encodeURIComponent(id)}`, payload);
export const deleteRecruitmentRow = (table, id) =>
  recruitment.delete(`/data/${table}/${encodeURIComponent(id)}`);
// Name, email and phone read from a CV file, to fill in the form. Nothing is saved.
export const readCvDetails = (payload) => recruitment.post("/cv-details", payload);
export const uploadRecruitmentFile = (payload) => recruitment.post("/upload", withTestMetadata(payload));
// A CV for a candidate (and optionally one of their applications), with upload progress 0-100.
export const uploadCandidateCv = (payload, onProgress) => recruitment.post("/upload", withTestMetadata(payload), {
  onUploadProgress: (event) => { if (onProgress && event.total) onProgress(Math.round((event.loaded / event.total) * 100)); },
});
// Unassigned candidates (no application yet) and CV detail review.
export const listUnassignedCandidates = (params = {}) => recruitment.get("/candidates/unassigned", { params });
const candidatePath = (candidateId, path) => `/candidates/${encodeURIComponent(candidateId)}/${path}`;
export const getCandidateCvReview = (candidateId) => recruitment.get(candidatePath(candidateId, "cv-review"));
export const getCandidateHrReview = (candidateId) => recruitment.get(candidatePath(candidateId, "hr-review"));
// HR's decision on one application. `expectedStatus` is what HR saw, so nothing newer is overwritten.
export const saveApplicationStatus = (applicationId, status, expectedStatus) =>
  recruitment.put(`/applications/${encodeURIComponent(applicationId)}/status`, { status, expectedStatus });
export const saveCandidateCvReview = (candidateId, payload) => recruitment.put(candidatePath(candidateId, "cv-review"), payload);
export const assignCandidateToJob = (candidateId, jobId) => recruitment.post(candidatePath(candidateId, "assign-job"), { jobId });
export const setUnassignedDecision = (candidateId, action) => recruitment.post(candidatePath(candidateId, "unassigned-decision"), { action });
export const getRecruitmentAttachmentUrl = (id, mode) =>
  recruitment.get(`/attachments/${encodeURIComponent(id)}/url`, mode ? { params: { mode } } : undefined);

// CVs: every stored CV for a candidate, and a safe in-app preview (PDF link or extracted text).
export const getCandidateResumes = (candidateId) =>
  recruitment.get(`/candidates/${encodeURIComponent(candidateId)}/resumes`);
export const getAttachmentPreview = (attachmentId) =>
  recruitment.get(`/attachments/${encodeURIComponent(attachmentId)}/preview`);

// Email templates (application_acknowledgement, interview_invitation).
export const getRecruitmentTemplates = () => recruitment.get("/templates");
export const saveRecruitmentTemplate = (kind, payload) => recruitment.put(`/templates/${encodeURIComponent(kind)}`, payload);

export const sendApplicationAcknowledgement = (applicationId, dryRun = false) =>
  recruitment.post(`/applications/${encodeURIComponent(applicationId)}/acknowledgement`, { dryRun: TEST_BATCH_ID ? true : dryRun });

// Interviews: eligible candidates, scheduling (one slot for several candidates), invitations.
export const getEligibleInterviewCandidates = () => recruitment.get("/interviews/eligible-candidates");
export const scheduleInterviews = (payload) =>
  recruitment.post("/interviews", { ...payload, dryRun: TEST_BATCH_ID ? true : Boolean(payload.dryRun) });
export const sendInterviewInvitation = (interviewId, { resend = false, dryRun = false } = {}) =>
  recruitment.post(`/interviews/${encodeURIComponent(interviewId)}/invitation`, { resend, dryRun: TEST_BATCH_ID ? true : dryRun });

// Automatic scheduling. The server decides whether an invitation is really sent (never outside
// the live server).
// The once-a-day reminder to check the interview call links.
export const getDailyLinkReminder = () => recruitment.get("/interviews/auto-schedule/daily-reminder");
export const markDailyLinkReminder = () => recruitment.post("/interviews/auto-schedule/daily-reminder");

export const getAutoScheduleSettings = () => recruitment.get("/interviews/auto-schedule/settings");
export const saveAutoScheduleSettings = (payload) => recruitment.put("/interviews/auto-schedule/settings", payload);
export const getAutoScheduleOverview = () => recruitment.get("/interviews/auto-schedule/overview");
export const runAutoSchedule = () => recruitment.post("/interviews/auto-schedule/run", {});
export const approveAutoSchedule = (payload) => recruitment.post("/interviews/auto-schedule/approve", payload);
export const releaseForScheduling = (applicationId) => recruitment.post("/interviews/auto-schedule/release", { applicationId });
export const autoRescheduleInterview = (interviewId, payload) => recruitment.post(`/interviews/${encodeURIComponent(interviewId)}/auto-reschedule`, payload);
export const retryAutoInvitation = (interviewId) => recruitment.post(`/interviews/${encodeURIComponent(interviewId)}/auto-invitation`, {});

export const linkMailToJob = (emailId, jobId) =>
  recruitment.post(`/mail/received/${encodeURIComponent(emailId)}/link`, { jobId });
export const requestCandidateAnalysis = (candidateId, applicationId) =>
  recruitment.post(`/ai/candidate/${encodeURIComponent(candidateId)}/analyze`, applicationId ? { applicationId } : {});

// Automation: template restore, HR contact / sample values, delivery records and retry.
export const restoreRecruitmentTemplate = (kind) => recruitment.post(`/templates/${encodeURIComponent(kind)}/restore`);
export const getAutomationSettings = () => recruitment.get("/automation/settings");
export const saveAutomationSettings = (payload) => recruitment.put("/automation/settings", payload);
export const getAutomationDeliveries = () => recruitment.get("/automation/deliveries");
export const retryAutomationEvent = (eventId, dryRun = false) =>
  recruitment.post(`/automation/events/${encodeURIComponent(eventId)}/retry`, { dryRun: TEST_BATCH_ID ? true : dryRun });

// Individual email: compose, forward, link a received email to a candidate.
export const composeMail = (payload) => recruitment.post("/mail/compose", { ...payload, dryRun: TEST_BATCH_ID ? true : Boolean(payload.dryRun) });
export const forwardMail = (kind, id, payload) =>
  recruitment.post(`/mail/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/forward`, { ...payload, dryRun: TEST_BATCH_ID ? true : Boolean(payload.dryRun) });
export const linkMailToCandidate = (emailId, candidateId) =>
  recruitment.post(`/mail/received/${encodeURIComponent(emailId)}/candidate`, { candidateId });

// Candidate names awaiting HR review, and saving an HR-verified name.
export const getCandidateNameReview = () => recruitment.get("/candidates/name-review");
export const saveCandidateName = (candidateId, name) => recruitment.put(`/candidates/${encodeURIComponent(candidateId)}/name`, { name });

export const setCandidateWhatsappConsent = (candidateId, payload) =>
  recruitment.put(`/candidates/${encodeURIComponent(candidateId)}/whatsapp-consent`, payload);

// Interview reminders.
export const getReminderSettings = () => recruitment.get("/reminders/settings");
export const saveReminderSettings = (payload) => recruitment.put("/reminders/settings", payload);
export const listInterviewReminders = (interviewId) => recruitment.get("/reminders", { params: { interviewId } });
export const retryInterviewReminder = (id) => recruitment.post(`/reminders/${encodeURIComponent(id)}/retry`, {});

// Bulk Send campaigns.
export const getCommunicationStatus = () => recruitment.get("/communication/status");
// Read-only connection check (email, whatsapp or ai); nothing is sent.
export const verifyCommunicationProvider = (channel) => recruitment.post("/communication/verify", { channel });
export const getApplicantRanking = (jobId) => recruitment.get(`/jobs/${encodeURIComponent(jobId)}/ranking`);
export const getCandidateCommunications = (candidateId) => recruitment.get(`/candidates/${encodeURIComponent(candidateId)}/communications`);
export const previewCampaign = (payload) => recruitment.post("/campaigns/preview", { ...payload, dryRun: TEST_BATCH_ID ? true : Boolean(payload.dryRun) });
export const startCampaign = (payload) => recruitment.post("/campaigns", { ...payload, confirmed: true, dryRun: TEST_BATCH_ID ? true : Boolean(payload.dryRun) });
export const listCampaigns = (filter = "all") => recruitment.get("/campaigns", { params: { filter } });
export const getCampaign = (id, showContacts = false) =>
  recruitment.get(`/campaigns/${encodeURIComponent(id)}`, showContacts ? { params: { showContacts: "true" } } : undefined);
export const retryCampaign = (id) => recruitment.post(`/campaigns/${encodeURIComponent(id)}/retry`, {});
export const listLegacySends = () => recruitment.get("/campaigns/legacy");

// Mailbox: box is inbox | sent | trash; kind is received | sent | legacy-sent.
const mailPath = (kind, id) => `/mail/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`;
export const listMailbox = ({ box, search, filter, sort, mailboxId, source }) =>
  recruitment.get("/mail", {
    params: {
      box,
      search: search || undefined,
      filter,
      sort,
      mailboxId: mailboxId || undefined,
      source: source || undefined,
    },
  });
export const getMailConversation = (kind, id) => recruitment.get(mailPath(kind, id));
export const setMailRead = (kind, id, isRead) => recruitment.patch(`${mailPath(kind, id)}/read`, { isRead });
export const moveMailToTrash = (kind, id) => recruitment.post(`${mailPath(kind, id)}/trash`);
export const restoreMail = (kind, id) => recruitment.post(`${mailPath(kind, id)}/restore`);
export const replyToMail = (kind, id, body, dryRun = false) =>
  recruitment.post(`${mailPath(kind, id)}/reply`, { body, dryRun: TEST_BATCH_ID ? true : dryRun });
export const screenRecruitmentResume = (payload) =>
  recruitment.post("/ai/screen", withTestMetadata(payload));
export const sendRecruitmentEmail = (payload, dryRun = true) =>
  recruitment.post("/messages/email", withTestMetadata({
    ...payload,
    dryRun: TEST_BATCH_ID ? true : dryRun,
  }));
export const streamRecruitmentRows = async (table, onRows, onError, params = {}) => {
  await firebaseAuth.authStateReady();
  const token = await firebaseAuth.currentUser?.getIdToken();
  if (!token) {
    onError?.("A Firebase HR session is required for realtime recruitment updates.");
    return () => {};
  }
  const search = new URLSearchParams(params).toString();
  const query = search ? `?${search}` : "";
  const response = await fetch(`${API_BASE}/recruitment/data/${encodeURIComponent(table)}/stream${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok || !response.body) {
    onError?.("Realtime recruitment updates are unavailable.");
    return () => {};
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let stopped = false;
  const read = async () => {
    while (!stopped) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() || "";
      for (const part of parts) {
        const line = part.split("\n").find((item) => item.startsWith("data: "));
        if (!line) continue;
        try {
          onRows(JSON.parse(line.slice(6)));
        } catch {
          onError?.("Realtime recruitment data was invalid.");
        }
      }
    }
  };
  read().catch(() => {
    if (!stopped) onError?.("Realtime recruitment updates are unavailable.");
  });
  return () => {
    stopped = true;
    reader.cancel();
  };
};

// Email Integration APIs
export const getEmailSyncStatus = () => recruitment.get("/email/status");
// Checks one mailbox now and answers with what the check actually did.
export const triggerMailboxSync = (mailboxId) => recruitment.post(`/email/sync/${encodeURIComponent(mailboxId)}`);
export const getRecruitmentEmailSettings = () => recruitment.get("/email/settings");
export const saveRecruitmentEmailSettings = (payload) => recruitment.post("/email/settings", payload);
export const testEmailConnection = () => recruitment.post("/email/test");
export const testImapConnection = (payload) => recruitment.post("/email/test-imap", payload);
export const testSmtpConnection = (payload) => recruitment.post("/email/test-smtp", payload);
export const triggerEmailSync = () => recruitment.post("/email/sync");
// The mailboxes recruitment email can be sent from.
const accountPath = (id, action = "") => `/email/accounts/${encodeURIComponent(id)}${action}`;
export const getSendingAccounts = () => recruitment.get("/email/accounts");
export const addSendingAccount = (payload) => recruitment.post("/email/accounts", payload);
export const updateSendingAccount = (id, payload) => recruitment.put(accountPath(id), payload);
export const removeSendingAccount = (id) => recruitment.delete(accountPath(id));
export const testSendingAccount = (id) => recruitment.post(accountPath(id, "/test"));
export const activateSendingAccount = (id) => recruitment.post(accountPath(id, "/activate"));
export const startMicrosoftSignIn = (id) => recruitment.post(accountPath(id, "/microsoft/authorize"));
export const completeMicrosoftSignIn = (payload) => recruitment.post("/email/microsoft/complete", payload);

// Enhanced AI Analysis APIs
export const analyzeResumeWithJobs = (payload) => recruitment.post("/ai/analyze", payload);
export const processPendingAI = () => recruitment.post("/ai/process-pending");
export const getCandidateAIAnalysis = (candidateId) =>
  recruitment.get(`/ai/candidate/${encodeURIComponent(candidateId)}`);
export const retryAIAnalysis = (aiResultId) =>
  recruitment.post(`/ai/retry/${encodeURIComponent(aiResultId)}`);

// Notification APIs
export const getUnreadNotificationCount = () => recruitment.get("/notifications/unread-count");
export const markNotificationRead = (notificationId) =>
  recruitment.patch(`/notifications/${encodeURIComponent(notificationId)}/read`);
export const markAllNotificationsRead = () => recruitment.post("/notifications/mark-all-read");

// Department-wise CV acknowledgement: HR's question sets and the candidates' answers.
export const getAckQuestions = () => recruitment.get("/ack-questions");
export const saveAckCommon = (payload) => recruitment.put("/ack-questions/common", payload);
export const saveAckSet = (payload) => recruitment.put("/ack-questions/sets", payload);
export const deleteAckSet = (department, position) => recruitment.delete("/ack-questions/sets", { params: { department, position: position || undefined } });
export const previewAckMessage = (payload) => recruitment.post("/ack-questions/preview", payload);
const ackResponsePath = (applicationId, suffix = "") => `/applications/${encodeURIComponent(applicationId)}/ack-response${suffix}`;
export const getAckResponse = (applicationId) => recruitment.get(ackResponsePath(applicationId));
export const saveAckAnswers = (applicationId, payload) => recruitment.put(ackResponsePath(applicationId), payload);
export const uploadAckRecording = (applicationId, payload) => recruitment.post(ackResponsePath(applicationId, "/recordings"), payload);
export const getAckRecordingLink = (applicationId, questionId) => recruitment.get(ackResponsePath(applicationId, `/recordings/${encodeURIComponent(questionId)}/link`));
export const deleteAckRecording = (applicationId, questionId) => recruitment.delete(ackResponsePath(applicationId, `/recordings/${encodeURIComponent(questionId)}`));
