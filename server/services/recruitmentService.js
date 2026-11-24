import { createHash } from "node:crypto";
import { isMailConfigured } from "./mailService.js";
import { EXTRACTION_MESSAGES, extractResumeTextSafely, screenResumeUpload } from "../utils/recruitmentResume.js";
import { createRecruitmentMailbox } from "./recruitmentMailbox.js";
import { createRecruitmentTemplates, INTERVIEW_MODES } from "./recruitmentTemplates.js";
import { assertInterviewMeeting } from "../utils/interviewPlatform.js";
import { createAcknowledgementQuestions } from "./acknowledgementQuestions.js";
import { createAssessmentService } from "./assessmentService.js";
import { APPLICATION_STATUSES, displayStatus } from "../utils/applicationStatus.js";
import { readDepartmentNames, resolveJobDepartment } from "./departmentService.js";

export const RECRUITMENT_COLLECTIONS = [
  "recruitmentJobs",
  "recruitmentCandidates",
  "recruitmentApplications",
  "recruitmentResumes",
  "recruitmentAiResults",
  "recruitmentConversations",
  "recruitmentMessages",
  "recruitmentBulkSends",
  "recruitmentBulkSendRecipients",
  "recruitmentEmailReplies",
  "recruitmentInterviews",
  "recruitmentNotifications",
  "recruitmentSettings",
  "recruitmentAttachments",
];

const TABLE_ALIASES = {
  job_posts: "recruitmentJobs",
  jobs: "recruitmentJobs",
  applicants: "recruitmentCandidates",
  candidates: "recruitmentCandidates",
  applications: "recruitmentApplications",
  resumes: "recruitmentResumes",
  resume: "recruitmentResumes",
  screening_results: "recruitmentAiResults",
  chat_messages: "recruitmentMessages",
  conversations: "recruitmentConversations",
  bulk_send_logs: "recruitmentBulkSends",
  bulk_send_logs_recipient: "recruitmentBulkSendRecipients",
  bulk_send_logs_message: "recruitmentBulkSends",
  email_replies: "recruitmentEmailReplies",
  interviews: "recruitmentInterviews",
  notifications: "recruitmentNotifications",
  settings: "recruitmentSettings",
};

export const normalizeRecruitmentCollection = (table) => {
  const normalized = TABLE_ALIASES[table] || table;
  if (!RECRUITMENT_COLLECTIONS.includes(normalized)) {
    const error = new Error("Recruitment collection is not allowed");
    error.code = "INVALID_COLLECTION";
    throw error;
  }
  return normalized;
};

export const getRecruitmentStatus = () => ({
  firebase: true,  // Firestore is required for this deployment
  database: "Firestore",
  groq: Boolean(process.env.GROQ_API_KEY || process.env.GEMINI_API_KEY),
  email: isMailConfigured(),
  collections: RECRUITMENT_COLLECTIONS,
});

const WRITABLE_FIELDS = {
  recruitmentJobs: new Set(["title", "description", "requirements", "status", "location", "department", "employmentType"]),
  recruitmentCandidates: new Set(["name", "email", "phone", "role", "experience", "education", "skills", "location", "source", "status", "summary",
    // CV details confirmed by HR on the CV review screen.
    "technicalSkills", "certifications", "qualifications", "jobTitles", "yearsOfExperience", "aiScore", "ai_score", "aiRecommendation", "aiSummary", "aiStrengths", "aiMissingSkills", "resumeId", "resumeAttachmentId", "profileUrl"]),
  recruitmentApplications: new Set(["candidateId", "jobId", "status", "source", "notes", "appliedAt"]),
  recruitmentResumes: new Set(["candidateId", "applicationId", "jobId", "attachmentId", "sourceType", "fileStatus", "extractionStatus", "extractedText", "contentType", "size"]),
  recruitmentAiResults: new Set(["candidateId", "jobId", "applicationId", "resumeId", "resumeAttachmentId", "jobRole", "resumeText", "result", "score", "recommendation", "summary", "strengths", "missingSkills", "whySuitable", "skillsMatch", "experienceMatch", "educationMatch", "experience", "location", "recommendedRole", "screeningMode", "status"]),
  recruitmentConversations: new Set(["candidateId", "candidateName", "phone", "lastMessage", "lastMessageAt", "unreadCount"]),
  recruitmentMessages: new Set(["conversationId", "candidateId", "message", "sender", "isRead", "attachmentId", "type"]),
  recruitmentBulkSends: new Set(["channel", "status", "subject", "message", "createdByUid", "recipientCount"]),
  recruitmentBulkSendRecipients: new Set(["sendId", "recipient", "status", "error"]),
  // Received emails are original records: HR may only mark them read or link a candidate.
  recruitmentEmailReplies: new Set(["candidateId", "isRead"]),
  recruitmentInterviews: new Set(["title", "candidateId", "jobId", "applicationId", "interview_date", "interview_time", "scheduledAt", "meetingType", "status", "notes", "notificationStatus", "mode", "platform", "location", "instructions", "durationMinutes"]),
  recruitmentNotifications: new Set(["type", "category", "title", "message", "entityId", "candidateId", "jobId", "interviewId", "isRead", "is_read", "recipientEmployeeId"]),
  recruitmentSettings: new Set(["key", "value", "officialEmail", "notificationPreferences", "replyToEmail", "senderName", "aiModel", "interviewSettings", "imapConfig", "smtpConfig", "syncSettings"]),
  recruitmentAttachments: new Set(["fileName", "storagePath", "contentType", "size", "extension", "candidateId", "contentHash"]),
};

// Fields only the server itself may write (email intake, notifications); the generic HR
// data API rejects them, so clients cannot spoof message IDs or processing results.
const INTERNAL_WRITABLE_FIELDS = {
  // Set by automatic scheduling: how the interview was booked and which meeting link it got.
  recruitmentInterviews: new Set(["scheduledBy", "meetingLinkNumber", "meetingLinkLabel"]),
  recruitmentEmailReplies: new Set([
    "providerMessageId", "fromName", "applicationId", "processingStatus", "processingNote", "processedAt",
    "subject", "body", "fromEmail", "receivedAt", "toEmail", "toEmails", "ccEmails", "inReplyTo", "references",
    "threadId", "mailboxId", "mailboxAddress", "source", "sourceReason", "attachments",
  ]),
  recruitmentAttachments: new Set(["mailboxId"]),
  recruitmentNotifications: new Set(["applicationId", "resumeId"]),
  recruitmentBulkSendRecipients: new Set(["providerMessageId", "providerConversationId", "providerContactId", "providerStatus", "deliveredAt"]),
  recruitmentAiResults: new Set(["errorCode", "errorMessage", "provider", "model", "analyzedAt", "attempts", "summaryProvider", "summaryModel", "summaryNote"]),
  // Bulk interview email status (separate from the application status).
  recruitmentApplications: new Set(["interviewEmail"]),
  // Where the candidate's name came from (cv / email_body / hr_verified) and any HR review.
  recruitmentCandidates: new Set(["nameSource", "nameConfidence", "nameReview", "nameVerifiedBy", "nameVerifiedAt", "whatsappConsent", "intakeReview", "profileReview"]),
};

// Interview statuses (separate from application statuses). Only active interviews get reminders.
export const INTERVIEW_STATUSES = ["Scheduled", "Rescheduled", "Completed", "No-show", "Cancelled"];
export const ACTIVE_INTERVIEW_STATUSES = ["Scheduled", "Rescheduled"];

// Application statuses whose genuine transition triggers an automation event.
const STATUS_EVENTS = { shortlisted: "candidate_shortlisted", rejected: "candidate_rejected" };

// The status of an application is HR's decision. These record who changed it and when.
const HISTORY_LIMIT = 100;
const unknownStatus = () => Object.assign(new Error(`Application status must be one of: ${APPLICATION_STATUSES.join(", ")}`), { code: "INVALID_PAYLOAD" });
const decisionRecord = (history, from, to, at, user) => ({
  statusHistory: [...(history || []), { from, to, at, byName: user?.name || user?.email || "HR", byUid: user?.uid || user?.id || null }].slice(-HISTORY_LIMIT),
  statusUpdatedAt: at,
  statusUpdatedBy: user?.name || user?.email || "HR",
});

const TEST_METADATA_FIELDS = new Set(["isTestData", "seedBatchId"]);
const TEST_BATCH_ID = "hrms-recruitment-dev-v1";

export const extractRecruitmentTestMetadata = (payload = {}) => {
  const hasTestMetadata = [...TEST_METADATA_FIELDS].some((field) => payload[field] !== undefined);
  if (!hasTestMetadata) return {};
  if (
    process.env.NODE_ENV === "production" ||
    process.env.RECRUITMENT_TEST_BATCH_ID !== TEST_BATCH_ID ||
    payload.isTestData !== true ||
    payload.seedBatchId !== TEST_BATCH_ID
  ) {
    throw Object.assign(new Error("Recruitment test-data metadata is not allowed"), { code: "INVALID_FIELD" });
  }
  return { isTestData: true, seedBatchId: TEST_BATCH_ID };
};

const validatePayload = (table, payload, { internal = false } = {}) => {
  const collectionName = normalizeRecruitmentCollection(table);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw Object.assign(new Error("Recruitment payload must be an object"), { code: "INVALID_PAYLOAD" });
  }
  const testMetadata = extractRecruitmentTestMetadata(payload);
  if (Buffer.byteLength(JSON.stringify(payload), "utf8") > 200_000) {
    throw Object.assign(new Error("Recruitment payload is too large"), { code: "INVALID_PAYLOAD" });
  }
  if (collectionName === "recruitmentAttachments" && !internal) {
    throw Object.assign(new Error("Attachment metadata can only be created by secure upload"), { code: "INVALID_PAYLOAD" });
  }
  const allowedFields = WRITABLE_FIELDS[collectionName];
  const internalFields = internal ? INTERNAL_WRITABLE_FIELDS[collectionName] : null;
  for (const field of Object.keys(payload)) {
    if (TEST_METADATA_FIELDS.has(field)) continue;
    if (field === "id" || field === "createdAt" || field === "updatedAt" ||
        (!internal && field === "createdByUid") ||
        !(allowedFields?.has(field) || internalFields?.has(field))) {
      throw Object.assign(new Error(`Recruitment field is not allowed: ${field}`), { code: "INVALID_FIELD" });
    }
  }
  return { ...payload, ...testMetadata };
};

export const validateDocumentId = (id) => {
  if (typeof id !== "string" || !id.trim() || id.length > 128 || id.includes("/")) {
    throw Object.assign(new Error("Invalid recruitment record ID"), { code: "INVALID_ID" });
  }
  return id;
};

const getRelatedDocument = async (database, collectionName, id) => {
  if (!id) return null;
  validateDocumentId(id);
  const snapshot = await database.collection(collectionName).doc(id).get();
  if (!snapshot.exists) {
    throw Object.assign(new Error(`${collectionName} record was not found`), { code: "INVALID_RELATION" });
  }
  return { id: snapshot.id, ...snapshot.data() };
};

// Email intake and AI matching use only "Open" jobs, so any other spelling would silently
// stop matching; a job is either Open or Closed.
export const JOB_STATUSES = ["Open", "Closed"];

const validateRelationships = async (database, collectionName, data) => {
  if (collectionName === "recruitmentJobs") {
    if (data.status !== undefined && data.status !== null && !JOB_STATUSES.includes(data.status)) {
      throw Object.assign(new Error(`Job status must be one of: ${JOB_STATUSES.join(", ")}`), { code: "INVALID_PAYLOAD" });
    }
    return;
  }
  if (collectionName === "recruitmentCandidates") {
    const resume = data.resumeId
      ? await getRelatedDocument(database, "recruitmentResumes", data.resumeId)
      : null;
    if (resume && resume.candidateId !== data.id) {
      throw Object.assign(new Error("Resume must belong to this candidate"), { code: "INVALID_RELATION" });
    }
    return;
  }

  if (collectionName === "recruitmentApplications") {
    if (!data.candidateId || !data.jobId) {
      throw Object.assign(new Error("Applications require a candidate and a job"), { code: "INVALID_PAYLOAD" });
    }
    await Promise.all([
      getRelatedDocument(database, "recruitmentCandidates", data.candidateId),
      getRelatedDocument(database, "recruitmentJobs", data.jobId),
    ]);
    return;
  }

  if (collectionName === "recruitmentResumes") {
    if (!["file_upload", "synthetic_text_fixture"].includes(data.sourceType)) {
      throw Object.assign(new Error("Resume source type is invalid"), { code: "INVALID_PAYLOAD" });
    }
    if (!["uploaded", "not_uploaded"].includes(data.fileStatus)) {
      throw Object.assign(new Error("Resume file status is invalid"), { code: "INVALID_PAYLOAD" });
    }
    if (data.sourceType === "synthetic_text_fixture" && data.fileStatus !== "not_uploaded") {
      throw Object.assign(new Error("Synthetic resume fixtures cannot be marked as uploaded"), { code: "INVALID_PAYLOAD" });
    }
    const [candidate, application, job, attachment] = await Promise.all([
      getRelatedDocument(database, "recruitmentCandidates", data.candidateId),
      getRelatedDocument(database, "recruitmentApplications", data.applicationId),
      getRelatedDocument(database, "recruitmentJobs", data.jobId),
      getRelatedDocument(database, "recruitmentAttachments", data.attachmentId),
    ]);
    if (application && (
      (data.candidateId && application.candidateId !== data.candidateId) ||
      (data.jobId && application.jobId !== data.jobId)
    )) {
      throw Object.assign(new Error("Resume application must match its candidate and job"), { code: "INVALID_RELATION" });
    }
    if (job && application && application.jobId !== job.id) {
      throw Object.assign(new Error("Resume job must match its application"), { code: "INVALID_RELATION" });
    }
    if (candidate && application && application.candidateId !== candidate.id) {
      throw Object.assign(new Error("Resume candidate must match its application"), { code: "INVALID_RELATION" });
    }
    if (attachment && attachment.candidateId && data.candidateId !== attachment.candidateId) {
      throw Object.assign(new Error("Resume attachment must match its candidate"), { code: "INVALID_RELATION" });
    }
    if (data.fileStatus === "uploaded" && !attachment) {
      throw Object.assign(new Error("Uploaded resumes require a verified attachment"), { code: "INVALID_PAYLOAD" });
    }
    if (data.fileStatus === "not_uploaded" && attachment) {
      throw Object.assign(new Error("Text-only resumes cannot reference an uploaded attachment"), { code: "INVALID_PAYLOAD" });
    }
    // A CV whose text could not be read is stored with empty text and says why.
    const unreadable = ["no_text", "unsupported", "failed"].includes(data.extractionStatus);
    if (
      typeof data.extractedText !== "string" ||
      (!data.extractedText.trim() && !unreadable) ||
      data.extractedText.length > 200_000
    ) {
      throw Object.assign(new Error("Resume extracted text must be non-empty and no longer than 200,000 characters"), { code: "INVALID_PAYLOAD" });
    }
    return;
  }

  if (collectionName === "recruitmentAiResults") {
    const [candidate, job, application, resume] = await Promise.all([
      getRelatedDocument(database, "recruitmentCandidates", data.candidateId),
      getRelatedDocument(database, "recruitmentJobs", data.jobId),
      getRelatedDocument(database, "recruitmentApplications", data.applicationId),
      getRelatedDocument(database, "recruitmentResumes", data.resumeId),
    ]);
    if (application && (
      (candidate && application.candidateId !== candidate.id) ||
      (job && application.jobId !== job.id) ||
      (data.candidateId && application.candidateId !== data.candidateId) ||
      (data.jobId && application.jobId !== data.jobId)
    )) {
      throw Object.assign(new Error("Screening application must match its candidate and job"), { code: "INVALID_RELATION" });
    }
    if (resume && (
      (data.candidateId && resume.candidateId !== data.candidateId) ||
      (data.applicationId && resume.applicationId !== data.applicationId)
    )) {
      throw Object.assign(new Error("Screening resume must match its candidate and application"), { code: "INVALID_RELATION" });
    }
    return;
  }

  if (collectionName === "recruitmentConversations") {
    if (!data.candidateId) {
      throw Object.assign(new Error("Conversations require a candidate"), { code: "INVALID_PAYLOAD" });
    }
    await getRelatedDocument(database, "recruitmentCandidates", data.candidateId);
    if (!data.id) {
      const existing = await database.collection("recruitmentConversations")
        .where("candidateId", "==", data.candidateId)
        .limit(1)
        .get();
      if (existing.docs.length) {
        throw Object.assign(new Error("This candidate already has a conversation"), { code: "DUPLICATE_RECORD" });
      }
    }
    return;
  }

  if (collectionName === "recruitmentMessages") {
    if (!data.conversationId || !data.candidateId) {
      throw Object.assign(new Error("Messages require a conversation and candidate"), { code: "INVALID_PAYLOAD" });
    }
    const [conversation, candidate] = await Promise.all([
      getRelatedDocument(database, "recruitmentConversations", data.conversationId),
      getRelatedDocument(database, "recruitmentCandidates", data.candidateId),
    ]);
    if (conversation.candidateId !== candidate.id) {
      throw Object.assign(new Error("Message conversation must belong to its candidate"), { code: "INVALID_RELATION" });
    }
    return;
  }

  if (collectionName === "recruitmentBulkSendRecipients") {
    if (!data.sendId) {
      throw Object.assign(new Error("Send history recipients require a campaign"), { code: "INVALID_PAYLOAD" });
    }
    await getRelatedDocument(database, "recruitmentBulkSends", data.sendId);
    return;
  }

  if (collectionName === "recruitmentInterviews") {
    const badInterview = (message) => { throw Object.assign(new Error(message), { code: "INVALID_PAYLOAD" }); };
    if (data.status !== undefined && data.status !== null && !INTERVIEW_STATUSES.includes(data.status)) {
      badInterview(`Interview status must be one of: ${INTERVIEW_STATUSES.join(", ")}`);
    }
    if (data.mode !== undefined && data.mode !== null && !INTERVIEW_MODES.includes(data.mode)) {
      badInterview(`Interview mode must be one of: ${INTERVIEW_MODES.join(", ")}`);
    }
    if (data.durationMinutes !== undefined && data.durationMinutes !== null &&
        !(Number.isInteger(data.durationMinutes) && data.durationMinutes >= 5 && data.durationMinutes <= 480)) {
      badInterview("Interview duration must be between 5 and 480 minutes");
    }
    if (data.location !== undefined && data.location !== null && (typeof data.location !== "string" || data.location.length > 500)) {
      badInterview("Interview location must be text up to 500 characters");
    }
    if (data.platform !== undefined && data.platform !== null && typeof data.platform !== "string") {
      badInterview("Interview platform must be text");
    }
    if (data.instructions !== undefined && data.instructions !== null && (typeof data.instructions !== "string" || data.instructions.length > 2000)) {
      badInterview("Interview instructions must be text up to 2,000 characters");
    }
    const [candidate, job, application] = await Promise.all([
      getRelatedDocument(database, "recruitmentCandidates", data.candidateId),
      getRelatedDocument(database, "recruitmentJobs", data.jobId),
      getRelatedDocument(database, "recruitmentApplications", data.applicationId),
    ]);
    if (application && (
      (candidate && application.candidateId !== candidate.id) ||
      (job && application.jobId !== job.id)
    )) {
      throw Object.assign(new Error("Interview application must match its candidate and job"), { code: "INVALID_RELATION" });
    }
  }
};

export const createRecruitmentFirestoreService = ({
  database,
  bucket,
}) => {
  const now = () => new Date().toISOString();

  const list = async (table, options = {}) => {
    const collectionName = normalizeRecruitmentCollection(table);
    const limit = Math.min(Math.max(Number(options.limit) || 500, 1), 1000);
    let query = database.collection(collectionName).limit(limit);

    if (options.status) query = query.where("status", "==", options.status);
    if (options.jobId) query = query.where("jobId", "==", options.jobId);
    if (options.candidateId) query = query.where("candidateId", "==", options.candidateId);
    if (options.providerMessageId) query = query.where("providerMessageId", "==", options.providerMessageId);
    if (options.email) query = query.where("email", "==", String(options.email).trim().toLowerCase());
    if (options.attachmentId) query = query.where("attachmentId", "==", options.attachmentId);
    if (options.applicationId) query = query.where("applicationId", "==", options.applicationId);

    const snapshot = await query.get();
    let rows = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    const search = String(options.search || "").trim().toLowerCase();
    if (search) {
      rows = rows.filter((row) =>
        Object.values(row).some((value) =>
          typeof value === "string" && value.toLowerCase().includes(search),
        ),
      );
    }
    rows.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    return rows;
  };

  const get = async (table, id) => {
    const collectionName = normalizeRecruitmentCollection(table);
    validateDocumentId(id);
    const snapshot = await database.collection(collectionName).doc(id).get();
    if (!snapshot.exists) {
      throw Object.assign(new Error("Recruitment record was not found"), { code: "NOT_FOUND" });
    }
    return { id: snapshot.id, ...snapshot.data() };
  };

  // One conversation per candidate: an existing one (any id) is reused; otherwise it is created
  // under a fixed id inside a transaction, so parallel first messages cannot create two.
  const conversationForCandidate = async (candidateId) => {
    await getRelatedDocument(database, "recruitmentCandidates", candidateId);
    const existing = await database.collection("recruitmentConversations").where("candidateId", "==", candidateId).limit(1).get();
    if (existing.docs.length) return existing.docs[0].id;
    const ref = database.collection("recruitmentConversations").doc(`candidate_${candidateId}`);
    await database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (snapshot.exists) return;
      const timestamp = now();
      transaction.set(ref, { candidateId, createdAt: timestamp, updatedAt: timestamp });
    });
    return ref.id;
  };

  const create = async (table, payload, options = {}) => {
    const collectionName = normalizeRecruitmentCollection(table);
    if (collectionName === "recruitmentEmailReplies" && !options.internal) {
      // Received emails only ever come from mailbox intake.
      throw Object.assign(new Error("Received emails can only be created by mailbox intake"), { code: "INVALID_PAYLOAD" });
    }
    const cleanPayload = validatePayload(collectionName, payload, options);
    if (collectionName === "recruitmentMessages" && !cleanPayload.conversationId && cleanPayload.candidateId) {
      // The candidate page sends the candidate only: use their conversation, creating it once.
      cleanPayload.conversationId = await conversationForCandidate(cleanPayload.candidateId);
    }
    await validateRelationships(database, collectionName, cleanPayload);
    if (collectionName === "recruitmentInterviews") {
      // The chosen platform and its link must fit; the platform only applies to Online interviews.
      assertInterviewMeeting(cleanPayload);
      if (cleanPayload.mode !== "Online" && cleanPayload.platform) cleanPayload.platform = null;
      const scheduledAt = cleanPayload.scheduledAt || cleanPayload.interview_date;
      const parsedDate = Date.parse(scheduledAt);
      if (!cleanPayload.title?.trim() || !Number.isFinite(parsedDate)) {
        throw Object.assign(new Error("Interview title and a valid date and time are required"), { code: "INVALID_PAYLOAD" });
      }
      cleanPayload.title = cleanPayload.title.trim();
      cleanPayload.scheduledAt = new Date(parsedDate).toISOString();
      cleanPayload.interview_date = cleanPayload.scheduledAt;
    }
    if (collectionName === "recruitmentMessages" && cleanPayload.sender &&
        cleanPayload.sender !== "HR" && !options.internal) {
      throw Object.assign(new Error("Message sender must be the authenticated HR user"), { code: "INVALID_FIELD" });
    }
    const timestamp = now();
    const testMetadata = extractRecruitmentTestMetadata(cleanPayload);
    const candidateEmail = String(cleanPayload.email || "").trim().toLowerCase();
    let uniqueKey = null;

    if (collectionName === "recruitmentCandidates" && !options.internal && String(cleanPayload.name || "").trim()) {
      // Added by HR on the Candidates page: the name was typed by HR.
      Object.assign(cleanPayload, {
        name: String(cleanPayload.name).replace(/\s+/g, " ").trim().slice(0, 120),
        nameSource: "hr_verified",
        nameConfidence: "verified",
        nameReview: null,
        nameVerifiedAt: timestamp,
      });
    }
    if (candidateEmail && collectionName === "recruitmentCandidates" && !options.internal && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidateEmail)) {
      // QA finding B-003: HR could save a candidate whose email was not an email address (for example "bad").
      const error = new Error("Enter a valid candidate email address");
      error.code = "INVALID_PAYLOAD";
      throw error;
    }
    if (candidateEmail && collectionName === "recruitmentCandidates") {
      const existing = await database.collection(collectionName).get();
      if (existing.docs.some((doc) => String(doc.data().email || "").trim().toLowerCase() === candidateEmail)) {
        const error = new Error("A candidate with this email already exists");
        error.code = "DUPLICATE_RECORD";
        throw error;
      }
      cleanPayload.email = candidateEmail;
      uniqueKey = `candidate-email:${candidateEmail}`;
    }

    if (collectionName === "recruitmentJobs" && !String(cleanPayload.title ?? "").trim()) {
      // QA finding B-001: a job with no title used to be saved, leaving a blank row in the jobs list.
      const error = new Error("A job needs a title");
      error.code = "INVALID_PAYLOAD";
      throw error;
    }
    if (collectionName === "recruitmentJobs" && cleanPayload.department !== undefined) {
      // A job's department must be one HR has listed in Settings > Departments (checked here, not only on screen).
      const department = await resolveJobDepartment(database, cleanPayload.department);
      if (department === undefined) delete cleanPayload.department;
      else cleanPayload.department = department;
    }
    if (collectionName === "recruitmentJobs" && cleanPayload.title) {
      cleanPayload.title = String(cleanPayload.title).trim();
      const existing = await database.collection(collectionName).get();
      if (existing.docs.some((doc) =>
        String(doc.data().title || "").trim().toLowerCase() === cleanPayload.title.toLowerCase(),
      )) {
        const error = new Error("A job with this title already exists");
        error.code = "DUPLICATE_RECORD";
        throw error;
      }
      cleanPayload.normalizedTitle = cleanPayload.title.toLowerCase();
      uniqueKey = `job-title:${cleanPayload.normalizedTitle}`;
    }

    if (collectionName === "recruitmentApplications") {
      const existing = await database.collection(collectionName)
        .where("candidateId", "==", cleanPayload.candidateId)
        .limit(1)
        .get();
      if (existing.docs.some((doc) => doc.data().jobId === cleanPayload.jobId)) {
        const error = new Error("This candidate application already exists");
        error.code = "DUPLICATE_RECORD";
        throw error;
      }
      uniqueKey = `application:${cleanPayload.candidateId}:${cleanPayload.jobId}`;
    }
    if (collectionName === "recruitmentInterviews") {
      if (cleanPayload.candidateId) {
        uniqueKey = `interview:${cleanPayload.candidateId}:${cleanPayload.scheduledAt}`;
      }
    }
    // One inbox record per provider message, enforced in the same transaction as the write,
    // so concurrent pollers (even in separate backend instances) cannot both store it. The
    // reservation is kept if the record is later deleted, so a removed message is not
    // re-imported by the next poll.
    if (collectionName === "recruitmentEmailReplies" && cleanPayload.providerMessageId) {
      const mailboxId = String(cleanPayload.mailboxId || "").trim();
      uniqueKey = mailboxId
        ? `email-message:${mailboxId}:${String(cleanPayload.providerMessageId).trim()}`
        : `email-message:${String(cleanPayload.providerMessageId).trim()}`;
    }

    const ref = database.collection(collectionName).doc();
    const uniqueRef = uniqueKey
      ? database.collection("recruitmentUniqueKeys").doc(createHash("sha256").update(uniqueKey).digest("hex"))
      : null;
    const interviewNotificationRef = collectionName === "recruitmentInterviews"
      ? database.collection("recruitmentNotifications").doc()
      : null;
    // Every new application (email intake or manual) gets exactly one Hiring Alert, written in
    // the same transaction as the application so it can neither be missed nor duplicated.
    // The Hiring Alerts page and the main HRMS Notifications both read this collection.
    const applicationNotificationRef = collectionName === "recruitmentApplications"
      ? database.collection("recruitmentNotifications").doc()
      : null;
    let applicationNotificationText = null;
    const data = {
      ...cleanPayload,
      createdAt: cleanPayload.createdAt || timestamp,
      updatedAt: timestamp,
    };
    if (collectionName === "recruitmentApplications") {
      const status = displayStatus(cleanPayload.status);
      if (!APPLICATION_STATUSES.includes(status)) throw unknownStatus();
      data.status = status;
      // HR may create an application with a decision already made.
      if (options.user && status !== "Pending") Object.assign(data, decisionRecord([], "Pending", status, timestamp, options.user));
    }
    if (collectionName === "recruitmentApplications" && cleanPayload.candidateId && cleanPayload.jobId) {
        const [candidate, job] = await Promise.all([
          database.collection("recruitmentCandidates").doc(cleanPayload.candidateId).get(),
          database.collection("recruitmentJobs").doc(cleanPayload.jobId).get(),
        ]);
      if (!candidate.exists || !job.exists) {
        const error = new Error("Application candidate and job must exist");
        error.code = "INVALID_RELATION";
        throw error;
      }
      const candidateData = candidate.data() || {};
      const candidateName = String(candidateData.name || candidateData.email || "A candidate").slice(0, 200);
      const jobTitle = String(job.data()?.title || "a job").slice(0, 200);
      const via = String(cleanPayload.source || "").toLowerCase() === "email" ? " via email" : "";
      applicationNotificationText = `${candidateName} applied for ${jobTitle}${via}`;
    }

    await database.runTransaction(async (transaction) => {
      if (uniqueRef) {
        const reserved = await transaction.get(uniqueRef);
        if (reserved.exists) {
          const error = new Error("This recruitment record already exists");
          error.code = "DUPLICATE_RECORD";
          throw error;
        }
        transaction.set(uniqueRef, { collection: collectionName, recordId: ref.id, createdAt: timestamp, ...testMetadata });
      }
      transaction.set(ref, data);
      if (interviewNotificationRef) {
        transaction.set(interviewNotificationRef, {
          type: "interview_scheduled",
          category: "Recruitment",
          title: "Interview scheduled",
          message: cleanPayload.title,
          entityId: ref.id,
          interviewId: ref.id,
          candidateId: cleanPayload.candidateId || null,
          jobId: cleanPayload.jobId || null,
          isRead: false,
          createdAt: timestamp,
          updatedAt: timestamp,
          ...testMetadata,
        });
      }
      if (applicationNotificationRef) {
        transaction.set(applicationNotificationRef, {
          type: "new_application",
          category: "application",
          title: "New application received",
          message: applicationNotificationText || "A new application was received",
          entityId: ref.id,
          applicationId: ref.id,
          candidateId: cleanPayload.candidateId || null,
          jobId: cleanPayload.jobId || null,
          isRead: false,
          is_read: false,
          createdAt: timestamp,
          updatedAt: timestamp,
          ...testMetadata,
        });
      }
    });
    return { id: ref.id, ...data };
  };

  const update = async (table, id, payload, options = {}) => {
    const collectionName = normalizeRecruitmentCollection(table);
    validateDocumentId(id);
    const cleanPayload = validatePayload(collectionName, payload, options);
    if (collectionName === "recruitmentAttachments") {
      throw Object.assign(new Error("Attachment metadata cannot be edited"), { code: "INVALID_PAYLOAD" });
    }
    const ref = database.collection(collectionName).doc(id);
    const snapshot = await ref.get();
    if (!snapshot.exists) throw Object.assign(new Error("Recruitment record was not found"), { code: "NOT_FOUND" });
    await validateRelationships(database, collectionName, {
      ...snapshot.data(),
      ...cleanPayload,
      id,
    });
    if (collectionName === "recruitmentJobs" && cleanPayload.department !== undefined) {
      const department = await resolveJobDepartment(database, cleanPayload.department, snapshot.data().department);
      if (department === undefined) delete cleanPayload.department;
      else cleanPayload.department = department;
    }
    if (collectionName === "recruitmentInterviews") {
      const interview = { ...snapshot.data(), ...cleanPayload };
      // Older interviews may hold any text as their link: it is only checked when HR changes the
      // platform, the mode or the link itself.
      if (["platform", "mode", "location"].some((field) => cleanPayload[field] !== undefined)) {
        assertInterviewMeeting(interview);
        if (interview.mode !== "Online" && interview.platform) cleanPayload.platform = null;
      }
      const scheduledAt = interview.scheduledAt || interview.interview_date;
      const parsedDate = Date.parse(scheduledAt);
      if (!interview.title?.trim() || !Number.isFinite(parsedDate)) {
        throw Object.assign(new Error("Interview title and a valid date and time are required"), { code: "INVALID_PAYLOAD" });
      }
      cleanPayload.scheduledAt = new Date(parsedDate).toISOString();
      cleanPayload.interview_date = cleanPayload.scheduledAt;
      const current = snapshot.data();
      const testMetadata = current.isTestData === true && current.seedBatchId === TEST_BATCH_ID
        ? { isTestData: true, seedBatchId: TEST_BATCH_ID }
        : {};
      const oldUniqueKey = current.candidateId && current.status !== "Cancelled"
        ? `interview:${current.candidateId}:${current.scheduledAt || current.interview_date}`
        : null;
      const newUniqueKey = interview.candidateId && interview.status !== "Cancelled"
        ? `interview:${interview.candidateId}:${cleanPayload.scheduledAt}`
        : null;
      const uniqueRef = (key) => key
        ? database.collection("recruitmentUniqueKeys").doc(createHash("sha256").update(key).digest("hex"))
        : null;
      const oldReservation = uniqueRef(oldUniqueKey);
      const newReservation = uniqueRef(newUniqueKey);
      const timestamp = now();
      cleanPayload.updatedAt = timestamp;
      await database.runTransaction(async (transaction) => {
        const newSnapshot = newReservation ? await transaction.get(newReservation) : null;
        if (newSnapshot?.exists && newSnapshot.data().recordId !== id) {
          throw Object.assign(new Error("This candidate already has an interview at that time"), { code: "DUPLICATE_RECORD" });
        }
        let oldSnapshot = null;
        if (oldReservation && oldUniqueKey !== newUniqueKey) {
          oldSnapshot = await transaction.get(oldReservation);
        }
        // An invitation already sent describes the old details once the time, mode, place,
        // duration or instructions change: mark it outdated so HR resends the current one.
        const latest = (await transaction.get(ref)).data() || {};
        const sentInvitation = ["Sent", "Simulated"].includes(latest.invitation?.status);
        const detailsChanged = ["scheduledAt", "mode", "platform", "location", "durationMinutes", "instructions", "candidateId"]
          .some((field) => cleanPayload[field] !== undefined && cleanPayload[field] !== latest[field]);
        const write = sentInvitation && detailsChanged && cleanPayload.status !== "Cancelled"
          ? { ...cleanPayload, invitation: { outdated: true, outdatedAt: timestamp } }
          : { ...cleanPayload };
        // A new time is a reschedule: the interview is marked Rescheduled (unless HR set a
        // status) and its reminder schedule version moves on, so earlier reminders are void.
        const timeChanged = cleanPayload.scheduledAt !== undefined && latest.scheduledAt && cleanPayload.scheduledAt !== latest.scheduledAt;
        if (timeChanged) {
          write.reminderVersion = (Number(latest.reminderVersion) || 1) + 1;
          if (payload.status === undefined && ACTIVE_INTERVIEW_STATUSES.includes(latest.status || "Scheduled")) write.status = "Rescheduled";
        }
        // Earlier times and links are kept, and HR is told about a move or a cancellation.
        const linkChanged = (cleanPayload.location !== undefined && cleanPayload.location !== latest.location) ||
          (cleanPayload.platform !== undefined && cleanPayload.platform !== (latest.platform ?? null));
        const cancelled = cleanPayload.status === "Cancelled" && latest.status !== "Cancelled";
        if (timeChanged || linkChanged || cancelled) {
          write.history = [...(latest.history || []), {
            at: timestamp,
            by: options.user?.name || null,
            change: cancelled ? "Cancelled" : timeChanged ? "Rescheduled" : "Details changed",
            scheduledAt: latest.scheduledAt || null,
            location: latest.location || null,
            status: latest.status || "Scheduled",
          }].slice(-30);
        }
        transaction.set(ref, write, { merge: true });
        if (timeChanged || cancelled) {
          transaction.set(database.collection("recruitmentNotifications").doc(), {
            type: cancelled ? "interview_cancelled" : "interview_rescheduled",
            category: "Recruitment",
            title: cancelled ? "Interview cancelled" : "Interview rescheduled",
            message: String(write.title || latest.title || "Interview").slice(0, 200),
            entityId: id, interviewId: id, candidateId: latest.candidateId || null, jobId: latest.jobId || null,
            isRead: false, createdAt: timestamp, updatedAt: timestamp, ...testMetadata,
          });
        }
        if (newReservation) {
          transaction.set(newReservation, {
            collection: collectionName,
            recordId: id,
            createdAt: timestamp,
            ...testMetadata,
          });
        }
        if (oldSnapshot?.exists && oldSnapshot.data().recordId === id) {
          transaction.delete(oldReservation);
        }
      });
      const updated = await ref.get();
      return { id: updated.id, ...updated.data() };
    }
    if (collectionName === "recruitmentCandidates" && !options.internal && cleanPayload.name !== undefined) {
      // A name typed or confirmed by HR is the verified name; automatic extraction never
      // overwrites it.
      const name = String(cleanPayload.name || "").replace(/\s+/g, " ").trim();
      if (!name || name.length > 120) {
        throw Object.assign(new Error("Enter the candidate's full name (up to 120 characters)"), { code: "INVALID_PAYLOAD" });
      }
      Object.assign(cleanPayload, {
        name,
        nameSource: "hr_verified",
        nameConfidence: "verified",
        nameReview: null,
        nameVerifiedBy: options.user?.name || options.user?.uid || "HR",
        nameVerifiedAt: now(),
      });
    }
    if (collectionName === "recruitmentCandidates" || collectionName === "recruitmentJobs") {
      const current = snapshot.data();
      const testMetadata = current.isTestData === true && current.seedBatchId === TEST_BATCH_ID
        ? { isTestData: true, seedBatchId: TEST_BATCH_ID }
        : {};
      const candidate = collectionName === "recruitmentCandidates";
      if (candidate && cleanPayload.email !== undefined) {
        cleanPayload.email = String(cleanPayload.email).trim().toLowerCase();
      }
      if (!candidate && cleanPayload.title !== undefined) {
        cleanPayload.title = String(cleanPayload.title).trim();
        if (!cleanPayload.title) {
          throw Object.assign(new Error("Job title is required"), { code: "INVALID_PAYLOAD" });
        }
      }
      const currentValue = candidate
        ? String(current.email || "").trim().toLowerCase()
        : String(current.normalizedTitle || current.title || "").trim().toLowerCase();
      const updatedValue = candidate
        ? String(cleanPayload.email ?? current.email ?? "").trim().toLowerCase()
        : String(cleanPayload.title ?? current.title ?? "").trim().toLowerCase();
      const oldUniqueKey = currentValue
        ? `${candidate ? "candidate-email" : "job-title"}:${currentValue}`
        : null;
      const newUniqueKey = updatedValue
        ? `${candidate ? "candidate-email" : "job-title"}:${updatedValue}`
        : null;
      if (!candidate && cleanPayload.title !== undefined) {
        cleanPayload.normalizedTitle = updatedValue;
      }
      if (updatedValue) {
        const existing = await database.collection(collectionName).get();
        const duplicate = existing.docs.some((doc) => {
          if (doc.id === id) return false;
          const value = candidate ? doc.data().email : doc.data().normalizedTitle || doc.data().title;
          return String(value || "").trim().toLowerCase() === updatedValue;
        });
        if (duplicate) {
          throw Object.assign(
            new Error(candidate ? "A candidate with this email already exists" : "A job with this title already exists"),
            { code: "DUPLICATE_RECORD" },
          );
        }
      }
      const oldReservation = oldUniqueKey
        ? database.collection("recruitmentUniqueKeys").doc(createHash("sha256").update(oldUniqueKey).digest("hex"))
        : null;
      const newReservation = newUniqueKey
        ? database.collection("recruitmentUniqueKeys").doc(createHash("sha256").update(newUniqueKey).digest("hex"))
        : null;
      const timestamp = now();
      cleanPayload.updatedAt = timestamp;
      await database.runTransaction(async (transaction) => {
        const newSnapshot = newReservation ? await transaction.get(newReservation) : null;
        if (newSnapshot?.exists && newSnapshot.data().recordId !== id) {
          throw Object.assign(new Error("This recruitment record already exists"), { code: "DUPLICATE_RECORD" });
        }
        let oldSnapshot = null;
        if (oldReservation && oldUniqueKey !== newUniqueKey) {
          oldSnapshot = await transaction.get(oldReservation);
        }
        transaction.set(ref, cleanPayload, { merge: true });
        if (newReservation) {
          transaction.set(newReservation, { collection: collectionName, recordId: id, createdAt: timestamp, ...testMetadata });
        }
        if (oldSnapshot?.exists && oldSnapshot.data().recordId === id) {
          transaction.delete(oldReservation);
        }
      });
      const updated = await ref.get();
      return { id: updated.id, ...updated.data() };
    }
    if (collectionName === "recruitmentApplications" && cleanPayload.status !== undefined) {
      // Only a signed-in HR user changes an application's status: AI analysis, scheduling and
      // background jobs have no user, so they cannot overwrite the decision.
      if (!options.user) throw Object.assign(new Error("Only HR can change an application status"), { code: "INVALID_PAYLOAD" });
      // A genuine change into Shortlisted or Rejected records one automation event in the same
      // transaction as the status change (a transactional outbox). Saving the same status again
      // is not a change, so it records nothing. Each new transition into the status (e.g.
      // after the application was reopened) is a new event with its own id.
      const timestamp = now();
      cleanPayload.updatedAt = timestamp;
      await database.runTransaction(async (transaction) => {
        const current = (await transaction.get(ref)).data() || {};
        const from = displayStatus(current.status);
        const to = displayStatus(cleanPayload.status);
        const changed = from !== to;
        if (changed && !APPLICATION_STATUSES.includes(to)) throw unknownStatus();
        // HR saw an older status than the stored one: someone else decided meanwhile.
        if (changed && options.expectedStatus !== undefined && displayStatus(options.expectedStatus) !== from) {
          throw Object.assign(new Error(`This application's status was changed to ${from}${current.statusUpdatedBy ? ` by ${current.statusUpdatedBy}` : ""} in the meantime. Refresh and choose again.`), { code: "STATUS_CONFLICT" });
        }
        const eventType = changed ? STATUS_EVENTS[to.toLowerCase()] : null;
        const write = { ...cleanPayload };
        if (changed) Object.assign(write, { status: to }, decisionRecord(current.statusHistory, from, to, timestamp, options.user));
        else delete write.status;
        if (eventType) {
          const sequence = (Number(current.statusTransitionCount) || 0) + 1;
          write.statusTransitionCount = sequence;
          transaction.set(database.collection("recruitmentEvents").doc(`${id}_${eventType}_${sequence}`), {
            type: eventType,
            templateKind: eventType,
            applicationId: id,
            candidateId: current.candidateId || null,
            jobId: current.jobId || null,
            fromStatus: current.status || null,
            toStatus: to,
            status: "Pending",
            attempts: 0,
            createdAt: timestamp,
            updatedAt: timestamp,
            createdByUid: options.user?.uid || null,
          });
        }
        transaction.set(ref, write, { merge: true });
      });
      const updated = await ref.get();
      return { id: updated.id, ...updated.data() };
    }
    cleanPayload.updatedAt = now();
    await ref.set(cleanPayload, { merge: true });
    const updated = await ref.get();
    return { id: updated.id, ...updated.data() };
  };

  const remove = async (table, id) => {
    const collectionName = normalizeRecruitmentCollection(table);
    validateDocumentId(id);
    if (collectionName === "recruitmentAttachments") {
      throw Object.assign(new Error("Attachments must be removed using a secure storage operation"), { code: "INVALID_PAYLOAD" });
    }
    if (collectionName === "recruitmentEmailReplies") {
      throw Object.assign(new Error("Emails are moved to Trash and can be restored; they are never deleted"), { code: "INVALID_PAYLOAD" });
    }
    const ref = database.collection(collectionName).doc(id);
    const snapshot = await ref.get();
    if (!snapshot.exists) throw Object.assign(new Error("Recruitment record was not found"), { code: "NOT_FOUND" });
    const data = snapshot.data();
    const dependentCollections = {
      recruitmentCandidates: [
        ["recruitmentApplications", "candidateId"],
        ["recruitmentResumes", "candidateId"],
        ["recruitmentAiResults", "candidateId"],
        ["recruitmentConversations", "candidateId"],
        ["recruitmentMessages", "candidateId"],
        ["recruitmentInterviews", "candidateId"],
        ["recruitmentEmailReplies", "candidateId"],
      ],
      recruitmentJobs: [
        ["recruitmentApplications", "jobId"],
        ["recruitmentResumes", "jobId"],
        ["recruitmentAiResults", "jobId"],
        ["recruitmentInterviews", "jobId"],
      ],
      recruitmentResumes: [["recruitmentAiResults", "resumeId"]],
      recruitmentConversations: [["recruitmentMessages", "conversationId"]],
    }[collectionName] || [];
    for (const [dependentCollection, field] of dependentCollections) {
      const dependent = await database.collection(dependentCollection)
        .where(field, "==", id)
        .limit(1)
        .get();
      if (!dependent.empty && dependent.docs.length) {
        throw Object.assign(new Error(`Cannot delete this record while ${dependentCollection} still references it`), { code: "INVALID_RELATION" });
      }
    }
    const uniqueKey = collectionName === "recruitmentCandidates" && data.email
      ? `candidate-email:${String(data.email).trim().toLowerCase()}`
      : collectionName === "recruitmentJobs" && (data.normalizedTitle || data.title)
        ? `job-title:${String(data.normalizedTitle || data.title).trim().toLowerCase()}`
        : collectionName === "recruitmentApplications" && data.candidateId && data.jobId
          ? `application:${data.candidateId}:${data.jobId}`
          : collectionName === "recruitmentInterviews" && data.candidateId && data.status !== "Cancelled"
            ? `interview:${data.candidateId}:${data.scheduledAt || data.interview_date}`
            : null;
    if (uniqueKey) {
      const uniqueRef = database.collection("recruitmentUniqueKeys")
        .doc(createHash("sha256").update(uniqueKey).digest("hex"));
      await database.runTransaction(async (transaction) => {
        const reservation = await transaction.get(uniqueRef);
        if (reservation.exists && reservation.data().recordId === id) transaction.delete(uniqueRef);
        transaction.delete(ref);
      });
    } else {
      await ref.delete();
    }
    if (collectionName === "recruitmentApplications") {
      await ackQuestions.removeForApplication(id);
      await assessments.removeForApplication(id);
    }
    return { id };
  };

  const upload = async ({ fileName, base64, contentType, candidateId = null, applicationId = null, mailboxId = null, isTestData, seedBatchId }) => {
    if (!bucket) {
      throw Object.assign(new Error("File, name and Firebase Storage configuration are required"), { code: "CONFIG_REQUIRED" });
    }
    const testMetadata = extractRecruitmentTestMetadata({ isTestData, seedBatchId });
    const { bytes, extension, safeName } = await screenResumeUpload({ fileName, base64, contentType });
    if (candidateId) {
      validateDocumentId(candidateId);
      const candidate = await database.collection("recruitmentCandidates").doc(candidateId).get();
      if (!candidate.exists) {
        throw Object.assign(new Error("Resume candidate was not found"), { code: "INVALID_RELATION" });
      }
    }
    let application = null;
    if (applicationId) {
      validateDocumentId(applicationId);
      const snapshot = await database.collection("recruitmentApplications").doc(applicationId).get();
      if (!snapshot.exists || (candidateId && snapshot.data().candidateId !== candidateId)) {
        throw Object.assign(new Error("Resume application must belong to the candidate"), { code: "INVALID_RELATION" });
      }
      application = { id: snapshot.id, ...snapshot.data() };
    }
    const contentHash = createHash("sha256").update(bytes).digest("hex");
    if (candidateId) {
      // The same file sent again by the same candidate reuses the stored copy.
      const existing = await database.collection("recruitmentAttachments").where("candidateId", "==", candidateId).get();
      const duplicate = existing.docs.find((doc) => doc.data().contentHash === contentHash);
      if (duplicate) {
        const resumes = await database.collection("recruitmentResumes").where("attachmentId", "==", duplicate.id).limit(1).get();
        const resume = resumes.docs[0];
        if (resume) {
          if (application && !resume.data().applicationId) {
            await database.collection("recruitmentResumes").doc(resume.id)
              .set({ applicationId: application.id, jobId: application.jobId, updatedAt: now() }, { merge: true });
          }
          return { id: duplicate.id, ...duplicate.data(), resumeId: resume.id, extractedText: resume.data().extractedText || "", reused: true };
        }
      }
    }
    // A CV whose text cannot be read (scanned PDF, .doc) is still kept: HR enters the details.
    const { text: extractedText, status: extractionStatus } = await extractResumeTextSafely(bytes, extension);
    const storageCandidate = candidateId
      ? createHash("sha256").update(candidateId).digest("hex")
      : "unassigned";
    const path = `recruitment/${storageCandidate}/${Date.now()}-${safeName}`;
    const file = bucket.file(path);
    await file.save(bytes, {
      resumable: false,
      metadata: {
        contentType: contentType || "application/octet-stream",
        metadata: { candidateId: candidateId || "", ...testMetadata },
      },
    });
    const metadata = {
      fileName: safeName,
      storagePath: path,
      contentType: contentType || "application/octet-stream",
      size: bytes.length,
      extension,
      candidateId,
      ...(mailboxId ? { mailboxId } : {}),
      contentHash,
      ...testMetadata,
    };
    let record = null;
    let resume;
    try {
      record = await create("recruitmentAttachments", metadata, { internal: true });
      resume = await create("recruitmentResumes", {
        candidateId,
        ...(application ? { applicationId: application.id, jobId: application.jobId } : {}),
        sourceType: "file_upload",
        fileStatus: "uploaded",
        extractionStatus,
        extractedText,
        contentType: metadata.contentType,
        size: bytes.length,
        attachmentId: record.id,
        ...testMetadata,
      });
    } catch (error) {
      // Never leave an orphaned file (or attachment record) behind a failed save.
      try { if (record) await database.collection("recruitmentAttachments").doc(record.id).delete(); } catch { /* keep the original error */ }
      try { await file.delete?.({ ignoreNotFound: true }); } catch { /* keep the original error */ }
      throw error;
    }
    if (candidateId) {
      // The candidate's profile shows their newest CV.
      await database.collection("recruitmentCandidates").doc(candidateId)
        .set({ resumeId: resume.id, resumeAttachmentId: record.id, updatedAt: now() }, { merge: true });
    }
    return { ...record, resumeId: resume.id, extractedText, extractionStatus, extractionMessage: EXTRACTION_MESSAGES[extractionStatus], reused: false };
  };

  // Every CV stored for a candidate, newest first, with the job it was sent for.
  const candidateResumes = async (candidateId) => {
    validateDocumentId(candidateId);
    const [resumes, attachments, jobs] = await Promise.all([
      database.collection("recruitmentResumes").where("candidateId", "==", candidateId).get(),
      database.collection("recruitmentAttachments").where("candidateId", "==", candidateId).get(),
      database.collection("recruitmentJobs").get(),
    ]);
    const attachmentById = new Map(attachments.docs.map((doc) => [doc.id, doc.data()]));
    const jobTitle = new Map(jobs.docs.map((doc) => [doc.id, doc.data().title]));
    return resumes.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((resume) => resume.attachmentId && attachmentById.has(resume.attachmentId))
      .map((resume) => {
        const attachment = attachmentById.get(resume.attachmentId);
        return {
          resumeId: resume.id,
          attachmentId: resume.attachmentId,
          fileName: attachment.fileName,
          extension: attachment.extension,
          size: attachment.size || resume.size || 0,
          uploadedAt: resume.createdAt || attachment.createdAt || null,
          applicationId: resume.applicationId || null,
          jobId: resume.jobId || null,
          jobTitle: resume.jobId ? jobTitle.get(resume.jobId) || null : null,
          hasText: Boolean(String(resume.extractedText || "").trim()),
        };
      })
      .sort((a, b) => String(b.uploadedAt || "").localeCompare(String(a.uploadedAt || "")));
  };

  // A safe in-app preview: PDFs get a short-lived inline link; Word and text files are shown
  // as their extracted plain text, so nothing from the file is executed in the browser.
  const attachmentPreview = async (attachmentId) => {
    validateDocumentId(attachmentId);
    const snapshot = await database.collection("recruitmentAttachments").doc(attachmentId).get();
    if (!snapshot.exists) throw Object.assign(new Error("Attachment was not found"), { code: "NOT_FOUND" });
    const data = snapshot.data();
    const isPdf = String(data.extension || "").toLowerCase() === ".pdf";
    if (isPdf) {
      const link = await signedUrl(attachmentId, { mode: "preview" });
      return { fileName: data.fileName, kind: "pdf", url: link.url, expiresAt: link.expiresAt };
    }
    const resumes = await database.collection("recruitmentResumes").where("attachmentId", "==", attachmentId).limit(1).get();
    const text = String(resumes.docs[0]?.data().extractedText || "");
    return { fileName: data.fileName, kind: "text", text: text.slice(0, 100_000), truncated: text.length > 100_000 };
  };

  // mode "preview": PDFs open in the browser as application/pdf; any other type downloads.
  // mode "download": always a download. No mode keeps the original behaviour.
  const signedUrl = async (attachmentId, { mode } = {}) => {
    validateDocumentId(attachmentId);
    if (mode !== undefined && mode !== "preview" && mode !== "download") {
      throw Object.assign(new Error("Attachment mode must be preview or download"), { code: "INVALID_PAYLOAD" });
    }
    const ref = database.collection("recruitmentAttachments").doc(attachmentId);
    const snapshot = await ref.get();
    if (!snapshot.exists) throw Object.assign(new Error("Attachment was not found"), { code: "NOT_FOUND" });
    const data = snapshot.data();
    if (!bucket) throw Object.assign(new Error("Firebase Storage is not configured"), { code: "CONFIG_REQUIRED" });
    const options = { action: "read", expires: Date.now() + 15 * 60 * 1000 };
    let inline = false;
    if (mode) {
      const fileName = String(data.fileName || "attachment").replace(/[^\w.\- ]/g, "_").slice(0, 150);
      inline = mode === "preview" && String(data.extension || "").toLowerCase() === ".pdf";
      options.responseDisposition = `${inline ? "inline" : "attachment"}; filename="${fileName}"`;
      options.responseType = inline ? "application/pdf" : "application/octet-stream";
    }
    const [url] = await bucket.file(data.storagePath).getSignedUrl(options);
    return {
      url,
      expiresAt: new Date(options.expires).toISOString(),
      fileName: data.fileName,
      ...(mode ? { disposition: inline ? "inline" : "attachment" } : {}),
    };
  };

  const mailbox = createRecruitmentMailbox({ database, now });
  const templates = createRecruitmentTemplates({ database, now });
  // Department-wise acknowledgement questions and candidates' answers (see acknowledgementQuestions.js).
  const ackQuestions = createAcknowledgementQuestions({ database, bucket, now });
  const assessments = createAssessmentService({ database, bucket, now });

  // Server-only collections that the generic data API never exposes.
  const INTERNAL_COLLECTIONS = new Set([
    "recruitmentEvents",
    "recruitmentCampaigns",
    "recruitmentCampaignRecipients",
    "recruitmentReminders",
    "recruitmentScheduling",
    "mailboxSyncState",
    "emailOutbox",
  ]);

  // Active HR staff (for HR reminder emails). Names and addresses only.
  const activeHrStaff = async () => {
    const snapshot = await database.collection("employees").where("role", "==", "HR").get();
    return snapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((employee) => employee.status === "Active" && employee.email)
      .map((employee) => ({ id: employee.id, name: employee.name || "", email: String(employee.email).trim() }));
  };
  const rawCollection = (name) => {
    if (!INTERNAL_COLLECTIONS.has(name)) throw new Error(`Not an internal recruitment collection: ${name}`);
    return database.collection(name);
  };
  const rawTransaction = (work) => database.runTransaction(work);

  return {
    departmentNames: () => readDepartmentNames(database),
    list, get, create, update, remove, upload, signedUrl, candidateResumes, attachmentPreview, mailbox, templates, ackQuestions, assessments,
    rawCollection, rawTransaction, activeHrStaff,
  };
};

