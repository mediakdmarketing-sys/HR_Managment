import express from "express";
import authenticate from "../middleware/authMiddleware.js";
import {
  aiScreeningRateLimit,
  emailRateLimit,
  connectionTestRateLimit,
  syncRateLimit,
  createRateLimit,
} from "../middleware/rateLimitMiddleware.js";
import { readCvDetails } from "../utils/cvDetails.js";
import { sendRecruitmentMail, testSmtpConnection } from "../services/mailService.js";
import {
  extractRecruitmentTestMetadata,
  getRecruitmentStatus,
  normalizeRecruitmentCollection,
} from "../services/recruitmentService.js";
import { isSingleEmailAddress,
  checkGenericSettingsWrite,
  redactJsonResponses,
  redactSecrets,
  resolveMailTestConfig,
  scrubSecrets,
} from "../utils/mailSecurity.js";
import { recruitmentFirestore } from "../services/recruitmentFirebaseService.js";
import { createInterviewFor, interviewScheduler, syncRemindersSafely } from "../services/interviewScheduling.js";
import { APPLICATION_STATUSES, isActiveCandidate, isClosedStatus, statusOf } from "../utils/applicationStatus.js";
import { LEGACY_SENT, RECEIVED, SENT } from "../services/recruitmentMailbox.js";
import { AI_MESSAGES, aiChat, aiModel, cvReviewerProvider, describeAiError, isAiConfigured, PROVIDER_LABELS } from "../utils/cvReviewerClient.js";
import { aiSummaryModel, aiSummaryProvider } from "../utils/aiSummaryClient.js";
import { autoAnalysisEnabled } from "../config/localAiSettings.js";
import { PLACEHOLDERS, recruitmentTimezone, SAMPLE_VALUES } from "../services/recruitmentTemplates.js";
import {
  assembleQuestions, LIMITS as ACK_LIMITS, MESSAGE_PLACEHOLDERS, QUESTION_KINDS, renderAcknowledgement, validateCommon, validateSet, VOICE,
} from "../services/acknowledgementQuestions.js";
import { departmentOptions } from "../utils/departments.js";
import {
  buildRecruitmentScreeningMessages,
  parseRecruitmentScreeningResult,
} from "../utils/recruitmentScreening.js";
import {
  pollRecruitmentEmails,
  getEmailSyncStatus,
  testMailboxConnection,
  isRecruitmentEmailConfigured,
  getSavedEmailConfig,
  saveEmailConfig,
  retryNameHeldAcknowledgements,
  getRecruitmentMailConfig,
  getRecruitmentSmtpConfig,
  getMainSmtpConfig,
  loadSavedMailConfig,
  isRecruitmentSmtpConfigured,
  deliverRecruitmentEmail,
  sendApplicationAcknowledgement,
  sendInterviewInvitation,
  linkEmailToJob,
  processRecruitmentEvent,
  processPendingRecruitmentEvents,
  listCandidateNameReview,
  setWhatsappConsent,
} from "../services/recruitmentEmailService.js";
import { syncAllMailboxes, syncMailboxOnce, getMailboxSyncStatuses } from "../services/emailRoutingService.js";
import { allowedMailboxIdsForUser, canOpenMailbox } from "../services/mailboxService.js";
import {
  createCampaign, getCampaign, listCampaigns, listLegacySends, previewCampaign, publicPreview, retryCampaign,
} from "../services/recruitmentCampaignService.js";
import { whatsappStatus } from "../utils/whatsappProvider.js";
import { providerStatus, verifyProvider } from "../services/providerStatusService.js";
import { candidateCommunications, rankApplicantsForJob } from "../services/recruitmentRankingService.js";
import {
  assignCandidateToJob, candidateCvReview, listUnassignedCandidates, saveCandidateProfileReview, setUnassignedDecision,
} from "../services/recruitmentUnassignedService.js";
import { listReminders, retryReminder, syncAllUpcomingReminders } from "../services/recruitmentReminderService.js";
import {
  analyzeResumeWithJobMatching,
  processPendingAIAnalysis,
  getCandidateAIAnalysis,
  retryAIAnalysis,
  requestCandidateAnalysis,
} from "../services/recruitmentAIService.js";
import {
  getUnreadNotificationCount,
  markNotificationAsRead,
  markAllNotificationsAsRead,
} from "../services/recruitmentNotificationService.js";
import requirePermission from "../middleware/permissionMiddleware.js";
import { hasPermission } from "../utils/permissions.js";
import { INTERVIEW_PLATFORMS } from "../utils/interviewPlatform.js";
import { realMessagingAllowed } from "../utils/runtimeEnvironment.js";
import {
  activateSenderAccount, completeMicrosoftSignIn, listSenderAccounts, removeSenderAccount, saveSenderAccount, senderCredentials,
  startMicrosoftSignIn, testSenderAccount,
} from "../services/senderAccounts.js";

const router = express.Router();
// A bulk import reads one CV at a time, up to 100 in a batch.
const cvReadRateLimit = createRateLimit(120, "Too many CVs at once. Please wait a minute and try again.");
router.use(authenticate);
// Mailbox passwords and other secret-named fields are stripped from every JSON response.
router.use(redactJsonResponses);

// Hosted instances start with nothing in memory and several may run at once, so the saved
// mailbox and the chosen sending account are read before anything that sends or reports email.
// Pages that only report whether email is set up (status, provider status, reminder settings)
// must see the saved mailbox too, or a cold instance reports "not configured".
router.use(async (req, _res, next) => {
  if (req.method !== "GET" || /^\/(email|providers|status|communication|reminders)(\/|$)/.test(req.path)) {
    try {
      await loadSavedMailConfig();
    } catch (error) {
      console.error("[Email Config] Could not refresh the saved settings:", error.code || "error");
    }
  }
  next();
});

// Saved mailbox credentials, used to scrub them from any error text sent to the client.
const savedMailCredentials = () => {
  const imap = getRecruitmentMailConfig();
  const smtp = getRecruitmentSmtpConfig();
  return [
    { user: imap.user, password: imap.password },
    { user: smtp.user, password: smtp.password },
    { user: getMainSmtpConfig().user, password: getMainSmtpConfig().password },
    ...senderCredentials(),
  ];
};

const mailFailure = (res, error, fallbackMessage, extraCredentials = []) => {
  if (error.code === "MAIL_CREDENTIALS_REQUIRED" || error.code === "MAIL_HOST_NOT_ALLOWED") {
    return res.status(400).json({ success: false, code: error.code, message: error.message });
  }
  const message = scrubSecrets(error.message || fallbackMessage, [
    ...savedMailCredentials(),
    ...extraCredentials,
  ]);
  return res.status(502).json({ success: false, message });
};

// Mail settings records may only change through /email/settings; see checkGenericSettingsWrite.
const assertGenericWriteAllowed = async (table, { id = null, payload = null } = {}) => {
  const collectionName = normalizeRecruitmentCollection(table);
  if (collectionName !== "recruitmentSettings") return;
  const existing = id ? await recruitmentFirestore.get(collectionName, id) : null;
  const refusal = checkGenericSettingsWrite({ collectionName, id, existing, payload });
  if (refusal) throw refusal;
};

const configRequired = (res, message) =>
  res.status(503).json({ success: false, code: "CONFIG_REQUIRED", message });

const handleError = (res, error) => {
  if (error.code === "CONFIG_REQUIRED") return configRequired(res, error.message);
  // AI provider errors carry messages that are safe to show (see utils/groqClient.js).
  if (error.code === "AI_NOT_CONFIGURED") {
    return res.status(503).json({ success: false, code: error.code, message: AI_MESSAGES.AI_NOT_CONFIGURED });
  }
  if (error.code === "AI_NO_TEXT") return res.status(400).json({ success: false, code: error.code, message: error.message });
  if (AI_MESSAGES[error.code]) {
    return res.status(502).json({ success: false, code: error.code, message: describeAiError(error) });
  }
  if (error.code === "PROTECTED_SETTING") {
    return res.status(403).json({ success: false, code: error.code, message: error.message });
  }
  if (error.code === "MAIL_CREDENTIALS_REQUIRED" || error.code === "MAIL_HOST_NOT_ALLOWED") {
    return res.status(400).json({ success: false, code: error.code, message: error.message });
  }
  // Encryption key missing/malformed: a server configuration problem, nothing was stored.
  if (error.code === "CREDENTIALS_KEY_REQUIRED" || error.code === "CREDENTIALS_KEY_INVALID" ||
      error.code === "CREDENTIALS_KEY_STALE" || error.code === "CREDENTIALS_VERIFY_FAILED") {
    return res.status(503).json({ success: false, code: error.code, message: error.message });
  }
  if (error.code === "CREDENTIALS_UNREADABLE") {
    return res.status(409).json({ success: false, code: error.code, message: error.message });
  }
  if (error.code === "DUPLICATE_RECORD" || error.code === "STATUS_CONFLICT" || error.code === "INTERVIEW_EXISTS") {
    return res.status(409).json({ success: false, code: error.code, message: error.message });
  }
  if (error.code === "INVALID_COLLECTION" || error.code === "INVALID_ID" ||
      error.code === "INVALID_FIELD" || error.code === "INVALID_PAYLOAD" ||
      error.code === "INVALID_RELATION") {
    return res.status(400).json({ success: false, code: error.code, message: error.message });
  }
  // A PDF refused by the active-content / virus screening (400), or a scanner that did not answer (503).
  if (error.code === "FILE_REJECTED" || error.code === "SCAN_UNAVAILABLE") {
    return res.status(error.statusCode || 400).json({ success: false, code: error.code, message: error.message });
  }
  if (error.code?.startsWith("INVALID_FILE")) {
    return res.status(400).json({ success: false, code: error.code, message: error.message });
  }
  if (error.code === "NOT_FOUND") {
    return res.status(404).json({ success: false, code: error.code, message: error.message });
  }
  console.error("Recruitment operation failed:", error.message);
  return res.status(500).json({ success: false, message: "Recruitment operation failed" });
};

// `email` reflects the saved (decrypted) recruitment SMTP settings, not only SMTP_* env vars.
router.get("/status", (req, res) => res.json({
  success: true,
  data: {
    ...getRecruitmentStatus(),
    email: isRecruitmentSmtpConfigured(),
    groq: isAiConfigured(),
    aiProvider: PROVIDER_LABELS[cvReviewerProvider()] || null,
    aiModel: isAiConfigured() ? aiModel() : null,
    // Names and on/off only: keys never leave the server.
    cvReview: { configured: isAiConfigured(), provider: PROVIDER_LABELS[cvReviewerProvider()] || null, model: isAiConfigured() ? aiModel() : null },
    aiSummary: { configured: aiSummaryProvider() !== null, provider: PROVIDER_LABELS[aiSummaryProvider()] || null, model: aiSummaryModel() },
    aiAutomaticAnalysis: autoAnalysisEnabled(),
    timezone: recruitmentTimezone(),
  },
}));
router.get("/data/:table", async (req, res) => {
  try {
    res.json({ success: true, data: await recruitmentFirestore.list(req.params.table, req.query) });
  }
  catch (error) { handleError(res, error); }
});
router.post("/data/:table", async (req, res) => {
  try {
    await assertGenericWriteAllowed(req.params.table, { payload: req.body });
    const created = await recruitmentFirestore.create(req.params.table, req.body, { user: req.user });
    if (normalizeRecruitmentCollection(req.params.table) === "recruitmentInterviews") await syncRemindersSafely(created.id);
    res.status(201).json({ success: true, data: created });
  }
  catch (error) { handleError(res, error); }
});
router.patch("/data/:table/:id", async (req, res) => {
  try {
    await assertGenericWriteAllowed(req.params.table, { id: req.params.id, payload: req.body });
    const data = await recruitmentFirestore.update(req.params.table, req.params.id, req.body, { user: req.user });
    // A status change may have recorded a shortlist/rejection event (in the same transaction
    // as the change); send it now. Anything left Pending is picked up by the background sweep.
    let automation;
    // Interview changes (time, status, details) re-sync its reminders: a reschedule replaces
    // them; Completed, No-show and Cancelled cancel them.
    if (normalizeRecruitmentCollection(req.params.table) === "recruitmentInterviews") await syncRemindersSafely(req.params.id);
    if (normalizeRecruitmentCollection(req.params.table) === "recruitmentApplications" && req.body?.status !== undefined) {
      try {
        automation = await processPendingRecruitmentEvents({ applicationId: req.params.id });
      } catch (error) {
        console.error(`[Recruitment] Automation after status change failed: ${error.code || "error"}`);
      }
    }
    res.json({ success: true, data, ...(automation?.length ? { automation } : {}) });
  }
  catch (error) { handleError(res, error); }
});
// HR's decision on one application, saved by an explicit HR action. `expectedStatus` is what HR
// saw; if someone else has decided meanwhile, nothing is overwritten.
router.put("/applications/:id/status", async (req, res) => {
  try {
    const status = typeof req.body?.status === "string" ? req.body.status.trim() : "";
    if (!APPLICATION_STATUSES.includes(status)) {
      return res.status(400).json({ success: false, message: `Choose a status: ${APPLICATION_STATUSES.join(", ")}` });
    }
    const data = await recruitmentFirestore.update("recruitmentApplications", req.params.id, { status }, {
      user: req.user,
      ...(typeof req.body.expectedStatus === "string" ? { expectedStatus: req.body.expectedStatus } : {}),
    });
    let automation;
    try { automation = await processPendingRecruitmentEvents({ applicationId: req.params.id }); }
    catch (error) { console.error(`[Recruitment] Automation after status change failed: ${error.code || "error"}`); }
    res.json({ success: true, data, ...(automation?.length ? { automation } : {}) });
  } catch (error) { handleError(res, error); }
});
router.delete("/data/:table/:id", async (req, res) => {
  try {
    await assertGenericWriteAllowed(req.params.table, { id: req.params.id });
    res.json({ success: true, data: await recruitmentFirestore.remove(req.params.table, req.params.id) });
  }
  catch (error) { handleError(res, error); }
});
// Reads name, email and phone from a CV to fill in the form; the file is not kept.
router.post("/cv-details", cvReadRateLimit, async (req, res) => {
  try {
    res.json({ success: true, data: await readCvDetails(req.body) });
  } catch (error) { handleError(res, error); }
});
router.post("/upload", async (req, res) => {
  try {
    res.status(201).json({ success: true, data: await recruitmentFirestore.upload({
      fileName: req.body.fileName,
      base64: req.body.base64,
      contentType: req.body.contentType,
      candidateId: req.body.candidateId || null,
      applicationId: req.body.applicationId || null,
      isTestData: req.body.isTestData,
      seedBatchId: req.body.seedBatchId,
    }) });
  } catch (error) { handleError(res, error); }
});
router.get("/attachments/:id/url", async (req, res) => {
  try {
    await attachmentMailboxAccess(req, req.params.id);
    const mode = typeof req.query.mode === "string" ? req.query.mode : undefined;
    res.json({ success: true, data: await recruitmentFirestore.signedUrl(req.params.id, { mode }) });
  } catch (error) { handleError(res, error); }
});

// ---- Mailbox: Inbox / Sent / Trash with conversations ----
const MAIL_KINDS = new Set([RECEIVED, SENT, LEGACY_SENT]);
const EMAIL_SOURCES = new Set(["Indeed", "LinkedIn", "Direct Email", "Website", "Other/Unknown"]);
const mailKind = (kind) => {
  if (!MAIL_KINDS.has(kind)) throw Object.assign(new Error("Unknown mailbox"), { code: "INVALID_PAYLOAD" });
  return kind;
};
const queryText = (value) => (typeof value === "string" ? value : "");
const mailboxAccess = async (req, kind, id) => {
  const mailboxId = await recruitmentFirestore.mailbox.mailboxIdFor(kind, id);
  if (!canOpenMailbox(mailboxId, req.user)) {
    throw Object.assign(new Error("Mailbox not found"), { code: "NOT_FOUND", statusCode: 404 });
  }
  return mailboxId;
};
const attachmentMailboxAccess = async (req, attachmentId) => {
  const mailboxIds = await recruitmentFirestore.mailbox.mailboxIdsForAttachment(attachmentId);
  if (mailboxIds.length && !mailboxIds.some((mailboxId) => canOpenMailbox(mailboxId, req.user))) {
    throw Object.assign(new Error("Attachment not found"), { code: "NOT_FOUND", statusCode: 404 });
  }
};

router.get("/mail", async (req, res) => {
  try {
    const requestedMailbox = queryText(req.query.mailboxId);
    if (requestedMailbox && !canOpenMailbox(requestedMailbox, req.user)) {
      return res.status(404).json({ success: false, message: "Mailbox not found" });
    }
    const source = queryText(req.query.source);
    if (source && !EMAIL_SOURCES.has(source)) {
      return res.status(400).json({ success: false, message: "Unknown email source" });
    }
    const data = await recruitmentFirestore.mailbox.list({
      box: queryText(req.query.box) || "inbox",
      search: queryText(req.query.search),
      filter: queryText(req.query.filter) || "all",
      sort: queryText(req.query.sort) || "newest",
      mailboxId: requestedMailbox,
      source,
      allowedMailboxIds: allowedMailboxIdsForUser(req.user),
    });
    res.json({ success: true, data });
  } catch (error) { handleError(res, error); }
});
router.get("/mail/:kind/:id", async (req, res) => {
  try {
    const kind = mailKind(req.params.kind);
    await mailboxAccess(req, kind, req.params.id);
    res.json({ success: true, data: await recruitmentFirestore.mailbox.getConversation(kind, req.params.id) });
  } catch (error) { handleError(res, error); }
});
router.patch("/mail/:kind/:id/read", async (req, res) => {
  try {
    const kind = mailKind(req.params.kind);
    await mailboxAccess(req, kind, req.params.id);
    res.json({ success: true, data: await recruitmentFirestore.mailbox.setRead(kind, req.params.id, req.body?.isRead) });
  } catch (error) { handleError(res, error); }
});
router.post("/mail/:kind/:id/trash", async (req, res) => {
  try {
    const kind = mailKind(req.params.kind);
    await mailboxAccess(req, kind, req.params.id);
    res.json({ success: true, data: await recruitmentFirestore.mailbox.moveToTrash(kind, req.params.id, req.user) });
  } catch (error) { handleError(res, error); }
});
router.post("/mail/:kind/:id/restore", async (req, res) => {
  try {
    const kind = mailKind(req.params.kind);
    await mailboxAccess(req, kind, req.params.id);
    res.json({ success: true, data: await recruitmentFirestore.mailbox.restore(kind, req.params.id, req.user) });
  } catch (error) { handleError(res, error); }
});
router.post("/mail/:kind/:id/reply", emailRateLimit, async (req, res) => {
  try {
    const kind = mailKind(req.params.kind);
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (!body) return res.status(400).json({ success: false, message: "Reply message is required" });
    if (body.length > 20_000) return res.status(400).json({ success: false, message: "Reply message is too long" });
    const dryRun = req.body?.dryRun === true;
    const reply = await recruitmentFirestore.mailbox.prepareReply(kind, req.params.id);
    if (!canOpenMailbox(reply.mailboxId, req.user)) {
      return res.status(404).json({ success: false, message: "Mailbox not found" });
    }
    if (!dryRun && !isRecruitmentSmtpConfigured(reply.mailboxId)) return configRequired(res, "SMTP email delivery is not configured");
    const result = await deliverRecruitmentEmail({
      to: reply.toEmail,
      toName: reply.toName,
      candidateId: reply.candidateId,
      subject: reply.subject,
      text: body,
      user: req.user,
      dryRun,
      mailboxId: reply.mailboxId,
      thread: {
        threadId: reply.threadId,
        inReplyTo: reply.inReplyTo,
        references: reply.references,
        inReplyToEmailId: req.params.id,
        inReplyToKind: kind,
      },
    });
    if (result.status !== "Failed") await recruitmentFirestore.mailbox.markReplied(kind, req.params.id);
    if (result.status === "Failed") {
      return res.status(502).json({ success: false, message: result.reason || "Email provider delivery failed", data: result });
    }
    res.json({ success: true, data: result });
  } catch (error) { handleError(res, error); }
});
router.post("/ai/screen", aiScreeningRateLimit, async (req, res) => {
  let testMetadata;
  try { testMetadata = extractRecruitmentTestMetadata(req.body); }
  catch (error) { return handleError(res, error); }
  if (testMetadata.isTestData) {
    return configRequired(res, "Live AI screening is disabled for this development test batch");
  }
  if (!isAiConfigured()) return handleError(res, { code: "AI_NOT_CONFIGURED" });
  const resumeText = req.body.resumeText;
  const jobRole = req.body.jobRole ?? "";
  if (typeof resumeText !== "string" || !resumeText.trim() || resumeText.length > 200_000) {
    return res.status(400).json({ success: false, message: "Resume text must be a non-empty string up to 200,000 characters" });
  }
  if (typeof jobRole !== "string" || jobRole.length > 200) {
    return res.status(400).json({ success: false, message: "Job role must be a string up to 200 characters" });
  }
  try {
    const content = await aiChat({
      messages: buildRecruitmentScreeningMessages({ jobRole, resumeText }),
      maxTokens: 2000,
    });
    const result = parseRecruitmentScreeningResult(content);
    if (!result) return handleError(res, { code: "AI_INVALID_RESPONSE" });
    const saved = await recruitmentFirestore.create("recruitmentAiResults", {
      jobRole: jobRole.trim(),
      candidateId: req.body.candidateId || null,
      jobId: req.body.jobId || null,
      applicationId: req.body.applicationId || null,
      resumeId: req.body.resumeId || null,
      resumeText,
      result,
      score: result.score,
      recommendation: result.recommendation,
      screeningMode: "Provider",
      status: "Completed",
      model: aiModel(),
      analyzedAt: new Date().toISOString(),
    }, { internal: true });
    res.json({ success: true, data: { id: saved.id, ...result } });
  } catch (error) { handleError(res, error); }
});
const mailText = (value, max) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "").slice(0, max);

router.post("/messages/email", emailRateLimit, async (req, res) => {
  let testMetadata;
  try { testMetadata = extractRecruitmentTestMetadata(req.body); }
  catch (error) { return handleError(res, error); }
  if (!req.body.to || !req.body.subject) return res.status(400).json({ success: false, message: "Recipient and subject are required" });
  if (typeof req.body.to !== "string" || typeof req.body.subject !== "string") {
    return res.status(400).json({ success: false, message: "Recipient and subject must be text" });
  }
  if (!isSingleEmailAddress(req.body.to)) {
    return res.status(400).json({ success: false, message: "Enter one valid recipient email address. Use Bulk Send to email several candidates." });
  }
  const dryRun = req.query.dryRun === "true" || req.body.dryRun === true || Boolean(testMetadata.isTestData);
  if (!dryRun && !isRecruitmentSmtpConfigured()) return configRequired(res, "SMTP email delivery is not configured");
  try {
    const result = await deliverRecruitmentEmail({
      to: req.body.to.trim(),
      subject: mailText(req.body.subject, 300).replace(/[\r\n]+/g, " "),
      text: mailText(req.body.text || req.body.message, 20_000),
      user: req.user,
      dryRun,
      testMetadata,
    });
    if (result.status === "Simulated") {
      return res.json({ success: true, data: { delivered: false, dryRun: true, sendId: result.sendId } });
    }
    if (result.status === "Failed") return res.status(502).json({ success: false, message: result.reason || "Email provider delivery failed" });
    res.json({ success: true, data: { delivered: true } });
  } catch (error) { handleError(res, error); }
});
router.get("/data/:table/stream", async (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  let interval = null;
  let ended = false;
  const end = () => { ended = true; clearInterval(interval); res.end(); };
  req.on("close", () => { ended = true; clearInterval(interval); });

  const sendSnapshot = async () => {
    try {
      // The sign-in is checked before every send: a signed-out, disabled or demoted account
      // gets nothing more. If the check itself fails, nothing is sent this time.
      if (req.sessionStillValid) {
        let valid;
        try { valid = await req.sessionStillValid(); }
        catch (error) {
          if (error.code !== "auth/user-not-found") throw error;
          valid = false;
        }
        if (!valid) return end();
      }
      if (ended) return;
      const data = await recruitmentFirestore.list(req.params.table, { ...req.query, limit: 500 });
      // Streams bypass res.json(), so redact explicitly.
      res.write(`data: ${JSON.stringify(redactSecrets(data))}\n\n`);
    } catch (error) {
      console.error("Recruitment realtime update failed:", error.message);
      res.write(`event: error\ndata: ${JSON.stringify({ message: "Realtime recruitment data is unavailable" })}\n\n`);
    }
  };

  await sendSnapshot();
  if (!ended) interval = setInterval(sendSnapshot, 5000);
});

router.get("/data/:table/:id", async (req, res) => {
  try {
    res.json({
      success: true,
      data: await recruitmentFirestore.get(req.params.table, req.params.id),
    });
  } catch (error) { handleError(res, error); }
});

// Email Integration Routes
// Each mailbox's own status, limited to the mailboxes this user may open. The single "Email sync"
// summary on the settings page follows the main mailbox's own check, so it can never show a success
// that the mailbox itself did not have.
const LEGACY_SYNC_LABEL = { Synced: "Success", Error: "Failed", "Not synced": "Never Run" };
router.get("/email/status", async (req, res) => {
  try {
    const status = await getEmailSyncStatus();
    const mailboxes = await getMailboxSyncStatuses({ only: allowedMailboxIdsForUser(req.user) });
    const main = mailboxes.find((item) => item.mailboxId === "main");
    const summary = main ? {
      lastSyncStartedAt: main.lastSyncStartedAt,
      lastSyncCompletedAt: main.lastSyncCompletedAt,
      lastSuccessfulSyncAt: main.lastSuccessfulSyncAt,
      lastError: main.lastError,
      syncStatus: LEGACY_SYNC_LABEL[main.status] || status.syncStatus,
    } : {};
    res.json({ success: true, data: { ...status, ...summary, mailboxes } });
  } catch (error) { handleError(res, error); }
});

router.get("/email/list", async (req, res) => {
  try {
    const emails = await recruitmentFirestore.list("recruitmentEmailReplies", {
      limit: 100,
      orderBy: "receivedAt",
      direction: "desc",
    });
    res.json({ success: true, emails });
  } catch (error) {
    handleError(res, error);
  }
});

router.get("/email/settings", async (req, res) => {
  try {
    const settings = await getSavedEmailConfig();
    res.json({ success: true, data: settings });
  } catch (error) { handleError(res, error); }
});

router.post("/email/settings", requirePermission("settings"), async (req, res) => {
  try {
    const saved = await saveEmailConfig(req.body);
    res.json({ success: true, data: saved, message: "Recruitment email settings saved successfully" });
  } catch (error) { handleError(res, error); }
});

// Connection tests: the saved password is used only for the saved host and user
// (resolveMailTestConfig). A different server needs its own password in the request.
const requestedMailConfig = (body, section) => {
  const requested = body?.[section] || body || {};
  return requested && typeof requested === "object" ? requested : {};
};

router.post("/email/test", connectionTestRateLimit, async (req, res) => {
  const requested = requestedMailConfig(req.body, "imap");
  try {
    const result = await testMailboxConnection(requested);
    res.json({ success: true, data: result });
  } catch (error) {
    mailFailure(res, error, "Mailbox connection test failed", [requested]);
  }
});

router.post("/email/test-imap", connectionTestRateLimit, async (req, res) => {
  const requested = requestedMailConfig(req.body, "imap");
  try {
    const result = await testMailboxConnection(requested);
    res.json({ success: true, data: result });
  } catch (error) {
    mailFailure(res, error, "IMAP connection test failed", [requested]);
  }
});

router.post("/email/test-smtp", connectionTestRateLimit, async (req, res) => {
  const requested = requestedMailConfig(req.body, "smtp");
  try {
    const config = resolveMailTestConfig({
      requested,
      saved: getMainSmtpConfig(),
      defaultPort: 465,
      label: "SMTP",
    });
    const result = await testSmtpConnection(config);
    res.json({ success: true, data: result });
  } catch (error) {
    mailFailure(res, error, "SMTP connection test failed", [requested]);
  }
});

// --- Sending accounts -------------------------------------------------------------------
const senderFailure = (res, error) => {
  if (error.statusCode) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message });
  if (error.code?.startsWith("CREDENTIALS_")) return res.status(400).json({ success: false, code: error.code, message: error.message });
  return handleError(res, error);
};
const actorOf = (req) => req.user?.name || req.user?.email || "Unknown";
const mayAssign = (req) => hasPermission(req.user, "mailbox_admin");
const sendingAccounts = async (req) => ({ ...await listSenderAccounts({ main: getMainSmtpConfig() }), canAssignUsers: mayAssign(req) });
// Loaded only when needed: both open the database as they load.
const checkIncoming = async (imap) => (await import("../services/mailboxService.js")).checkIncoming(imap);
const assertHrUsers = async (userIds) => {
  if (!Array.isArray(userIds) || !userIds.length) return;
  const { activeHrUsers } = await import("../services/mailboxUsers.js");
  const known = new Set((await activeHrUsers()).map((user) => user.id));
  if (userIds.some((id) => !known.has(id))) {
    throw Object.assign(new Error("Only active HR users can be given a mailbox."), { statusCode: 400, code: "SENDER_ACCOUNT_INVALID" });
  }
};

router.get("/email/accounts", requirePermission("settings"), async (req, res) => {
  try {
    res.json({ success: true, data: await sendingAccounts(req) });
  } catch (error) { senderFailure(res, error); }
});

router.post("/email/accounts", requirePermission("settings"), async (req, res) => {
  try {
    await assertHrUsers(req.body?.userIds);
    await saveSenderAccount(req.body, { main: getMainSmtpConfig(), performedBy: actorOf(req), mayAssignUsers: mayAssign(req) });
    res.status(201).json({ success: true, data: await sendingAccounts(req), message: "Sending account added. Test it, then switch to it." });
  } catch (error) { senderFailure(res, error); }
});

router.put("/email/accounts/:id", requirePermission("settings"), async (req, res) => {
  try {
    await assertHrUsers(req.body?.userIds);
    await saveSenderAccount(req.body, { id: req.params.id, main: getMainSmtpConfig(), performedBy: actorOf(req), mayAssignUsers: mayAssign(req) });
    res.json({ success: true, data: await sendingAccounts(req), message: "Sending account saved" });
  } catch (error) { senderFailure(res, error); }
});

router.delete("/email/accounts/:id", requirePermission("settings"), async (req, res) => {
  try {
    await removeSenderAccount(req.params.id, { performedBy: actorOf(req) });
    res.json({ success: true, data: await sendingAccounts(req), message: "Sending account removed" });
  } catch (error) { senderFailure(res, error); }
});

router.post("/email/accounts/:id/test", requirePermission("settings"), connectionTestRateLimit, async (req, res) => {
  try {
    const result = await testSenderAccount(req.params.id, { main: getMainSmtpConfig(), checkIncoming });
    res.json({ success: true, data: result, message: result.message });
  } catch (error) { senderFailure(res, error); }
});

router.post("/email/accounts/:id/activate", requirePermission("settings"), connectionTestRateLimit, async (req, res) => {
  try {
    await activateSenderAccount(req.params.id, { main: getMainSmtpConfig(), performedBy: actorOf(req) });
    res.json({ success: true, data: await sendingAccounts(req), message: "Recruitment email is now sent from this account" });
  } catch (error) { senderFailure(res, error); }
});

// Connecting a Microsoft 365 mailbox decides who can read it, so it takes both permissions.
const mailboxAdmin = [requirePermission("settings"), requirePermission("mailbox_admin"), connectionTestRateLimit];
router.post("/email/accounts/:id/microsoft/authorize", ...mailboxAdmin, async (req, res) => {
  try {
    const url = await startMicrosoftSignIn(req.params.id, { userId: req.user.id, origin: req.headers.origin });
    res.json({ success: true, data: { url } });
  } catch (error) { senderFailure(res, error); }
});

router.post("/email/microsoft/complete", ...mailboxAdmin, async (req, res) => {
  try {
    const address = await completeMicrosoftSignIn(req.body || {}, { userId: req.user.id, performedBy: actorOf(req) });
    res.json({ success: true, data: await sendingAccounts(req), message: `${address} is connected to Microsoft 365` });
  } catch (error) { senderFailure(res, error); }
});

// Checks the mailboxes this user may open, each on its own.
router.post("/email/sync", syncRateLimit, async (req, res) => {
  try {
    const result = await syncAllMailboxes({ only: allowedMailboxIdsForUser(req.user) });
    res.json({ success: true, data: result });
  } catch (error) {
    mailFailure(res, error, "Email synchronization failed");
  }
});

// "Check mailbox" for one mailbox. A mailbox the user may not open is answered like one that does
// not exist, and no connection is made. The answer is what the check actually did.
router.post("/email/sync/:mailboxId", syncRateLimit, async (req, res) => {
  try {
    const mailboxId = String(req.params.mailboxId || "");
    if (!canOpenMailbox(mailboxId, req.user)) return res.status(404).json({ success: false, message: "Mailbox not found" });
    const result = await syncMailboxOnce(mailboxId);
    const [status] = await getMailboxSyncStatuses({ only: [mailboxId] });
    res.json({ success: true, data: { ...result, mailboxStatus: status || null } });
  } catch (error) {
    mailFailure(res, error, "Email synchronization failed");
  }
});

// Enhanced AI Analysis Routes
router.post("/ai/analyze", aiScreeningRateLimit, async (req, res) => {
  try {
    if (!isAiConfigured()) return handleError(res, { code: "AI_NOT_CONFIGURED" });
    const { resumeText, candidateId, applicationId, resumeId, appliedJobId } = req.body;
    if (!resumeText || typeof resumeText !== "string") {
      return res.status(400).json({ success: false, message: "Resume text is required" });
    }
    const result = await analyzeResumeWithJobMatching({ resumeText, candidateId, applicationId, resumeId, appliedJobId });
    res.json({ success: true, data: result });
  } catch (error) { handleError(res, error); }
});
router.post("/ai/process-pending", aiScreeningRateLimit, async (req, res) => {
  try {
    if (!isAiConfigured()) return handleError(res, { code: "AI_NOT_CONFIGURED" });
    res.json({ success: true, data: await processPendingAIAnalysis() });
  } catch (error) { handleError(res, error); }
});
router.get("/ai/candidate/:candidateId", async (req, res) => {
  try {
    res.json({ success: true, data: await getCandidateAIAnalysis(req.params.candidateId) });
  } catch (error) { handleError(res, error); }
});
// Analyse the candidate's newest CV now, for one of their applications when HR names it.
router.post("/ai/candidate/:candidateId/analyze", aiScreeningRateLimit, async (req, res) => {
  try {
    const applicationId = typeof req.body?.applicationId === "string" && req.body.applicationId ? req.body.applicationId : null;
    res.json({ success: true, data: await requestCandidateAnalysis(req.params.candidateId, { applicationId }) });
  } catch (error) { handleError(res, error); }
});
router.post("/ai/retry/:aiResultId", aiScreeningRateLimit, async (req, res) => {
  try {
    res.json({ success: true, data: await retryAIAnalysis(req.params.aiResultId) });
  } catch (error) { handleError(res, error); }
});

// ---- HR review ----
// The candidate's applications with HR's decision, the CV, the AI review and whether each one can
// be booked for an interview automatically. Reading it changes nothing.
router.get("/candidates/:id/hr-review", async (req, res) => {
  try {
    res.json({ success: true, data: await interviewScheduler.applicationReview(req.params.id) });
  } catch (error) { handleError(res, error); }
});

// ---- CVs ----
// WhatsApp consent: granted (with its source) or withdrawn. Required for any WhatsApp message.
router.put("/candidates/:id/whatsapp-consent", async (req, res) => {
  try {
    res.json({ success: true, data: await setWhatsappConsent(req.params.id, { granted: req.body?.granted, source: req.body?.source, note: req.body?.note }, { user: req.user }) });
  } catch (error) { handleError(res, error); }
});
// ---- Candidate names: HR review of unconfirmed names ----
router.get("/candidates/name-review", async (req, res) => {
  try {
    res.json({ success: true, data: await listCandidateNameReview() });
  } catch (error) { handleError(res, error); }
});
// Saves the name HR confirmed or typed; it becomes the HR-verified name.
router.put("/candidates/:id/name", async (req, res) => {
  try {
    const name = typeof req.body?.name === "string" ? req.body.name : "";
    const updated = await recruitmentFirestore.update("recruitmentCandidates", req.params.id, { name }, { user: req.user });
    // Acknowledgements held back only for lack of a name go out now (they follow the automatic rules).
    const acknowledgements = updated.name ? await retryNameHeldAcknowledgements(updated.id) : [];
    res.json({ success: true, data: { candidateId: updated.id, name: updated.name, nameSource: updated.nameSource, acknowledgements } });
  } catch (error) { handleError(res, error); }
});
// ---- Unassigned candidates (no job application yet) and CV detail review ----
router.get("/candidates/unassigned", async (req, res) => {
  try {
    const pick = (name) => (typeof req.query[name] === "string" ? req.query[name].slice(0, 200) : "");
    res.json({ success: true, data: await listUnassignedCandidates({ q: pick("q"), source: pick("source"), status: pick("status"), from: pick("from"), to: pick("to") }) });
  } catch (error) { handleError(res, error); }
});
router.get("/candidates/:id/cv-review", async (req, res) => {
  try {
    res.json({ success: true, data: await candidateCvReview(req.params.id) });
  } catch (error) { handleError(res, error); }
});
router.put("/candidates/:id/cv-review", async (req, res) => {
  try {
    res.json({ success: true, data: await saveCandidateProfileReview(req.params.id, req.body || {}, { user: req.user }) });
  } catch (error) { handleError(res, error); }
});
router.post("/candidates/:id/assign-job", async (req, res) => {
  try {
    res.status(201).json({ success: true, data: await assignCandidateToJob(req.params.id, req.body?.jobId, { user: req.user }) });
  } catch (error) { handleError(res, error); }
});
router.post("/candidates/:id/unassigned-decision", async (req, res) => {
  try {
    res.json({ success: true, data: await setUnassignedDecision(req.params.id, req.body?.action, { user: req.user }) });
  } catch (error) { handleError(res, error); }
});
// FIX: Phone validation check endpoint to identify invalid phone numbers
router.post("/candidates/phone-validation", async (req, res) => {
  try {
    const { phoneProblem, normalizePhone, trunkZeroCountryCode } = await import("../utils/phoneNumber.js");
    const candidates = await recruitmentFirestore.list("recruitmentCandidates", { limit: 1000 });
    const issues = [];
    
    for (const candidate of candidates) {
      if (!candidate.phone) continue;
      const problem = phoneProblem(candidate.phone);
      if (problem) {
        const cc = trunkZeroCountryCode(candidate.phone);
        const normalized = normalizePhone(candidate.phone);
        issues.push({
          candidateId: candidate.id,
          name: candidate.name || "Unnamed candidate",
          phone: candidate.phone,
          problem,
          hasTrunkZero: Boolean(cc),
          suggestedFix: cc ? candidate.phone.replace(`+${cc}0`, `+${cc}`) : null,
          isValid: Boolean(normalized),
        });
      }
    }
    
    res.json({ 
      success: true, 
      data: { 
        totalCandidates: candidates.length,
        candidatesWithPhones: candidates.filter((c) => c.phone).length,
        invalidPhones: issues.length,
        issues 
      } 
    });
  } catch (error) { handleError(res, error); }
});
// Everything sent to or received from one candidate (PDF §12), newest first, without bodies.
router.get("/candidates/:id/communications", async (req, res) => {
  try {
    res.json({ success: true, data: await candidateCommunications(req.params.id) });
  } catch (error) { handleError(res, error); }
});
// Applicants for a job ranked by their real AI score (PDF §4); unanalysed applicants unranked.
router.get("/jobs/:id/ranking", async (req, res) => {
  try {
    res.json({ success: true, data: await rankApplicantsForJob(req.params.id) });
  } catch (error) { handleError(res, error); }
});
router.get("/candidates/:id/resumes", async (req, res) => {
  try {
    await recruitmentFirestore.get("recruitmentCandidates", req.params.id);
    res.json({ success: true, data: await recruitmentFirestore.candidateResumes(req.params.id) });
  } catch (error) { handleError(res, error); }
});
router.get("/attachments/:id/preview", async (req, res) => {
  try {
    await attachmentMailboxAccess(req, req.params.id);
    res.json({ success: true, data: await recruitmentFirestore.attachmentPreview(req.params.id) });
  } catch (error) { handleError(res, error); }
});

// ---- Email templates ----
router.get("/templates", async (req, res) => {
  try {
    res.json({ success: true, data: await recruitmentFirestore.templates.list() });
  } catch (error) { handleError(res, error); }
});
router.put("/templates/:kind", requirePermission("settings"), async (req, res) => {
  try {
    res.json({ success: true, data: await recruitmentFirestore.templates.save(req.params.kind, req.body, req.user) });
  } catch (error) { handleError(res, error); }
});

router.post("/templates/:kind/restore", requirePermission("settings"), async (req, res) => {
  try {
    res.json({ success: true, data: await recruitmentFirestore.templates.restoreDefault(req.params.kind, req.user) });
  } catch (error) { handleError(res, error); }
});
router.get("/automation/settings", async (req, res) => {
  try {
    res.json({ success: true, data: { ...(await recruitmentFirestore.templates.getAutomationSettings()), sampleValues: SAMPLE_VALUES, placeholders: PLACEHOLDERS } });
  } catch (error) { handleError(res, error); }
});
router.put("/automation/settings", requirePermission("settings"), async (req, res) => {
  try {
    res.json({ success: true, data: await recruitmentFirestore.templates.saveAutomationSettings(req.body, req.user) });
  } catch (error) { handleError(res, error); }
});

// Delivery records of every automated email: acknowledgements (on applications), interview
// invitations (on interviews) and shortlist/rejection events. No email bodies are returned.
router.get("/automation/deliveries", async (req, res) => {
  try {
    const [applications, interviews, events, lookup] = await Promise.all([
      recruitmentFirestore.list("recruitmentApplications", { limit: 1000 }),
      recruitmentFirestore.list("recruitmentInterviews", { limit: 1000 }),
      recruitmentFirestore.rawCollection("recruitmentEvents").get(),
      recruitmentFirestore.mailbox.relatedLookup(),
    ]);
    const row = (source, id, delivery, base) => ({
      source,
      id,
      eventType: delivery?.eventType || base.eventType,
      status: delivery?.status || base.status || "Pending",
      reason: delivery?.reason || null,
      recipient: delivery?.recipient || null,
      subject: delivery?.subject || null,
      attempts: Number(delivery?.attempts) || Number(base.attempts) || 0,
      lastAttemptAt: delivery?.lastAttemptAt || base.lastAttemptAt || null,
      templateVersion: delivery?.templateVersion || null,
      createdAt: base.createdAt || null,
      outdated: Boolean(delivery?.outdated),
      ...lookup(base),
      candidateId: base.candidateId || null,
      applicationId: base.applicationId || null,
    });
    const data = [
      ...applications.filter((item) => item.acknowledgement).map((item) =>
        row("application", item.id, item.acknowledgement, { ...item, applicationId: item.id, eventType: "application_received" })),
      ...interviews.filter((item) => item.invitation).map((item) =>
        row("interview", item.id, item.invitation, { ...item, eventType: "interview_scheduled" })),
      ...events.docs.map((doc) => ({ id: doc.id, ...doc.data() })).map((event) =>
        row("event", event.id, event.delivery, { ...event, eventType: event.type })),
    ].sort((a, b) => String(b.lastAttemptAt || b.createdAt || "").localeCompare(String(a.lastAttemptAt || a.createdAt || "")));
    res.json({ success: true, data });
  } catch (error) { handleError(res, error); }
});
router.post("/automation/events/:id/retry", emailRateLimit, async (req, res) => {
  try {
    const dryRun = req.body?.dryRun === true;
    if (!dryRun && !isRecruitmentSmtpConfigured()) return configRequired(res, "SMTP email delivery is not configured");
    const result = await processRecruitmentEvent(req.params.id, { user: req.user, dryRun, retry: true });
    res.status(result.status === "Failed" ? 502 : 200).json({ success: result.status !== "Failed", data: result,
      ...(result.status === "Failed" ? { message: result.reason || "Email provider delivery failed" } : {}) });
  } catch (error) { handleError(res, error); }
});

// ---- Individual email: compose, forward, link to candidate ----
const validEmail = isSingleEmailAddress;

router.post("/mail/compose", emailRateLimit, async (req, res) => {
  try {
    const subject = mailText(req.body?.subject, 300).replace(/[\r\n]+/g, " ");
    const body = mailText(req.body?.body, 20_000);
    if (!subject || !body) return res.status(400).json({ success: false, message: "Subject and message are required" });
    let to = mailText(req.body?.to, 320);
    let candidate = null;
    if (req.body?.candidateId) {
      candidate = await recruitmentFirestore.get("recruitmentCandidates", req.body.candidateId);
      to = candidate.email || "";
    }
    if (!validEmail(to)) return res.status(400).json({ success: false, message: "Enter a valid recipient email address" });
    const jobId = typeof req.body?.jobId === "string" && req.body.jobId ? (await recruitmentFirestore.get("recruitmentJobs", req.body.jobId)).id : null;
    const dryRun = req.body?.dryRun === true;
    if (!dryRun && !isRecruitmentSmtpConfigured()) return configRequired(res, "SMTP email delivery is not configured");
    const result = await deliverRecruitmentEmail({
      to: to.trim(), toName: candidate?.name || "", candidateId: candidate?.id || null, subject, text: body,
      user: req.user, dryRun, emailType: "Manual email", jobId,
    });
    res.status(result.status === "Failed" ? 502 : 200).json({ success: result.status !== "Failed", data: result,
      ...(result.status === "Failed" ? { message: result.reason || "Email provider delivery failed" } : {}) });
  } catch (error) { handleError(res, error); }
});

// Forwards the text of an email to another address as a new outgoing email. Attachments are
// not forwarded (only validated CVs are stored; they can be downloaded from the email).
router.post("/mail/:kind/:id/forward", emailRateLimit, async (req, res) => {
  try {
    const kind = mailKind(req.params.kind);
    const to = mailText(req.body?.to, 320);
    if (!validEmail(to)) return res.status(400).json({ success: false, message: "Enter a valid email address to forward to" });
    const note = mailText(req.body?.note, 5_000);
    const dryRun = req.body?.dryRun === true;
    // The forward leaves from the mailbox the message belongs to, like a reply (QA E-1), and only
    // by someone who may open that mailbox.
    const mailboxId = await recruitmentFirestore.mailbox.mailboxIdFor(kind, req.params.id);
    if (!canOpenMailbox(mailboxId, req.user)) return res.status(404).json({ success: false, message: "Mailbox not found" });
    if (!dryRun && !isRecruitmentSmtpConfigured(mailboxId)) return configRequired(res, "SMTP email delivery is not configured");
    const { message } = await recruitmentFirestore.mailbox.getConversation(kind, req.params.id);
    if (message.deletedAt) return res.status(400).json({ success: false, message: "Restore this email from Trash before forwarding it" });
    const original = [
      "---------- Forwarded message ----------",
      `From: ${message.fromName ? `${message.fromName} <${message.fromEmail}>` : message.fromEmail || "HRMS"}`,
      `Date: ${message.date ? new Date(message.date).toUTCString() : ""}`,
      `Subject: ${message.subject || ""}`,
      `To: ${message.toEmail || ""}`,
      "",
      message.body || "",
    ].join("\n");
    const subject = /^fwd?:/i.test(message.subject || "") ? message.subject : `Fwd: ${message.subject || "(no subject)"}`;
    const result = await deliverRecruitmentEmail({
      to, subject: subject.slice(0, 300), text: note ? `${note}\n\n${original}` : original,
      user: req.user, dryRun, emailType: "Forward", jobId: message.jobId || null, mailboxId,
      thread: { forwardedFromEmailId: message.id },
    });
    res.status(result.status === "Failed" ? 502 : 200).json({ success: result.status !== "Failed", data: result,
      ...(result.status === "Failed" ? { message: result.reason || "Email provider delivery failed" } : {}) });
  } catch (error) { handleError(res, error); }
});
router.post("/mail/received/:id/candidate", async (req, res) => {
  try {
    res.json({ success: true, data: await recruitmentFirestore.mailbox.linkCandidate(req.params.id, req.body?.candidateId) });
  } catch (error) { handleError(res, error); }
});

// ---- Bulk Send campaigns ----
// Provider status: settings present (names only), whether a read-only connection check has
// succeeded, and setup guidance. (Text messaging by SMS no longer exists.)
router.get("/communication/status", async (req, res) => {
  try {
    const status = await providerStatus();
    res.json({ success: true, data: { email: status.email, whatsapp: status.whatsapp, ai: status.ai } });
  } catch (error) { handleError(res, error); }
});
// Read-only connection check for one provider (email, whatsapp or ai). Sends nothing.
router.post("/communication/verify", connectionTestRateLimit, async (req, res) => {
  try {
    res.json({ success: true, data: await verifyProvider(String(req.body?.channel || "")) });
  } catch (error) { handleError(res, error); }
});
router.post("/campaigns/preview", async (req, res) => {
  try {
    res.json({ success: true, data: publicPreview(await previewCampaign(req.body, { dryRun: req.body?.dryRun === true, user: req.user })) });
  } catch (error) { handleError(res, error); }
});
router.post("/campaigns", emailRateLimit, async (req, res) => {
  try {
    if (req.body?.confirmed !== true) return res.status(400).json({ success: false, message: "Confirm the campaign before sending" });
    const result = await createCampaign(req.body, { user: req.user, idempotencyKey: req.body?.confirmationKey, dryRun: req.body?.dryRun === true });
    res.status(result.created ? 201 : 200).json({ success: true, data: result });
  } catch (error) { handleError(res, error); }
});
router.get("/campaigns", async (req, res) => {
  try {
    res.json({ success: true, data: await listCampaigns({ filter: typeof req.query.filter === "string" ? req.query.filter : "all" }) });
  } catch (error) { handleError(res, error); }
});
router.get("/campaigns/legacy", async (req, res) => {
  try {
    res.json({ success: true, data: await listLegacySends() });
  } catch (error) { handleError(res, error); }
});
router.get("/campaigns/:id", async (req, res) => {
  try {
    res.json({ success: true, data: await getCampaign(req.params.id, { showContacts: req.query.showContacts === "true" }) });
  } catch (error) { handleError(res, error); }
});
router.post("/campaigns/:id/retry", emailRateLimit, async (req, res) => {
  try {
    res.json({ success: true, data: await retryCampaign(req.params.id, { user: req.user }) });
  } catch (error) { handleError(res, error); }
});

// ---- Application acknowledgement (at most once per application) ----
router.post("/applications/:id/acknowledgement", emailRateLimit, async (req, res) => {
  try {
    const dryRun = req.body?.dryRun === true;
    if (!dryRun && !isRecruitmentSmtpConfigured()) return configRequired(res, "SMTP email delivery is not configured");
    const result = await sendApplicationAcknowledgement(req.params.id, { user: req.user, dryRun, origin: req.headers.origin });
    res.status(result.status === "Failed" ? 502 : 200).json({ success: result.status !== "Failed", data: result,
      ...(result.status === "Failed" ? { message: result.reason || "Email provider delivery failed" } : {}) });
  } catch (error) { handleError(res, error); }
});


// ---- Candidate assessments: questionnaires, links, submissions and HR review ----

// ---- Department-wise acknowledgement questions (HR settings) ----
const ackStore = () => recruitmentFirestore.ackQuestions;

router.get("/ack-questions", async (req, res) => {
  try {
    const jobs = await recruitmentFirestore.list("recruitmentJobs", { limit: 1000 });
    const departments = departmentOptions(jobs.map((job) => job.department), await recruitmentFirestore.departmentNames());
    const [common, sets, overview] = await Promise.all([ackStore().getCommon(), ackStore().listSets(), ackStore().overview({ departments })]);
    res.json({ success: true, data: {
      common, sets, departments: overview.departments,
      positions: jobs.filter((job) => job.title && job.department).map((job) => ({ department: job.department, title: job.title })),
      options: { kinds: QUESTION_KINDS, placeholders: MESSAGE_PLACEHOLDERS, limits: ACK_LIMITS, voiceTypes: Object.keys(VOICE.types), voiceMaxBytes: VOICE.maxBytes },
    } });
  } catch (error) { handleError(res, error); }
});
router.put("/ack-questions/common", requirePermission("settings"), async (req, res) => {
  try {
    res.json({ success: true, data: await ackStore().saveCommon(req.body, req.user) });
  } catch (error) { handleError(res, error); }
});
router.put("/ack-questions/sets", requirePermission("settings"), async (req, res) => {
  try {
    res.json({ success: true, data: await ackStore().saveSet(req.body || {}, req.user) });
  } catch (error) { handleError(res, error); }
});
router.delete("/ack-questions/sets", requirePermission("settings"), async (req, res) => {
  try {
    await ackStore().deleteSet(req.query.department, req.query.position || null);
    res.json({ success: true, data: { deleted: true } });
  } catch (error) { handleError(res, error); }
});
// The complete message for one department/position, from the drafts on screen (nothing is saved
// or sent). Uses a clearly fictional candidate name.
router.post("/ack-questions/preview", async (req, res) => {
  try {
    const body = req.body || {};
    const department = String(body.department || "").trim();
    const position = String(body.position || "").trim();
    if (!department) return res.status(400).json({ success: false, code: "INVALID_PAYLOAD", message: "Choose a department to preview" });
    const common = validateCommon(body.common || await ackStore().getCommon());
    const departmentSet = body.departmentSet ? validateSet(body.departmentSet) : await ackStore().getSet(department);
    const positionSet = body.positionSet ? validateSet(body.positionSet) : position ? await ackStore().getSet(department, position) : null;
    const questions = assembleQuestions({ common, department: departmentSet, position: positionSet });
    const [template, companyName, settings] = await Promise.all([
      recruitmentFirestore.templates.get("application_acknowledgement"),
      recruitmentFirestore.templates.companyName(),
      recruitmentFirestore.templates.getAutomationSettings(),
    ]);
    const message = renderAcknowledgement({
      common, questions, subject: template.subject,
      values: {
        candidate_name: "[Sample] Jane Applicant", job_title: position || "[Sample] position", company_name: companyName,
        application_date: SAMPLE_VALUES.application_date, hr_contact: settings.hrContact,
      },
    });
    res.json({ success: true, data: { ...message, questions, departmentReady: departmentSet?.ready === true } });
  } catch (error) {
    if (error.code === "MISSING_VALUES") return res.status(400).json({ success: false, code: error.code, message: error.message });
    handleError(res, error);
  }
});

// ---- Candidate answers to the acknowledgement questions (per application) ----
router.get("/applications/:id/ack-response", async (req, res) => {
  try {
    const application = await recruitmentFirestore.get("recruitmentApplications", req.params.id);
    res.json({ success: true, data: { response: await ackStore().getResponse(application.id), acknowledgement: application.acknowledgement || null } });
  } catch (error) { handleError(res, error); }
});
router.put("/applications/:id/ack-response", async (req, res) => {
  try {
    await recruitmentFirestore.get("recruitmentApplications", req.params.id);
    res.json({ success: true, data: await ackStore().saveAnswers(req.params.id, req.body || {}, req.user) });
  } catch (error) { handleError(res, error); }
});
router.post("/applications/:id/ack-response/recordings", async (req, res) => {
  try {
    await recruitmentFirestore.get("recruitmentApplications", req.params.id);
    const { questionId, fileName, contentType, data } = req.body || {};
    if (typeof data !== "string" || !data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      return res.status(400).json({ success: false, code: "INVALID_PAYLOAD", message: "Choose a voice recording to upload" });
    }
    res.status(201).json({ success: true, data: await ackStore().addRecording(req.params.id, String(questionId || ""), { fileName, contentType, bytes: Buffer.from(data, "base64") }, req.user) });
  } catch (error) { handleError(res, error); }
});
router.get("/applications/:id/ack-response/recordings/:questionId/link", async (req, res) => {
  try {
    await recruitmentFirestore.get("recruitmentApplications", req.params.id);
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: await ackStore().recordingLink(req.params.id, req.params.questionId) });
  } catch (error) { handleError(res, error); }
});
router.delete("/applications/:id/ack-response/recordings/:questionId", async (req, res) => {
  try {
    await recruitmentFirestore.get("recruitmentApplications", req.params.id);
    res.json({ success: true, data: await ackStore().removeRecording(req.params.id, req.params.questionId, req.user) });
  } catch (error) { handleError(res, error); }
});

// ---- Interview reminders ----
router.get("/reminders/settings", async (req, res) => {
  try {
    const settings = await recruitmentFirestore.templates.getReminderSettings();
    const whatsapp = whatsappStatus();
    res.json({ success: true, data: { ...settings, providers: {
      // realSendingAllowed is false on a development machine: nothing is actually sent (QA B-13).
      email: { configured: isRecruitmentSmtpConfigured(), realSendingAllowed: realMessagingAllowed() },
      whatsapp: { configured: whatsapp.configured, realSendingAllowed: realMessagingAllowed(), provider: whatsapp.provider, missing: whatsapp.missing, deliveryWebhookConfigured: whatsapp.deliveryWebhookConfigured, webhookMissing: whatsapp.webhookMissing, templateParameters: whatsapp.templateParameters },
    } } });
  }
  catch (error) { handleError(res, error); }
});
router.put("/reminders/settings", requirePermission("settings"), async (req, res) => {
  try {
    const saved = await recruitmentFirestore.templates.saveReminderSettings(req.body, req.user);
    const synced = await syncAllUpcomingReminders();
    res.json({ success: true, data: { ...saved, synced } });
  } catch (error) { handleError(res, error); }
});
router.get("/reminders", async (req, res) => {
  try {
    const interviewId = typeof req.query.interviewId === "string" && req.query.interviewId ? req.query.interviewId : null;
    res.json({ success: true, data: await listReminders({ interviewId }) });
  } catch (error) { handleError(res, error); }
});
router.post("/reminders/:id/retry", emailRateLimit, async (req, res) => {
  try {
    const result = await retryReminder(req.params.id);
    res.status(result.status === "Failed" ? 502 : 200).json({ success: result.status !== "Failed", data: result });
  } catch (error) { handleError(res, error); }
});
// ---- Interviews ----
router.get("/interviews/eligible-candidates", async (req, res) => {
  try {
    const [candidates, applications, jobs, interviews] = await Promise.all([
      recruitmentFirestore.list("recruitmentCandidates", { limit: 1000 }),
      recruitmentFirestore.list("recruitmentApplications", { limit: 1000 }),
      recruitmentFirestore.list("recruitmentJobs", { limit: 1000 }),
      recruitmentFirestore.list("recruitmentInterviews", { limit: 1000 }),
    ]);
    const jobTitle = new Map(jobs.map((job) => [job.id, job.title]));
    const now = Date.now();
    const data = candidates
      .map((candidate) => ({ candidate, own: applications.filter((application) => application.candidateId === candidate.id) }))
      .filter(({ candidate, own }) => isActiveCandidate(candidate, own))
      .map(({ candidate, own }) => ({
        candidateId: candidate.id,
        name: candidate.name || candidate.email || "Unnamed candidate",
        email: candidate.email || "",
        // The statuses HR set on the applications; there is no separate candidate status.
        status: [...new Set(own.map(statusOf))].join(", ") || "No application",
        applications: own
          .filter((application) => !isClosedStatus(application.status))
          .map((application) => ({
            applicationId: application.id,
            jobId: application.jobId,
            jobTitle: jobTitle.get(application.jobId) || "Unknown job",
            // The job was deleted (or the link is broken): no invitation can name the job.
            jobMissing: !jobTitle.has(application.jobId),
            status: statusOf(application),
          })),
        upcomingInterviews: interviews.filter((interview) => interview.candidateId === candidate.id &&
          interview.status !== "Cancelled" && Date.parse(interview.scheduledAt) > now).length,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    res.json({ success: true, data });
  } catch (error) { handleError(res, error); }
});

const interviewPayload = (body) => {
  const scheduledAt = Date.parse(body.scheduledAt);
  if (!Number.isFinite(scheduledAt)) throw Object.assign(new Error("A valid interview date and time is required"), { code: "INVALID_PAYLOAD" });
  const text = (value) => (typeof value === "string" ? value.trim() : value ?? null);
  if (body.mode === "Online" && !INTERVIEW_PLATFORMS.includes(text(body.platform))) {
    throw Object.assign(new Error(`Choose the interview platform: ${INTERVIEW_PLATFORMS.join(", ")}`), { code: "INVALID_PAYLOAD" });
  }
  return {
    title: text(body.title),
    scheduledAt: new Date(scheduledAt).toISOString(),
    mode: body.mode ?? null,
    // Online interviews are held on a chosen platform; the link is saved in "location".
    platform: body.mode === "Online" ? text(body.platform) || null : null,
    location: text(body.location) || null,
    instructions: text(body.instructions) || null,
    durationMinutes: body.durationMinutes === undefined || body.durationMinutes === null || body.durationMinutes === ""
      ? null : Number(body.durationMinutes),
    status: "Scheduled",
  };
};

// ---- Automatic scheduling ----
const sends = (handler) => async (req, res) => {
  try {
    res.json({ success: true, data: await handler(req) });
  } catch (error) { handleError(res, error); }
};
router.get("/interviews/auto-schedule/settings", sends(() => interviewScheduler.getSettings()));
router.put("/interviews/auto-schedule/settings", requirePermission("settings"), sends((req) => interviewScheduler.saveSettings(req.body, req.user)));
router.get("/interviews/auto-schedule/daily-reminder", requirePermission("settings"), sends((req) => interviewScheduler.dailyReminder(req.user)));
router.post("/interviews/auto-schedule/daily-reminder", requirePermission("settings"), sends((req) => interviewScheduler.markReminderShown(req.user)));
router.get("/interviews/auto-schedule/overview", sends(() => interviewScheduler.overview()));
router.post("/interviews/auto-schedule/run", emailRateLimit, sends((req) => interviewScheduler.runAutomatic({ user: req.user })));
router.post("/interviews/auto-schedule/approve", emailRateLimit, sends((req) => interviewScheduler.approve(req.body, { user: req.user })));
router.post("/interviews/auto-schedule/release", sends((req) => interviewScheduler.release(req.body?.applicationId)));
router.post("/interviews/:id/auto-reschedule", emailRateLimit, sends((req) => interviewScheduler.reschedule(req.params.id, req.body, { user: req.user })));
router.post("/interviews/:id/auto-invitation", emailRateLimit, sends((req) => interviewScheduler.retryInvitation(req.params.id, { user: req.user })));

// Schedules the same slot for one or more candidates; each gets an interview record and,
// when requested, an invitation. Results are reported per candidate.
router.post("/interviews", emailRateLimit, async (req, res) => {
  try {
    const entries = Array.isArray(req.body?.candidates) ? req.body.candidates : [];
    if (!entries.length || entries.length > 50) {
      return res.status(400).json({ success: false, message: "Choose between 1 and 50 candidates" });
    }
    const base = interviewPayload(req.body);
    const sendInvitation = req.body.sendInvitation === true;
    const dryRun = req.body.dryRun === true;
    if (sendInvitation && !dryRun && !isRecruitmentSmtpConfigured()) {
      return configRequired(res, "SMTP email delivery is not configured, so invitations cannot be sent");
    }
    const results = [];
    for (const entry of entries) {
      const outcome = { candidateId: entry?.candidateId || null, applicationId: entry?.applicationId || null };
      try {
        // Under the scheduling lock, so a manual and an automatic run cannot both book one application.
        const interview = await interviewScheduler.exclusive(() => createInterviewFor(outcome, base, (saved) => { outcome.interviewId = saved.id; }));
        outcome.created = true;
        if (sendInvitation) {
          outcome.invitation = await sendInterviewInvitation(interview.id, { user: req.user, dryRun });
        }
      } catch (error) {
        outcome.created = Boolean(outcome.interviewId);
        outcome.error = error.code === "DUPLICATE_RECORD" && !error.busy
          ? "This candidate already has an interview at that time"
          : error.busy || ["NOT_FOUND", "INVALID_PAYLOAD", "INVALID_RELATION", "INTERVIEW_EXISTS"].includes(error.code)
            ? error.message
            : "The interview could not be scheduled";
      }
      results.push(outcome);
    }
    const allFailed = results.every((item) => !item.created);
    res.status(allFailed ? 400 : 200).json({ success: !allFailed, data: results,
      ...(allFailed ? { message: results[0]?.error || "No interview was scheduled" } : {}) });
  } catch (error) { handleError(res, error); }
});
router.post("/interviews/:id/invitation", emailRateLimit, async (req, res) => {
  try {
    const dryRun = req.body?.dryRun === true;
    if (!dryRun && !isRecruitmentSmtpConfigured()) return configRequired(res, "SMTP email delivery is not configured");
    const result = await sendInterviewInvitation(req.params.id, { user: req.user, dryRun, resend: req.body?.resend === true });
    res.status(result.status === "Failed" ? 502 : 200).json({ success: result.status !== "Failed", data: result,
      ...(result.status === "Failed" ? { message: result.reason || "Email provider delivery failed" } : {}) });
  } catch (error) { handleError(res, error); }
});

// ---- Link a Needs Review email to a job ----
router.post("/mail/received/:id/link", async (req, res) => {
  try {
    if (typeof req.body?.jobId !== "string" || !req.body.jobId) {
      return res.status(400).json({ success: false, message: "Choose a job" });
    }
    res.json({ success: true, data: await linkEmailToJob(req.params.id, req.body.jobId, { user: req.user }) });
  } catch (error) { handleError(res, error); }
});

router.get("/notifications/unread-count", async (req, res) => {
  try {
    const count = await getUnreadNotificationCount();
    res.json({ success: true, data: { count } });
  } catch (error) { handleError(res, error); }
});

router.patch("/notifications/:id/read", async (req, res) => {
  try {
    await markNotificationAsRead(req.params.id);
    res.json({ success: true });
  } catch (error) { handleError(res, error); }
});

router.post("/notifications/mark-all-read", async (req, res) => {
  try {
    const count = await markAllNotificationsAsRead();
    res.json({ success: true, data: { count } });
  } catch (error) { handleError(res, error); }
});

export default router;
