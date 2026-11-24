/**
 * Recruitment Email Integration Service
 * Handles automatic CV collection from configured recruitment mailbox
 * Extracts attachments, creates candidates/applications, triggers AI analysis
 */

import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { recruitmentFirestore } from "./recruitmentFirebaseService.js";
import { extractResumeTextSafely, RESUME_FILE_EXTENSIONS, screenResumeUpload } from "../utils/recruitmentResume.js";
import { createRecruitmentNotification } from "./recruitmentNotificationService.js";
import { fromNameFor, sendRecruitmentMail } from "./mailService.js";
import {
  activeSenderAccount,
  applySenderSettings,
  brandingForMailbox,
  loadedSenderAccounts,
  MAIN_ACCOUNT_ID,
  senderAccountById,
  SENDER_SETTINGS_KEY,
  senderCredentials,
} from "./senderAccounts.js";
import { backgroundJobsAllowed } from "../utils/runtimeEnvironment.js";
import { newMessageId, RECEIVED } from "./recruitmentMailbox.js";
import { formatDate, interviewValues, placeholdersIn, renderEmailStrict } from "./recruitmentTemplates.js";
import { renderAcknowledgement } from "./acknowledgementQuestions.js";
import { assessmentEmail, withAssessmentSection } from "./assessmentEmail.js";
import { matchJobForEmail } from "../utils/recruitmentJobMatch.js";
import { extractNameFromCv, extractNameFromEmailBody, resolveCandidateName } from "../utils/candidateName.js";
import { REMINDER_TEMPLATE_PARAMETERS, sendWhatsappTemplate, whatsappStatus } from "../utils/whatsappProvider.js";
import { testImapConnection } from "./mailboxConnectionTest.js";
import {
  imapTlsOptions,
  passwordForSavedSettings,
  resolveMailTestConfig,
  scrubSecrets,
} from "../utils/mailSecurity.js";
import { assertMailTargetAllowed } from "../utils/mailTarget.js";
import {
  assertCredentialKeyCurrent,
  credentialKeyStatus,
  decryptMailConfigSecrets,
  encryptMailConfigSecrets,
} from "../utils/credentialCrypto.js";
import { classifyEmailSource } from "../utils/emailSource.js";
import { writeAuditEntry } from "./auditService.js";

// Configuration
export const OFFICIAL_RECRUITMENT_EMAIL = "recruiting@kdmarketing.org";
let dynamicMailConfig = null;

export const setDynamicMailConfig = (config) => {
  dynamicMailConfig = config;
};

export const getRecruitmentMailConfig = () => {
  if (dynamicMailConfig?.imap) {
    return {
      enabled: dynamicMailConfig.imap.enabled !== false && dynamicMailConfig.sync?.enabled !== false,
      host: dynamicMailConfig.imap.host || process.env.RECRUITMENT_EMAIL_HOST || process.env.IMAP_HOST,
      port: Number(dynamicMailConfig.imap.port || process.env.RECRUITMENT_EMAIL_PORT || process.env.IMAP_PORT || 993),
      secure: dynamicMailConfig.imap.secure !== false,
      user: dynamicMailConfig.imap.user || process.env.RECRUITMENT_EMAIL_USER || process.env.IMAP_USER || OFFICIAL_RECRUITMENT_EMAIL,
      password: dynamicMailConfig.imap.password || process.env.RECRUITMENT_EMAIL_PASSWORD || process.env.IMAP_PASSWORD,
      pollInterval: Number(dynamicMailConfig.sync?.pollInterval || process.env.RECRUITMENT_EMAIL_POLL_INTERVAL || 60000), // 60 seconds
      sinceDays: Number(process.env.RECRUITMENT_EMAIL_SINCE_DAYS || 2),
    };

  }
  return {
    enabled: process.env.RECRUITMENT_EMAIL_ENABLED !== "false",
    host: process.env.RECRUITMENT_EMAIL_HOST || process.env.IMAP_HOST,
    port: Number(process.env.RECRUITMENT_EMAIL_PORT || process.env.IMAP_PORT || 993),
    secure: true,
    user: process.env.RECRUITMENT_EMAIL_USER || process.env.IMAP_USER || OFFICIAL_RECRUITMENT_EMAIL,
    password: process.env.RECRUITMENT_EMAIL_PASSWORD || process.env.IMAP_PASSWORD,
    pollInterval: Number(process.env.RECRUITMENT_EMAIL_POLL_INTERVAL || 60000), // 60 seconds
    sinceDays: Number(process.env.RECRUITMENT_EMAIL_SINCE_DAYS || 2),
  };
};

export const mailboxConfigForSync = (mailboxId) => {
  if (mailboxId === MAIN_ACCOUNT_ID) {
    const config = getRecruitmentMailConfig();
    return {
      mailboxId,
      label: "Main recruitment mailbox",
      enabled: config.enabled,
      host: config.host,
      port: config.port,
      secure: config.secure,
      user: config.user,
      password: config.password,
      getAccessToken: null,
    };
  }
  const account = senderAccountById(mailboxId);
  if (!account.imapHost) return null;
  return {
    mailboxId,
    label: account.label,
    enabled: true,
    host: account.imapHost,
    port: Number(account.imapPort) || 993,
    secure: account.imapSecure !== false,
    user: account.user,
    password: account.password,
    getAccessToken: account.getAccessToken,
  };
};

export const mailboxConfigsForSync = () => [
  mailboxConfigForSync(MAIN_ACCOUNT_ID),
  ...loadedSenderAccounts()
    .filter((account) => account.imapHost)
    .map((account) => mailboxConfigForSync(account.id))
    .filter(Boolean),
];

export const isRecruitmentEmailConfigured = () => {
  const config = getRecruitmentMailConfig();
  return Boolean(config.host && config.user && config.password);
};

const readStoredEmailConfig = async () => {
  const settings = await recruitmentFirestore.list("recruitmentSettings", {});
  return settings.find((s) => s.key === "recruitment_email_config") || null;
};

// Logs (without any secret) stored passwords that are unencrypted or cannot be read.
const reportPasswordStorage = (storage) => {
  for (const [section, state] of Object.entries(storage)) {
    if (state === "unencrypted") {
      console.warn(`[Email Config] Stored ${section.toUpperCase()} password is not encrypted; save the email settings again to encrypt it.`);
    } else if (state === "unreadable") {
      console.error(`[Email Config] Stored ${section.toUpperCase()} password could not be decrypted; check RECRUITMENT_CREDENTIALS_KEY or enter the password again.`);
    }
  }
};

// Loads the saved mail configuration from Firestore, decrypts its passwords into memory
// and makes it the active configuration. The additional sending accounts are loaded with it.
// Returns { config, storage } or null when no mailbox settings are saved.
export const loadSavedMailConfig = async () => {
  const settings = await recruitmentFirestore.list("recruitmentSettings", {});
  applySenderSettings(settings.find((s) => s.key === SENDER_SETTINGS_KEY) || null);
  const setting = settings.find((s) => s.key === "recruitment_email_config");
  if (!setting?.value) return null;
  const { config, storage } = decryptMailConfigSecrets(setting.value);
  reportPasswordStorage(storage);
  setDynamicMailConfig(config);
  return { config, storage };
};

export const getSavedEmailConfig = async () => {
  try {
    const emailConfigSetting = await readStoredEmailConfig();
    const { config: val, storage } = emailConfigSetting?.value
      ? decryptMailConfigSecrets(emailConfigSetting.value)
      : { config: dynamicMailConfig || {}, storage: {} };

    const imapPass = val.imap?.password || process.env.RECRUITMENT_EMAIL_PASSWORD || process.env.IMAP_PASSWORD;
    const smtpPass = val.smtp?.password || process.env.SMTP_PASS;
    const storageOf = (section, hasPassword) =>
      storage[section] && storage[section] !== "none"
        ? storage[section]
        : hasPassword ? "environment" : "none";

    return {
      officialEmail: val.officialEmail || process.env.RECRUITMENT_OFFICIAL_EMAIL || OFFICIAL_RECRUITMENT_EMAIL,
      // "ok" | "missing" | "invalid" | "restart-required" (never the key itself)
      encryptionKeyStatus: credentialKeyStatus(),
      imap: {
        host: val.imap?.host || process.env.RECRUITMENT_EMAIL_HOST || process.env.IMAP_HOST || "",
        port: Number(val.imap?.port || process.env.RECRUITMENT_EMAIL_PORT || process.env.IMAP_PORT || 993),
        secure: val.imap?.secure !== undefined ? Boolean(val.imap.secure) : true,
        user: val.imap?.user || process.env.RECRUITMENT_EMAIL_USER || process.env.IMAP_USER || OFFICIAL_RECRUITMENT_EMAIL,
        hasPassword: Boolean(imapPass),
        passwordStorage: storageOf("imap", Boolean(imapPass)),
        enabled: val.imap?.enabled !== undefined ? Boolean(val.imap.enabled) : (process.env.RECRUITMENT_EMAIL_ENABLED !== "false"),
      },
      smtp: {
        host: val.smtp?.host || process.env.SMTP_HOST || "",
        port: Number(val.smtp?.port || process.env.SMTP_PORT || 465),
        secure: val.smtp?.secure !== undefined ? Boolean(val.smtp.secure) : true,
        user: val.smtp?.user || process.env.SMTP_USER || OFFICIAL_RECRUITMENT_EMAIL,
        hasPassword: Boolean(smtpPass),
        passwordStorage: storageOf("smtp", Boolean(smtpPass)),
        enabled: val.smtp?.enabled !== undefined ? Boolean(val.smtp.enabled) : true,
      },
      sync: {
        enabled: val.sync?.enabled !== undefined ? Boolean(val.sync.enabled) : true,
        pollInterval: Number(val.sync?.pollInterval || process.env.RECRUITMENT_EMAIL_POLL_INTERVAL || 60000),
      },
    };
  } catch (error) {
    console.error("Failed to load saved email config:", error.message);
    return {
      officialEmail: OFFICIAL_RECRUITMENT_EMAIL,
      imap: {
        host: process.env.RECRUITMENT_EMAIL_HOST || process.env.IMAP_HOST || "",
        port: Number(process.env.RECRUITMENT_EMAIL_PORT || process.env.IMAP_PORT || 993),
        secure: true,
        user: process.env.RECRUITMENT_EMAIL_USER || process.env.IMAP_USER || OFFICIAL_RECRUITMENT_EMAIL,
        hasPassword: Boolean(process.env.RECRUITMENT_EMAIL_PASSWORD || process.env.IMAP_PASSWORD),
        enabled: process.env.RECRUITMENT_EMAIL_ENABLED !== "false",
      },
      smtp: {
        host: process.env.SMTP_HOST || "",
        port: Number(process.env.SMTP_PORT || 465),
        secure: true,
        user: process.env.SMTP_USER || OFFICIAL_RECRUITMENT_EMAIL,
        hasPassword: Boolean(process.env.SMTP_PASS),
        enabled: true,
      },
      sync: {
        enabled: true,
        pollInterval: Number(process.env.RECRUITMENT_EMAIL_POLL_INTERVAL || 60000),
      },
    };
  }
};

// A port must be a whole number from 1 to 65535, whatever the environment (QA S-9).
const assertValidMailPorts = (config) => {
  for (const [kind, label] of [["imap", "incoming (IMAP)"], ["smtp", "outgoing (SMTP)"]]) {
    const port = config[kind]?.port;
    if (port === undefined) continue;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw Object.assign(new Error(`Enter a valid ${label} port between 1 and 65535, for example ${kind === "imap" ? "993" : "465 or 587"}.`), { statusCode: 400, code: "INVALID_PAYLOAD" });
    }
  }
};

export const saveEmailConfig = async (newConfig = {}) => {
  // Checked first: a bad port is refused before anything is read or saved.
  assertValidMailPorts({
    imap: newConfig.imap?.port === undefined || newConfig.imap.port === "" ? {} : { port: Number(newConfig.imap.port) },
    smtp: newConfig.smtp?.port === undefined || newConfig.smtp.port === "" ? {} : { port: Number(newConfig.smtp.port) },
  });
  // Never encrypt with a key that the next restart will not load (see credentialCrypto).
  assertCredentialKeyCurrent();
  const existingSetting = await readStoredEmailConfig();
  // Passwords are compared and retained in plaintext in memory only; storage is encrypted.
  const { config: existingVal, storage } = decryptMailConfigSecrets(existingSetting?.value || {});

  const asBoolean = (value) => value === true || value === "true";
  const envSmtpPort = Number(process.env.SMTP_PORT || 465);
  const savedImap = {
    host: existingVal.imap?.host || process.env.RECRUITMENT_EMAIL_HOST || process.env.IMAP_HOST || "",
    port: Number(existingVal.imap?.port || process.env.RECRUITMENT_EMAIL_PORT || process.env.IMAP_PORT || 993),
    secure: existingVal.imap?.secure !== undefined ? asBoolean(existingVal.imap.secure) : true,
    user: existingVal.imap?.user || process.env.RECRUITMENT_EMAIL_USER || process.env.IMAP_USER || OFFICIAL_RECRUITMENT_EMAIL,
    password: existingVal.imap?.password || process.env.RECRUITMENT_EMAIL_PASSWORD || process.env.IMAP_PASSWORD || "",
  };
  const savedSmtp = {
    host: existingVal.smtp?.host || process.env.SMTP_HOST || "",
    port: Number(existingVal.smtp?.port || envSmtpPort),
    secure: existingVal.smtp?.secure !== undefined ? asBoolean(existingVal.smtp.secure) : envSmtpPort === 465,
    user: existingVal.smtp?.user || process.env.SMTP_USER || OFFICIAL_RECRUITMENT_EMAIL,
    password: existingVal.smtp?.password || process.env.SMTP_PASS || "",
  };

  // A stored password that cannot be decrypted must not be silently dropped (the key may
  // only be misconfigured); require it to be re-entered instead.
  for (const [section, label] of [["imap", "IMAP"], ["smtp", "SMTP"]]) {
    const requested = newConfig[section]?.password;
    const provided = typeof requested === "string" && requested.trim() && !requested.startsWith("••");
    if (storage[section] === "unreadable" && !provided) {
      throw Object.assign(
        new Error(`The stored ${label} password could not be decrypted; check RECRUITMENT_CREDENTIALS_KEY or enter the password again`),
        { code: "CREDENTIALS_UNREADABLE" },
      );
    }
  }

  // A blank/masked password keeps the saved one only if host, port, TLS mode and user are
  // all unchanged.
  const imapPassword = passwordForSavedSettings({
    requested: newConfig.imap || {}, saved: savedImap, defaultPort: 993, label: "IMAP",
  });
  const smtpPassword = passwordForSavedSettings({
    requested: newConfig.smtp || {}, saved: savedSmtp, defaultPort: 465, label: "SMTP",
  });

  const mergedConfig = {
    officialEmail: String(newConfig.officialEmail || existingVal.officialEmail || OFFICIAL_RECRUITMENT_EMAIL).trim(),
    imap: {
      host: String(newConfig.imap?.host || savedImap.host || "").trim(),
      port: Number(newConfig.imap?.port || savedImap.port || 993),
      secure: newConfig.imap?.secure !== undefined ? asBoolean(newConfig.imap.secure) : savedImap.secure,
      user: String(newConfig.imap?.user || savedImap.user || OFFICIAL_RECRUITMENT_EMAIL).trim(),
      password: imapPassword,
      enabled: newConfig.imap?.enabled !== undefined ? Boolean(newConfig.imap.enabled) : true,
    },
    smtp: {
      host: String(newConfig.smtp?.host || savedSmtp.host || "").trim(),
      port: Number(newConfig.smtp?.port || savedSmtp.port || 465),
      secure: newConfig.smtp?.secure !== undefined ? asBoolean(newConfig.smtp.secure) : savedSmtp.secure,
      user: String(newConfig.smtp?.user || savedSmtp.user || OFFICIAL_RECRUITMENT_EMAIL).trim(),
      password: smtpPassword,
      enabled: newConfig.smtp?.enabled !== undefined ? Boolean(newConfig.smtp.enabled) : true,
    },
    sync: {
      enabled: newConfig.sync?.enabled !== undefined ? Boolean(newConfig.sync.enabled) : true,
      pollInterval: Math.max(Number(newConfig.sync?.pollInterval || 60000), 10000),
    },
  };

  assertValidMailPorts(mergedConfig);

  // The live server only connects to public mail servers on mail ports.
  for (const kind of ["imap", "smtp"]) {
    const { host, port } = mergedConfig[kind];
    if (host) await assertMailTargetAllowed({ host, port, kind });
  }

  // Encrypt before anything is written; throws CREDENTIALS_KEY_REQUIRED (nothing stored)
  // when a password would otherwise be saved without RECRUITMENT_CREDENTIALS_KEY.
  const storedConfig = encryptMailConfigSecrets(mergedConfig);

  let settingId = existingSetting?.id;
  if (existingSetting) {
    await recruitmentFirestore.update("recruitmentSettings", existingSetting.id, {
      value: storedConfig,
    });
  } else {
    settingId = (await recruitmentFirestore.create("recruitmentSettings", {
      key: "recruitment_email_config",
      value: storedConfig,
    })).id;
  }

  // Read the record back and prove it decrypts, with the key a restart will load, to the
  // passwords just saved. On any mismatch the previous stored value is put back so a
  // recoverable ciphertext is never replaced by an unreadable one.
  const verified = decryptMailConfigSecrets((await readStoredEmailConfig())?.value || {});
  const mismatch = ["imap", "smtp"].filter((section) =>
    (verified.config[section]?.password || "") !== (mergedConfig[section].password || ""));
  if (mismatch.length) {
    if (existingSetting) {
      await recruitmentFirestore.update("recruitmentSettings", settingId, { value: existingSetting.value });
    }
    throw Object.assign(
      new Error(`Saved ${mismatch.map((s) => s.toUpperCase()).join(" and ")} password could not be verified; nothing was changed. Check RECRUITMENT_CREDENTIALS_KEY and restart the server.`),
      { code: "CREDENTIALS_VERIFY_FAILED" },
    );
  }

  setDynamicMailConfig(mergedConfig);

  // Restart email polling if enabled and configured
  stopEmailPolling();
  if (mergedConfig.sync.enabled && mergedConfig.imap.enabled) {
    startEmailPolling();
  }

  return getSavedEmailConfig();
};

/**
 * Strip quoted reply content from email body
 * Keeps only the new message text
 */
const stripQuotedReply = (text) => {
  if (!text) return text;
  const lines = text.split(/\r?\n/);
  let cutIndex = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    // Gmail style: "On <date>, <person> wrote:"
    if (/^On\b.*wrote:\s*$/i.test(line)) {
      cutIndex = i;
      break;
    }
    
    // Outlook style: "----- Original Message -----"
    if (/^-{2,}\s*Original Message\s*-{2,}/i.test(line)) {
      cutIndex = i;
      break;
    }
    
    // Classic quoted lines: "> text"
    if (/^>/.test(line)) {
      cutIndex = i;
      break;
    }
  }

  if (cutIndex === -1) return text.trim();
  return lines.slice(0, cutIndex).join("\n").trim();
};

const MAX_STORED_BODY = 20_000;
const RESUME_EXTENSIONS = RESUME_FILE_EXTENSIONS;
// .doc cannot be parsed, but it still marks a message as a likely application.
const CV_SIGNAL_EXTENSIONS = [...RESUME_EXTENSIONS];

const extensionOf = (fileName = "") => {
  const dot = fileName.lastIndexOf(".");
  return dot === -1 ? "" : fileName.slice(dot).toLowerCase();
};

// Readable text from an HTML-only email (scripts, styles and tags removed).
const htmlToText = (html) => String(html || "")
  .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
  .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6])>/gi, "\n")
  .replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/gi, " ")
  .replace(/&lt;/gi, "<")
  .replace(/&gt;/gi, ">")
  .replace(/&quot;/gi, "\"")
  .replace(/&#39;/gi, "'")
  .replace(/&amp;/gi, "&")
  .replace(/[ \t]+/g, " ")
  .replace(/ *\n */g, "\n")
  .replace(/\n{3,}/g, "\n\n")
  .trim();

const bodyTextOf = (parsed) =>
  (typeof parsed.text === "string" && parsed.text.trim()) ? parsed.text : htmlToText(parsed.html);

// Document attachments sent as files (inline images such as signature logos do not count).
const documentAttachments = (parsed) => (parsed.attachments || []).filter((attachment) =>
  attachment.contentDisposition !== "inline" &&
  CV_SIGNAL_EXTENSIONS.includes(extensionOf(attachment.filename || "")));

// Whole-word recruitment terms, matched against the subject and the text (or HTML) body.
const RECRUITMENT_PATTERNS = [
  /\bapplica(?:tion|nt)s?\b/, /\bappl(?:y|ying|ied)\b/, /\bcvs?\b/, /\br[eé]sum[eé]s?\b/,
  /\bcurriculum vitae\b/, /\bjobs?\b/, /\bpositions?\b/, /\bvacanc(?:y|ies)\b/, /\bcareers?\b/,
  /\bemployment\b/, /\binterested in\b/, /\binterview(?:s|ed|ing)?\b/, /\bhiring\b/,
  /\brecruit(?:ment|ing|er)?\b/,
];

/**
 * Check if email appears to be recruitment-related.
 * A message is kept when it comes from a known candidate (a reply needs no keywords),
 * mentions a recruitment term in its subject or body (plain-text or HTML), or carries a
 * CV-type document attachment.
 */
const isRecruitmentEmail = (parsed, { knownCandidate = false } = {}) => {
  if (knownCandidate) return true;
  const haystack = `${parsed.subject || ""}\n${bodyTextOf(parsed)}`.toLowerCase();
  if (RECRUITMENT_PATTERNS.some((pattern) => pattern.test(haystack))) return true;
  return documentAttachments(parsed).length > 0;
};

// Bounces and copies of the mailbox's own messages are never candidate mail.
const isAutomatedOrOwnMessage = (address, mailboxUser) =>
  address === String(mailboxUser || "").trim().toLowerCase() ||
  /^(mailer-daemon|postmaster)@/i.test(address);

/**
 * Validate CV attachments before anything is stored. Returns upload-ready files whose
 * type, signature and size are valid. A CV whose text cannot be read (scanned PDF, .doc) is
 * still kept, with empty text, so HR can review it and enter the details by hand.
 */
const prepareResumeAttachments = async (parsed, messageId) => {
  const prepared = [];
  for (const attachment of documentAttachments(parsed)) {
    const fileName = attachment.filename || "attachment";
    if (!RESUME_EXTENSIONS.includes(extensionOf(fileName))) continue;
    try {
      const base64 = Buffer.from(attachment.content || []).toString("base64");
      const contentType = attachment.contentType || "application/octet-stream";
      const { bytes, extension } = await screenResumeUpload({ fileName, base64, contentType });
      const { text } = await extractResumeTextSafely(bytes, extension);
      // `text` stays in memory only (for the candidate's name); it is never logged.
      prepared.push({ fileName, base64, contentType, text, sourceIndex: (parsed.attachments || []).indexOf(attachment) });
    } catch (error) {
      // File names and contents are personal data; log only the reason code.
      console.warn(`[Email Intake] CV attachment skipped in ${messageId}: ${error.code || "invalid file"}`);
    }
  }
  return prepared;
};

const findCandidateByEmail = async (normalizedEmail) => {
  if (!normalizedEmail) return null;
  // Candidates are stored with lower-case addresses; the scan covers older records.
  const [exact] = await recruitmentFirestore.list("recruitmentCandidates", { email: normalizedEmail, limit: 1 });
  if (exact) return exact;
  const candidates = await recruitmentFirestore.list("recruitmentCandidates", { limit: 1000 });
  return candidates.find((candidate) =>
    String(candidate.email || "").toLowerCase().trim() === normalizedEmail) || null;
};

// One candidate per email address. Candidate creation reserves the address atomically, so
// when two emails from the same person are processed at once the loser reuses the winner.
// `nameFound` is what the CV / email text say ({ cv, body }); the sender's display name is
// never used. An existing candidate's name is upgraded or flagged, never silently replaced.
const findOrCreateCandidate = async (normalizedEmail, nameFound = {}) => {
  const existing = await findCandidateByEmail(normalizedEmail);
  if (existing) return { candidate: await applyNameEvidence(existing, nameFound), created: false };
  try {
    return { candidate: await createCandidateFromEmail(normalizedEmail, nameFound), created: true };
  } catch (error) {
    if (error.code !== "DUPLICATE_RECORD") throw error;
    const winner = await findCandidateByEmail(normalizedEmail);
    if (!winner) throw error;
    return { candidate: await applyNameEvidence(winner, nameFound), created: false };
  }
};

// Name evidence from one email: the first CV with a usable name, and the email text.
const nameEvidence = ({ cvTexts = [], bodyText = "" }) => ({
  cv: cvTexts.map((text) => extractNameFromCv(text)).find(Boolean) || null,
  body: extractNameFromEmailBody(bodyText),
});

const applyNameEvidence = async (candidate, nameFound) => {
  const changes = resolveCandidateName({ current: candidate, found: nameFound });
  if (!changes) return candidate;
  return recruitmentFirestore.update("recruitmentCandidates", candidate.id, changes, { internal: true });
};

const createCandidateFromEmail = (normalizedEmail, nameFound) =>
  recruitmentFirestore.create("recruitmentCandidates", {
    ...resolveCandidateName({ found: nameFound }),
    email: normalizedEmail,
    source: "Email",
    status: "New",
    phone: null,
    location: null,
    skills: [],
    experience: null,
    education: null,
  }, { internal: true });

/**
 * Match candidate to job based on email content
 */
const matchCandidateToJob = async (parsed) => {
  const jobs = await recruitmentFirestore.list("recruitmentJobs", {});
  return matchJobForEmail({ subject: parsed.subject, text: bodyTextOf(parsed), jobs });
};

/**
 * Find or create the application for a candidate and job (one per candidate and job, also
 * under concurrent intake). Returns { application, created }.
 */
const findOrCreateApplication = async (candidate, job, emailRecord, { hasCv = true } = {}) => {
  const findExisting = async () =>
    (await recruitmentFirestore.list("recruitmentApplications", { candidateId: candidate.id }))
      .find((app) => app.jobId === job.id) || null;
  const existing = await findExisting();
  if (existing) return { application: existing, created: false };
  try {
    const application = await recruitmentFirestore.create("recruitmentApplications", {
      candidateId: candidate.id,
      jobId: job.id,
      status: "Pending",
      source: "Email",
      appliedAt: emailRecord.receivedAt || new Date().toISOString(),
      notes: `Application received via email${hasCv ? "" : " without a CV"}: ${emailRecord.subject || ""}`.slice(0, 1000),
    });
    return { application, created: true };
  } catch (error) {
    if (error.code !== "DUPLICATE_RECORD") throw error;
    const winner = await findExisting();
    if (!winner) throw error;
    return { application: winner, created: false };
  }
};

/**
 * Queue AI analysis for a stored resume. The pending-analysis processor reads the text
 * from the resume record, so it is not copied here (that could exceed the payload limit).
 */
const queueAIAnalysis = async ({ candidate, application, job, resume }) => {
  try {
    return await recruitmentFirestore.create("recruitmentAiResults", {
      candidateId: candidate.id,
      applicationId: application?.id || null,
      resumeId: resume.resumeId,
      jobId: job?.id || null,
      resumeAttachmentId: resume.attachmentId,
      jobRole: job?.title || "General Application",
      status: "Pending",
      screeningMode: "auto-email",
    });
  } catch (error) {
    console.error(`[Email Intake] Could not queue AI analysis for resume ${resume.resumeId}: ${error.code || error.message}`);
    return null;
  }
};

const validDate = (value) => {
  const date = value instanceof Date ? value : new Date(value || Date.now());
  return Number.isFinite(date.getTime()) ? date : new Date();
};

const addressesOf = (field) => (Array.isArray(field) ? field : [field])
  .flatMap((entry) => entry?.value || [])
  .map((entry) => String(entry.address || "").trim().toLowerCase())
  .filter(Boolean)
  .slice(0, 20);

// Every attachment is listed on the email (name, type, size). Inline images such as
// signature logos are not. Only validated CV files are stored; the rest say why not.
const attachmentList = (parsed) => (parsed.attachments || [])
  .map((attachment, index) => ({ attachment, index }))
  .filter(({ attachment }) => attachment.contentDisposition !== "inline")
  .slice(0, 20)
  .map(({ attachment, index }) => ({
    sourceIndex: index,
    fileName: String(attachment.filename || "attachment").slice(0, 200),
    contentType: String(attachment.contentType || "application/octet-stream").slice(0, 100),
    size: Number(attachment.size) || (attachment.content?.length ?? 0),
    attachmentId: null,
    resumeId: null,
    note: RESUME_EXTENSIONS.includes(extensionOf(attachment.filename || ""))
      ? "Not stored: the file could not be validated"
      : "Not stored: only PDF, DOCX and TXT files are kept",
  }));

const storedAttachmentList = (list) => list.map(({ sourceIndex, ...item }) => item);

/**
 * Store incoming email record (server-only fields are written with { internal: true }).
 */
const storeIncomingEmail = (parsed, messageId, { senderEmail, candidateId, thread, attachments, mailboxId, mailboxAddress, source, sourceReason }) =>
  recruitmentFirestore.create("recruitmentEmailReplies", {
    providerMessageId: messageId,
    fromEmail: senderEmail,
    fromName: String(parsed.from?.value?.[0]?.name || "").slice(0, 200),
    toEmail: addressesOf(parsed.to)[0] || "",
    toEmails: addressesOf(parsed.to),
    ccEmails: addressesOf(parsed.cc),
    inReplyTo: String(parsed.inReplyTo || "").slice(0, 500) || null,
    references: (Array.isArray(parsed.references) ? parsed.references : String(parsed.references || "").split(/\s+/))
      .filter(Boolean).slice(-20),
    threadId: thread.threadId,
    mailboxId,
    mailboxAddress,
    source,
    sourceReason,
    attachments: storedAttachmentList(attachments),
    subject: String(parsed.subject || "").slice(0, 500),
    body: stripQuotedReply(bodyTextOf(parsed)).slice(0, MAX_STORED_BODY),
    receivedAt: validDate(parsed.date).toISOString(),
    candidateId: candidateId || null,
    applicationId: null,
    isRead: false,
    processingStatus: "Processing",
    processedAt: null,
  }, { internal: true });

const markEmail = (emailRecord, changes) =>
  recruitmentFirestore.update("recruitmentEmailReplies", emailRecord.id, {
    ...changes,
    processedAt: new Date().toISOString(),
  }, { internal: true });

const BOUNCE_SUBJECT = /^(delivery status notification|undeliverable|undelivered mail|mail delivery (failed|subsystem)|returned mail|failure notice|delivery has failed)/i;
const isBounceMessage = (parsed, senderEmail) =>
  /^(mailer-daemon|postmaster)@/i.test(senderEmail) || BOUNCE_SUBJECT.test(String(parsed.subject || "").trim());

// Message-IDs of our original email inside a bounce (headers, the report text, or the
// returned message attachment).
const bounceMessageIds = (parsed) => {
  const ids = new Set();
  const add = (value) => String(value || "").match(/<[^<>\s@]+@[^<>\s@]+>/g)?.forEach((id) => ids.add(id));
  add(parsed.inReplyTo);
  (Array.isArray(parsed.references) ? parsed.references : [parsed.references]).forEach(add);
  const texts = [parsed.text, parsed.html, ...(parsed.attachments || [])
    .filter((item) => /message\/(rfc822|delivery-status)|text\/rfc822-headers/i.test(item.contentType || ""))
    .map((item) => Buffer.from(item.content || []).toString("utf8"))];
  for (const text of texts) {
    for (const match of String(text || "").matchAll(/message-id:\s*(<[^<>\s]+>)/gi)) ids.add(match[1]);
  }
  return [...ids];
};

const handleBounce = async (parsed) => {
  const { markCampaignBounce } = await import("./recruitmentCampaignService.js");
  let matched = false;
  for (const id of bounceMessageIds(parsed)) {
    if (await markCampaignBounce(id)) matched = true;
    const sent = await recruitmentFirestore.mailbox.findSentByMessageId(id);
    for (const row of sent) {
      await recruitmentFirestore.mailbox.updateSent(row.id, { status: "Bounced", error: "The recipient's mail server returned the email (bounced)" });
      matched = true;
    }
  }
  return matched;
};

/**
 * Process a single email message.
 * Every recruitment-related message is stored for the Mail Inbox first; CV intake
 * (candidate, application, resume, AI queue, notification) follows. Logs carry message
 * IDs and outcome codes only, never addresses or message content.
 *
 * Options used by the mailbox sync (emailRoutingService.js):
 * - storeAll: a message that does not look like recruitment mail is still stored in the Central
 *   Inbox (status "Not recruitment"); it only starts no candidate, application or reply.
 * - history: an earlier message found when a mailbox is first checked. It is stored (status
 *   "Imported") but starts nothing: no candidate, application, alert or automatic reply.
 */
export const processEmail = async (parsed, messageId, {
  mailboxUser = "", mailboxId = MAIN_ACCOUNT_ID, storeAll = false, history = false,
} = {}) => {
  const receivingMailboxId = String(mailboxId || MAIN_ACCOUNT_ID).trim() || MAIN_ACCOUNT_ID;
  let emailRecord = null;
  let resuming = false;
  try {
    const sender = parsed.from?.value?.[0] || {};
    const senderEmail = String(sender.address || "").trim().toLowerCase();
    if (!senderEmail) return { skipped: true, reason: "no-sender" };
    const source = classifyEmailSource(parsed, senderEmail);
    // A bounce report for one of our emails marks that delivery Bounced (never "Sent").
    if (isBounceMessage(parsed, senderEmail)) {
      const matched = await handleBounce(parsed);
      if (matched || /^(mailer-daemon|postmaster)@/i.test(senderEmail)) return { skipped: true, reason: matched ? "bounce-recorded" : "bounce-unmatched" };
    }
    if (isAutomatedOrOwnMessage(senderEmail, mailboxUser)) return { skipped: true, reason: "automated-or-own" };

    const existing = await recruitmentFirestore.list("recruitmentEmailReplies", { providerMessageId: messageId, limit: 100 });
    const matching = existing.find((row) => row.mailboxId === receivingMailboxId);
    const legacyMain = receivingMailboxId === MAIN_ACCOUNT_ID && existing.find((row) => !row.mailboxId);
    const duplicate = matching || legacyMain;
    if (duplicate) {
      if (["Processing", "Failed"].includes(duplicate.processingStatus)) {
        emailRecord = duplicate;
        resuming = true;
      } else if (history) {
        // An earlier message that is already stored: nothing to do, and nothing is sent.
        return { skipped: true, reason: "duplicate" };
      } else if (duplicate.processingStatus === "Processed" && duplicate.applicationId) {
        try {
          const acknowledgement = await sendApplicationAcknowledgement(duplicate.applicationId, { emailRecordId: duplicate.id });
          return { success: true, emailId: duplicate.id, acknowledgement, resumed: true };
        } catch (error) {
          console.error(`[Email Intake] Could not resume acknowledgement for ${messageId}: ${error.code || "error"}`);
          return { error: error.message };
        }
      } else {
        return { skipped: true, reason: "duplicate" };
      }
    }

    // A reply to one of our emails (or to earlier candidate mail) joins that conversation and
    // is always kept, even without recruitment keywords.
    const thread = await recruitmentFirestore.mailbox.resolveInboundThread({
      messageId,
      inReplyTo: parsed.inReplyTo,
      references: parsed.references,
      mailboxId: receivingMailboxId,
    });
    // The sender's candidate, or the candidate of the conversation being answered (a reply can
    // come from another address); never a second candidate for the same conversation.
    const knownCandidate = await findCandidateByEmail(senderEmail) ||
      (thread.candidateId ? await getOrNull("recruitmentCandidates", thread.candidateId) : null);
    const recruitment = isRecruitmentEmail(parsed, { knownCandidate: Boolean(knownCandidate) || thread.related });
    if (!recruitment && !storeAll) return { skipped: true, reason: "not-recruitment" };

    const attachmentRecords = attachmentList(parsed);
    if (!emailRecord) {
      try {
        emailRecord = await storeIncomingEmail(parsed, messageId, {
          senderEmail,
          candidateId: knownCandidate?.id || thread.candidateId || null,
          thread,
          attachments: attachmentRecords,
          mailboxId: receivingMailboxId,
          mailboxAddress: mailboxUser,
          source: source.source,
          sourceReason: source.reason,
        });
      } catch (error) {
        // Another poller (this or another backend instance) stored this message first.
        if (error.code === "DUPLICATE_RECORD") return { skipped: true, reason: "duplicate" };
        throw error;
      }
    }

    if (thread.campaignMessageId) {
      const { markCampaignReply } = await import("./recruitmentCampaignService.js");
      await markCampaignReply(thread.campaignMessageId, emailRecord.id);
    }

    // Kept in the Central Inbox for HR, but it starts no automatic work.
    if (history || !recruitment) {
      await markEmail(emailRecord, {
        processingStatus: history ? "Imported" : "Not recruitment",
        processingNote: history
          ? "An earlier message found when this mailbox was first checked; no automatic action was taken"
          : "Does not look like a job application; no automatic action was taken",
      });
      return { success: true, emailId: emailRecord.id, candidate: knownCandidate, imported: history, stored: true };
    }

    const attachments = await prepareResumeAttachments(parsed, messageId);
    const job = await matchCandidateToJob(parsed);
    if (!attachments.length && !job) {
      // Neither a CV nor an open job: keep the message for HR, who can link it to a job.
      await markEmail(emailRecord, {
        processingStatus: "Needs Review",
        processingNote: knownCandidate
          ? "Message from an existing candidate"
          : thread.related ? "Reply in an existing conversation" : "No CV attachment found",
      });
      return { success: true, emailId: emailRecord.id, candidate: knownCandidate };
    }

    const nameFound = nameEvidence({ cvTexts: attachments.map((item) => item.text), bodyText: bodyTextOf(parsed) });
    const { candidate, created: candidateCreated } = knownCandidate
      ? { candidate: await applyNameEvidence(knownCandidate, nameFound), created: false }
      : await findOrCreateCandidate(senderEmail, nameFound);

    const resumes = [];
    for (const attachment of attachments) {
      try {
        const uploaded = await recruitmentFirestore.upload({
          ...attachment,
          candidateId: candidate.id,
          mailboxId: receivingMailboxId,
        });
        resumes.push({ resumeId: uploaded.resumeId, attachmentId: uploaded.id, reused: Boolean(uploaded.reused), hasText: Boolean(String(attachment.text || "").trim()) });
        const record = attachmentRecords.find((item) => item.sourceIndex === attachment.sourceIndex);
        if (record) Object.assign(record, { attachmentId: uploaded.id, resumeId: uploaded.resumeId, note: null });
      } catch (error) {
        console.error(`[Email Intake] CV could not be stored for ${messageId}: ${error.code || "error"}`);
      }
    }

    if (!resumes.length && !job) {
      // A CV was attached but could not be stored, and no job matched. A candidate created
      // just for this email is rolled back; an existing candidate is left untouched.
      if (candidateCreated) {
        try { await recruitmentFirestore.remove("recruitmentCandidates", candidate.id); }
        catch (error) { console.error(`[Email Intake] Could not roll back candidate for ${messageId}: ${error.code || "error"}`); }
      }
      await markEmail(emailRecord, {
        candidateId: knownCandidate?.id || null,
        processingStatus: "Needs Review",
        processingNote: "CV could not be stored",
      });
      return { success: true, emailId: emailRecord.id, candidate: knownCandidate, resumes };
    }

    // An email naming an open job is an application for it, with or without a CV. Creating
    // the application also creates its Hiring Alert (see recruitmentService.create).
    const applicationResult = job
      ? await findOrCreateApplication(candidate, job, emailRecord, { hasCv: resumes.length > 0 })
      : null;
    const application = applicationResult?.application || null;
    if (application) {
      for (const resume of resumes) {
        await recruitmentFirestore.update("recruitmentResumes", resume.resumeId, {
          applicationId: application.id,
          jobId: job.id,
        });
      }
    }

    const aiResults = [];
    // A CV without readable text is kept for HR review but not sent for AI analysis.
    for (const resume of resumes.filter((item) => !item.reused && item.hasText)) {
      const aiResult = await queueAIAnalysis({ candidate, application, job, resume });
      if (aiResult) aiResults.push(aiResult);
    }

    const cvNote = attachments.length && !resumes.length ? "Application received; the CV attachment could not be stored" : "Application received without a CV";
    await markEmail(emailRecord, {
      candidateId: candidate.id,
      attachments: storedAttachmentList(attachmentRecords),
      applicationId: application?.id || null,
      processingStatus: application ? "Processed" : "Needs Review",
      processingNote: !application
        ? "No open job matched; assign a job manually"
        : applicationResult.created
          ? (resumes.length ? null : cvNote)
          : resumes.length
            ? "New CV added to an existing application"
            : thread.related ? "Reply in an existing conversation" : "Message about an existing application",
    });

    // A CV without an application has no application alert, so raise one for it here.
    if (!application) {
      try {
        // FIX: Never display null or undefined candidate names
        const candidateName = candidate.name || "Unnamed candidate";
        await createRecruitmentNotification({
          type: "new_cv",
          category: "application",
          title: "New CV Received",
          message: `New CV received from ${candidateName}; no open job matched, assign one to create an application`,
          candidateId: candidate.id,
          resumeId: resumes[0].resumeId,
        });
      } catch {
        // Already logged by the notification service; the email and CV are stored.
      }
    }

    // A new application is acknowledged once (if acknowledgements are switched on).
    let acknowledgement = null;
    if (applicationResult?.created || (resuming && application)) {
      try {
        acknowledgement = await sendApplicationAcknowledgement(application.id, { emailRecordId: emailRecord.id });
      } catch (error) {
        console.error(`[Email Intake] Acknowledgement for application ${application.id} failed: ${error.code || "error"}`);
      }
    }

    console.log(`[Email Intake] Stored ${messageId}: candidate=${candidate.id}, application=${application?.id || "none"}, resumes=${resumes.length}`);
    return { success: true, emailId: emailRecord.id, candidate, application, job, resumes, aiResults, acknowledgement };

  } catch (error) {
    console.error(`[Email Intake] Failed to process ${messageId}: ${error.code || ""} ${error.message}`);
    if (emailRecord) {
      try {
        await markEmail(emailRecord, {
          processingStatus: "Failed",
          processingNote: "Automatic processing failed; review this message manually",
        });
      } catch { /* the original error is reported below */ }
    }
    return { error: error.message, errorCode: error.code ?? null };
  }
};

/**
 * Poll mailbox for new recruitment emails
 */
// Only one poll runs at a time in this process. A caller that arrives while a poll is in
// progress (interval tick, manual sync, restart after a settings save) shares its result
// instead of opening a second IMAP session over the same messages.
let activePoll = null;
export const pollRecruitmentEmails = () => {
  activePoll ||= runPoll().finally(() => { activePoll = null; });
  return activePoll;
};

const TRANSIENT_NETWORK_CODES = new Set(["ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EPIPE", "NoConnection", "CONNECT_TIMEOUT", "GREEN_TIMEOUT"]);
export const isTransientNetworkError = (error) => !error?.authenticationFailed
  && (TRANSIENT_NETWORK_CODES.has(error?.code) || /before secure TLS connection|socket disconnected|socket hang up/i.test(error?.message || ""));
const retryDelayMs = () => (process.env.NODE_ENV === "test" ? 5 : 2000);

const runPoll = async () => {
  const config = getRecruitmentMailConfig();

  if (!config.enabled) {
    console.log("[Email Poll] Recruitment email polling is disabled");
    return { skipped: true, reason: "disabled", processedCount: 0, skippedCount: 0, errorCount: 0 };
  }

  if (!isRecruitmentEmailConfigured()) {
    const msg = "Recruitment email is not configured (missing credentials)";
    console.log("[Email Poll] ✗ " + msg);
    return { skipped: true, reason: "not-configured", processedCount: 0, skippedCount: 0, errorCount: 0, error: msg };
  }

  console.log(`[Email Poll] Starting IMAP authentication...`);
  console.log(`[Email Poll]   Server: ${config.host}:${config.port} (SSL/TLS=${config.secure})`);
  console.log(`[Email Poll]   User: ${config.user}`);

  const credentials = [{ user: config.user, password: config.password }];
  const openClient = () => {
    const opened = new ImapFlow({
      host: config.host,
      port: config.port,
      // TLS is mandatory: direct TLS, or STARTTLS required before login.
      ...imapTlsOptions(config),
      auth: { user: config.user, pass: config.password },
      logger: false,
    });
    // Late socket errors are emitted as events; without a listener they crash the process.
    opened.on("error", (error) => {
      console.error("[Email Poll] IMAP client error:", scrubSecrets(error?.message || "unknown", credentials));
    });
    return opened;
  };
  let client = openClient();

  try {
    try {
      await client.connect();
    } catch (error) {
      // A dropped connection is tried once more; a refused password is not.
      if (!isTransientNetworkError(error)) throw error;
      console.log(`[Email Poll] Connection dropped (${error.code || "network"}); trying once more`);
      client.close?.();
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs()));
      client = openClient();
      await client.connect();
    }
    console.log("[Email Poll] ✓ IMAP connection established");
    
    const lock = await client.getMailboxLock("INBOX");
    console.log("[Email Poll] ✓ INBOX lock acquired");
    
    try {
      const since = new Date();
      since.setDate(since.getDate() - config.sinceDays);
      
      const uids = await client.search({ since });

      if (!uids || uids.length === 0) {
        console.log(`[Email Poll] ✓ Sync complete: No new messages since ${since.toISOString()}`);
        await updateSyncStatus({ success: true, processedCount: 0, skippedCount: 0, errorCount: 0, isPollingEnabled: true });
        return { success: true, processedCount: 0, skippedCount: 0, errorCount: 0 };
      }

      console.log(`[Email Poll] ✓ Found ${uids.length} message(s) since ${since.toISOString()}`);

      let processedCount = 0;
      let skippedCount = 0;
      let errorCount = 0;
      const errorDetails = [];

      for (const uid of uids) {
        try {
          const message = await client.fetchOne(uid, { source: true });
          if (!message?.source) {
            console.log(`[Email Poll] ⊘ Skipping UID ${uid}: no source`);
            skippedCount++;
            continue;
          }

          const parsed = await simpleParser(message.source);
          const messageId = parsed.messageId || `${config.user}-uid${uid}`;

          const result = await processEmail(parsed, messageId, {
            mailboxUser: config.user,
            mailboxId: MAIN_ACCOUNT_ID,
          });

          if (result.skipped) {
            skippedCount++;
            console.log(`[Email Poll] ⊘ Skipped UID ${uid}: ${result.reason}`);
          } else if (result.error) {
            errorCount++;
            errorDetails.push(`UID${uid}: ${result.error}`);
            console.error(`[Email Poll] ✗ Error processing UID ${uid}: ${result.error}`);
          } else if (result.success) {
            processedCount++;
            console.log(`[Email Poll] ✓ Stored UID ${uid} in Mail Inbox: email=${result.emailId}, candidate=${result.candidate?.id || "none"}`);
          }

        } catch (error) {
          errorCount++;
          errorDetails.push(`UID${uid}: ${error.message}`);
          console.error(`[Email Poll] ✗ Failed to fetch/parse message ${uid}: ${error.message}`);
        }
      }

      const pollSuccess = errorCount === 0;
      const pollError = errorDetails.length > 0 ? errorDetails.slice(0, 5).join("; ") : null;

      await updateSyncStatus({
        success: pollSuccess,
        processedCount,
        skippedCount,
        errorCount,
        error: pollError,
        isPollingEnabled: true,
      });

      const status = pollSuccess ? "✓ SUCCESS" : "⚠ PARTIAL";
      console.log(`[Email Poll] ${status} Processed: ${processedCount}, Skipped: ${skippedCount}, Errors: ${errorCount}`);

      return {
        success: pollSuccess,
        processedCount,
        skippedCount,
        errorCount,
        error: pollError,
      };

    } finally {
      lock.release();
      console.log("[Email Poll] INBOX lock released");
    }

  } catch (error) {
    // Server replies can quote what the client sent; scrub before logging or storing.
    const detail = scrubSecrets(
      [error.message, error.responseText].filter(Boolean).join(": ") || "Connection failed",
      credentials,
    );
    console.error("[Email Poll] ✗ IMAP connection failed:", detail);
    console.error("[Email Poll]   Error Code:", error.code);
    console.error("[Email Poll]   Server:", `${config.host}:${config.port}`);

    const errorMsg = `IMAP connection failed to ${config.host}:${config.port} for ${config.user}: ${detail}`;
    
    await updateSyncStatus({
      success: false,
      error: errorMsg,
      errorCount: 1,
      processedCount: 0,
      skippedCount: 0,
      isPollingEnabled: true,
    });
    
    // Don't throw - this allows the polling loop to continue
    return {
      success: false,
      error: errorMsg,
      errorCount: 1,
      processedCount: 0,
      skippedCount: 0,
    };
  } finally {
    try {
      if (client.usable) {
        await client.logout();
        console.log("[Email Poll] ✓ IMAP connection closed");
      } else {
        client.close();
      }
    } catch (e) {
      // Ignore logout errors
    }
  }
};

/**
 * Update sync status record
 * 
 * IMPORTANT: This tracks CUMULATIVE metrics across all syncs,
 * but processedCount/skippedCount/errorCount should reflect OVERALL totals,
 * while individual poll results show THIS poll's results.
 */
const updateSyncStatus = async (status) => {
  try {
    const settings = await recruitmentFirestore.list("recruitmentSettings", {});
    let syncStatusSetting = settings.find(s => s.key === "email_sync_status");
    const existingStatus = syncStatusSetting?.value || {};

    const now = new Date().toISOString();
    
    // For cumulative counts: add THIS poll's results to PREVIOUS totals
    // This way we track the total across all syncs, not just last poll
    const statusData = {
      lastSyncStartedAt: now,
      lastSyncCompletedAt: now, // Always update to reflect attempt
      // A sync that reached the mailbox and found nothing new is still a successful one.
      lastSuccessfulSyncAt: status.success ? now : existingStatus.lastSuccessfulSyncAt || null,
      lastError: status.error || null,
      lastErrorTime: status.error ? now : null,
      
      // Cumulative totals across all polls
      totalProcessedCount: (existingStatus.totalProcessedCount || 0) + (status.processedCount || 0),
      totalSkippedCount: (existingStatus.totalSkippedCount || 0) + (status.skippedCount || 0),
      totalErrorCount: (existingStatus.totalErrorCount || 0) + (status.errorCount || 0),
      
      // Last poll's results (for monitoring current poll)
      lastPollProcessedCount: status.processedCount || 0,
      lastPollSkippedCount: status.skippedCount || 0,
      lastPollErrorCount: status.errorCount || 0,
      
      syncStatus: status.success && !status.error ? "Success" : "Failed",
      isPollingEnabled: status.isPollingEnabled !== undefined ? status.isPollingEnabled : existingStatus.isPollingEnabled !== false,
      // The last failures are kept (a later successful poll clears lastError), so the cause of
      // errors counted in the totals stays visible. Addresses are masked; at most 20 entries.
      recentErrors: status.error || status.errorCount
        ? [...(existingStatus.recentErrors || []), {
          at: now,
          count: status.errorCount || 1,
          detail: String(status.error || "Unknown error").replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<address>").slice(0, 500),
        }].slice(-20)
        : existingStatus.recentErrors || [],
      errorCountSince: existingStatus.errorCountSince || existingStatus.lastSyncStartedAt || now,
    };

    if (syncStatusSetting) {
      await recruitmentFirestore.update("recruitmentSettings", syncStatusSetting.id, {
        value: statusData,
      });
    } else {
      await recruitmentFirestore.create("recruitmentSettings", {
        key: "email_sync_status",
        value: statusData,
      });
    }

  } catch (error) {
    console.error("Failed to update sync status:", error.message);
  }
};

/**
 * Get current sync status
 */
export const getEmailSyncStatus = async () => {
  try {
    const settings = await recruitmentFirestore.list("recruitmentSettings", {});
    const syncStatusSetting = settings.find(s => s.key === "email_sync_status");

    if (!syncStatusSetting) {
      return {
        configured: isRecruitmentEmailConfigured(),
        enabled: getRecruitmentMailConfig().enabled,
        lastSyncStartedAt: null,
        lastSyncCompletedAt: null,
        lastSuccessfulSyncAt: null,
        lastError: null,
        lastErrorTime: null,
        totalProcessedCount: 0,
        totalSkippedCount: 0,
        totalErrorCount: 0,
        lastPollProcessedCount: 0,
        lastPollSkippedCount: 0,
        lastPollErrorCount: 0,
        syncStatus: "Never Run",
        isPollingEnabled: true,
      };
    }

    // For backward compatibility, also return simplified "counts"
    const status = syncStatusSetting.value;
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const recentErrors = Array.isArray(status.recentErrors) ? status.recentErrors : [];
    return {
      configured: isRecruitmentEmailConfigured(),
      enabled: getRecruitmentMailConfig().enabled,
      ...status,
      recentErrors: recentErrors.slice(-10).reverse(),
      // Errors in polls of the last 24 hours (the totals count every error since tracking began).
      errorsLast24h: recentErrors.filter((entry) => Date.parse(entry.at) >= dayAgo).reduce((sum, entry) => sum + (Number(entry.count) || 1), 0),
      // Backward compat aliases
      processedCount: status.totalProcessedCount || status.processedCount || 0,
      skippedCount: status.totalSkippedCount || status.skippedCount || 0,
      errorCount: status.totalErrorCount || status.errorCount || 0,
    };

  } catch (error) {
    console.error("Failed to get sync status:", error.message);
    return {
      configured: isRecruitmentEmailConfigured(),
      enabled: getRecruitmentMailConfig().enabled,
      error: error.message,
    };
  }
};

/**
 * Test mailbox connection
 */
// The saved password is only ever sent to the saved host and user (resolveMailTestConfig);
// testing any other server requires the caller to supply that server's password.
export const testMailboxConnection = async (customConfig = null) => {
  const config = resolveMailTestConfig({
    requested: customConfig || {},
    saved: getRecruitmentMailConfig(),
    defaultPort: 993,
    label: "IMAP",
  });
  return testImapConnection(config);
};

const sameAccount = (a, b) =>
  String(a.host || "").trim().toLowerCase() === String(b.host || "").trim().toLowerCase() &&
  String(a.user || "").trim().toLowerCase() === String(b.user || "").trim().toLowerCase();

// Outgoing (SMTP) mailbox settings. The saved settings (decrypted in memory by
// loadSavedMailConfig) are used as a unit; the SMTP_* environment variables apply only when
// no SMTP server has been saved. The environment password is never combined with a
// different saved server or account.
export const getMainSmtpConfig = () => {
  const env = {
    host: process.env.SMTP_HOST || "",
    port: Number(process.env.SMTP_PORT || 465),
    user: process.env.SMTP_USER || "",
    password: process.env.SMTP_PASS || "",
  };
  const smtp = dynamicMailConfig?.smtp;
  if (!smtp?.host) {
    return { ...env, secure: env.port === 465, enabled: true, source: env.host ? "environment" : "none" };
  }
  const port = Number(smtp.port || 465);
  const saved = { host: smtp.host, user: smtp.user || "" };
  return {
    host: smtp.host,
    port,
    secure: smtp.secure !== undefined ? smtp.secure !== false : port === 465,
    user: saved.user,
    password: smtp.password || (sameAccount(saved, env) ? env.password : ""),
    enabled: smtp.enabled !== false,
    source: "saved",
  };
};

// The account recruitment email is sent from: the main mailbox above, or the additional account
// selected by an explicit mailbox ID. With no ID, the old Settings switch is retained for
// manual/legacy send paths. Switching outgoing email off in the settings stops every account.
export const getRecruitmentSmtpConfig = (mailboxId = null) => {
  const main = getMainSmtpConfig();
  if (mailboxId === MAIN_ACCOUNT_ID) return { ...main, mailboxId: MAIN_ACCOUNT_ID };
  const account = mailboxId ? senderAccountById(mailboxId) : activeSenderAccount();
  if (!account) return { ...main, mailboxId: MAIN_ACCOUNT_ID };
  const inbox = getRecruitmentMailConfig().user || main.user;
  return {
    host: account.host,
    port: Number(account.port),
    secure: account.secure !== false,
    user: account.user,
    password: account.password,
    getAccessToken: account.getAccessToken,
    enabled: main.enabled,
    source: "account",
    mailboxId: account.id,
    replyTo: account.user || inbox || "",
  };
};

// True when recruitment email can actually be delivered: an enabled SMTP server with a
// host, user and a usable (decrypted) password.
export const isRecruitmentSmtpConfigured = (mailboxId = null) => {
  const smtp = getRecruitmentSmtpConfig(mailboxId);
  return Boolean(smtp.enabled && smtp.host && smtp.user && (smtp.password || smtp.getAccessToken));
};

// Auto-start polling if not in test environment
let pollingInterval = null;
let initialPollTimer = null;
let isPollingInitialized = false;

/**
 * Initialize and start email polling with Firebase credentials
 * This is async to load credentials from Firebase before polling
 */
export const initializeEmailPolling = async () => {
  console.log("[Email Polling] Initializing email polling system...");
  
  if (process.env.NODE_ENV === "test") {
    console.log("[Email Polling] Polling disabled in test environment");
    isPollingInitialized = true;
    return;
  }

  try {
    // Load saved configuration from Firebase
    console.log("[Email Polling] Loading saved email configuration from Firebase...");
    // Decrypts stored passwords into memory only (see loadSavedMailConfig).
    const loaded = await loadSavedMailConfig();

    if (loaded) {
      console.log("[Email Polling] ✓ Found saved email configuration in Firebase");
      const { config } = loaded;
      console.log(`[Email Polling] Configuration loaded:`);
      console.log(`  - IMAP Host: ${config.imap?.host}`);
      console.log(`  - IMAP Enabled: ${config.imap?.enabled}`);
      console.log(`  - SMTP Host: ${config.smtp?.host}`);
      console.log(`  - SMTP Enabled: ${config.smtp?.enabled}`);
      console.log(`  - Sync Enabled: ${config.sync?.enabled}`);
      console.log(`  - Poll Interval: ${config.sync?.pollInterval}ms`);
    } else {
      console.log("[Email Polling] ✗ No saved email configuration found in Firebase");
    }
  } catch (error) {
    console.error("[Email Polling] ✗ Error loading configuration from Firebase:", error.message);
  }

  isPollingInitialized = true;

  // Now start polling if configured
  startEmailPolling();
};

export const startEmailPolling = () => {
  console.log("[Email Polling] Attempting to start polling...");
  
  if (!isPollingInitialized) {
    // Serverless hosting never starts a timer: the scheduled job (backgroundMail) syncs there.
    console.log("[Email Polling] No timer on this server. Automatic sync runs only where the scheduled mail job or a long-running server is deployed.");
    return;
  }

  if (process.env.NODE_ENV === "test") {
    console.log("[Email Polling] Polling disabled in test environment");
    return;
  }

  // A development machine must not read the real mailbox and act on it by itself.
  if (!backgroundJobsAllowed()) {
    console.log("[Email Polling] Not started: background jobs are off on this development machine (ENABLE_BACKGROUND_JOBS=true turns them on)");
    return;
  }

  if (!isRecruitmentEmailConfigured()) {
    console.log("[Email Polling] ✗ Polling not started: mailbox not configured (missing host, user, or password)");
    return;
  }

  const config = getRecruitmentMailConfig();

  if (!config.enabled) {
    console.log("[Email Polling] ✗ Polling not started: disabled in configuration");
    return;
  }

  if (pollingInterval) {
    console.log("[Email Polling] ⚠ Polling already running (skipping duplicate start)");
    return;
  }

  console.log(`[Email Polling] ✓ Starting recruitment email polling`);
  console.log(`[Email Polling]   Server: ${config.host}:${config.port}`);
  console.log(`[Email Polling]   User: ${config.user}`);
  console.log(`[Email Polling]   Poll Interval: ${config.pollInterval}ms`);

  const poll = async () => {
    try {
      const { syncAllMailboxes } = await import("./emailRoutingService.js");
      await syncAllMailboxes();
      await processEmailOutbox();
    } catch (error) {
      console.error("[Email Polling] Error during poll cycle:", error.message);
    }
  };

  // Initial poll after short delay
  initialPollTimer = setTimeout(() => { initialPollTimer = null; poll(); }, 2000);

  // Schedule recurring polls
  pollingInterval = setInterval(poll, config.pollInterval);
};

// One poll cycle, for hosts that run it on a schedule (Cloud Functions) instead of a timer.
export const pollMailboxOnce = async () => {
  if (process.env.NODE_ENV === "test") return;
  await loadSavedMailConfig();
  const { syncAllMailboxes } = await import("./emailRoutingService.js");
  await syncAllMailboxes();
  await processEmailOutbox();
};

export const processEmailOutbox = async () => {
  const { processEmailOutbox: processOutbox } = await import("./emailOutboxService.js");
  return processOutbox({
    smtpResolver: (mailboxId) => getRecruitmentSmtpConfig(mailboxId),
    sendFn: sendRecruitmentMail,
  });
};

export const stopEmailPolling = () => {
  // Also cancel a start-up poll that has not fired yet.
  if (initialPollTimer) {
    clearTimeout(initialPollTimer);
    initialPollTimer = null;
  }
  if (pollingInterval) {
    clearInterval(pollingInterval);
    pollingInterval = null;
    console.log("[Email Polling] ✓ Email polling stopped");
  }
};

// ---------------------------------------------------------------------------------------
// Outgoing recruitment email: delivery, acknowledgements, interview invitations
// ---------------------------------------------------------------------------------------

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

export const startSendRecord = async ({ channel, recipient, subject = "", message, uid }) => {
  const send = await recruitmentFirestore.create("recruitmentBulkSends", {
    channel,
    status: "Sending",
    subject,
    message,
    createdByUid: uid,
    recipientCount: 1,
  }, { internal: true });
  const recipientRecord = await recruitmentFirestore.create("recruitmentBulkSendRecipients", {
    sendId: send.id,
    recipient,
    status: "Sending",
  });
  return { sendId: send.id, recipientId: recipientRecord.id };
};

export const finishSendRecord = async ({
  sendId, recipientId, status, error, providerMessageId, providerConversationId, providerContactId, providerStatus,
}) => {
  await Promise.all([
    recruitmentFirestore.update("recruitmentBulkSends", sendId, { status }),
    recruitmentFirestore.update("recruitmentBulkSendRecipients", recipientId, {
      status,
      ...(error ? { error } : {}),
      ...(providerMessageId ? { providerMessageId } : {}),
      ...(providerConversationId ? { providerConversationId } : {}),
      ...(providerContactId ? { providerContactId } : {}),
      ...(providerStatus ? { providerStatus } : {}),
    }, { internal: true }),
  ]);
};

const findCandidateForAddress = async (email) => findCandidateByEmail(String(email || "").trim().toLowerCase());

/**
 * Sends (or, for a dry run, only records) one individual recruitment email: replies,
 * forwards, manual emails and automated emails. Each is stored in recruitmentSentEmails with
 * its recipient, candidate, job, conversation, type and delivery status. Bulk campaigns do
 * not use this (see recruitmentCampaignService). A dry run is stored as "Simulated"; nothing
 * is sent. "Sent" means the SMTP server accepted the message.
 * Returns { status: "Sent" | "Failed" | "Simulated", ... }.
 */
export const deliverRecruitmentEmail = async ({
  to, toName = "", candidateId = null, subject, text, user, dryRun = false, thread = {}, testMetadata = {},
  emailType = "Manual email", jobId = null, mailboxId = null, outbox = false, outboxKey = null, completion = null, outboxForce = false,
}) => {
  const candidate = candidateId ? null : await findCandidateForAddress(to);
  const sentFields = {
    toEmail: String(to).trim(),
    toName: toName || candidate?.name || "",
    candidateId: candidateId || candidate?.id || null,
    jobId,
    emailType,
    subject,
    body: text,
    ...thread,
    sentByUid: user?.uid || null,
    sentByName: user?.name || (user ? "" : "HRMS (automatic)"),
    testMetadata,
    mailboxId,
  };
  const smtp = getRecruitmentSmtpConfig(mailboxId);
  const effectiveMailboxId = mailboxId || smtp.mailboxId || MAIN_ACCOUNT_ID;
  sentFields.mailboxId = effectiveMailboxId;
  sentFields.fromDisplayName = fromNameFor(smtp);
  if (dryRun) {
    const sent = await recruitmentFirestore.mailbox.recordSent({ ...sentFields, deliveryMode: "simulated", status: "Simulated" });
    return { status: "Simulated", delivered: false, dryRun: true, sendId: sent.id, sentEmailId: sent.id };
  }

  const messageId = newMessageId(smtp.user);
  const sent = await recruitmentFirestore.mailbox.recordSent({
    ...sentFields,
    fromEmail: smtp.user,
    providerMessageId: messageId,
    deliveryMode: "smtp",
    status: "Sending",
  });
  if (outbox) {
    const { enqueueAndSendEmail } = await import("./emailOutboxService.js");
    return enqueueAndSendEmail({
      key: outboxKey || `email:${sent.id}`,
      mailboxId: effectiveMailboxId,
      to,
      subject,
      text,
      thread,
      messageId,
      sentEmailId: sent.id,
      completion,
      force: outboxForce,
      smtp,
      sendFn: sendRecruitmentMail,
    });
  }
  try {
    await sendRecruitmentMail({
      to, subject, text, smtp, messageId, inReplyTo: thread.inReplyTo, references: thread.references,
    });
    await recruitmentFirestore.mailbox.updateSent(sent.id, { status: "Sent" });
    await writeAuditEntry("adminAuditLog", {
      action: "EMAIL_DELIVERY_SENT",
      performedBy: user?.name || user?.uid || "HRMS",
      details: { mailboxId: effectiveMailboxId, emailType, sentEmailId: sent.id, status: "Sent" },
    });
    return { status: "Sent", delivered: true, sentEmailId: sent.id };
  } catch (error) {
    // sendRecruitmentMail already scrubbed the message; scrub again against all saved credentials.
    console.error(`Recruitment email delivery failed (sent email ${sent.id}, ${error.failure?.category || "unknown"}): ${scrubSecrets(error.message, savedMailCredentials())}`);
    // The stored and returned reason is a fixed sentence with SMTP status codes only.
    const reason = error.failure?.reason || "Email provider delivery failed";
    await recruitmentFirestore.mailbox.updateSent(sent.id, { status: "Failed", error: reason, failureCategory: error.failure?.category || "unknown" });
    await writeAuditEntry("adminAuditLog", {
      action: "EMAIL_DELIVERY_FAILED",
      performedBy: user?.name || user?.uid || "HRMS",
      details: { mailboxId: effectiveMailboxId, emailType, sentEmailId: sent.id, status: "Failed", failureCategory: error.failure?.category || "unknown" },
    });
    return { status: "Failed", delivered: false, sentEmailId: sent.id, reason, failureCategory: error.failure?.category || "unknown" };
  }
};

const getOrNull = async (table, id) => {
  if (!id) return null;
  try { return await recruitmentFirestore.get(table, id); } catch { return null; }
};

// Thread details for writing to `candidateId` as a reply to their email (`emailId`, or their
// newest one), so the message joins that conversation in Inbox/Sent and in their mail client.
// `applicationId` makes the application's own email win over the candidate's newest email, so a
// manual "Send now" goes out from the mailbox that received THAT application (QA R4-2).
const replyThreadFor = async ({ emailId, candidateId, applicationId = null, requireMailbox = false }) => {
  let targetId = emailId;
  if (!targetId && candidateId) {
    const emails = (await recruitmentFirestore.list("recruitmentEmailReplies", { candidateId }))
      .filter((email) => !email.deletedAt)
      .sort((a, b) => String(b.receivedAt || "").localeCompare(String(a.receivedAt || "")));
    const own = applicationId ? emails.find((email) => email.applicationId === applicationId) : null;
    targetId = (own || emails[0])?.id;
  }
  if (!targetId) return {};
  try {
    const reply = await recruitmentFirestore.mailbox.prepareReply(RECEIVED, targetId);
    return {
      threadId: reply.threadId,
      inReplyTo: reply.inReplyTo,
      references: reply.references,
      mailboxId: reply.mailboxId,
      inReplyToEmailId: targetId,
      inReplyToKind: RECEIVED,
    };
  } catch (error) {
    if (requireMailbox) throw error;
    return {};
  }
};

const notSent = (reason, extra = {}) => ({ status: "Not sent", reason, sentEmailId: null, at: new Date().toISOString(), ...extra });
const isValidEmail = (value) => /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/.test(String(value || "").trim());

// Values shared by every automated email about an application.
// `mailboxId`: a mailbox with its own company name signs the message with that name (QA R4-3).
const applicationValues = async ({ templates, candidate, job, application, mailboxId = null }) => {
  const [company, settings] = await Promise.all([templates.companyName(), templates.getAutomationSettings()]);
  return {
    candidate_name: candidate?.name || "",
    job_title: job?.title || "",
    company_name: brandingForMailbox(mailboxId).companyName || company,
    application_date: formatDate(application?.appliedAt || application?.createdAt),
    hr_contact: settings.hrContact,
  };
};

// The delivery record kept for every automated email (on the record or event it belongs to).
const deliveryRecord = (base, result, extra = {}) => ({
  ...base,
  status: result.status,
  reason: result.status === "Failed" ? result.reason || "Email provider delivery failed" : null,
  sentEmailId: result.sentEmailId || null,
  at: new Date().toISOString(),
  ...extra,
});

/**
 * Sends the application acknowledgement for one application, at most once. Automatic calls
 * (no `user`) respect the automation's on/off switch; HR can send it manually with `user`.
 * The outcome is stored on the application as `acknowledgement`.
 */
export const sendApplicationAcknowledgement = async (applicationId, { emailRecordId = null, user = null, dryRun = false, origin = null } = {}) => {
  const templates = recruitmentFirestore.templates;
  const template = await templates.get("application_acknowledgement");
  const application = await recruitmentFirestore.get("recruitmentApplications", applicationId);
  const base = { eventType: "application_received", templateKind: template.kind, templateVersion: template.version };
  const record = async (state) => {
    await templates.completeNotice("recruitmentApplications", applicationId, "acknowledgement", { ...base, ...state });
    return { ...base, ...state };
  };
  if (["Sent", "Simulated"].includes(application.acknowledgement?.status)) {
    return { status: "Skipped", reason: "An acknowledgement was already sent for this application" };
  }
  const thread = await replyThreadFor({
    emailId: emailRecordId,
    candidateId: application.candidateId,
    applicationId,
    requireMailbox: Boolean(emailRecordId),
  });
  if (!user && !template.enabled) return record(notSent("Automatic acknowledgements are turned off"));
  if (!dryRun && !isRecruitmentSmtpConfigured(thread.mailboxId || null)) return record(notSent("SMTP email delivery is not configured"));
  const candidate = await getOrNull("recruitmentCandidates", application.candidateId);
  if (!isValidEmail(candidate?.email)) return record(notSent("Missing or invalid candidate email address"));
  const job = await getOrNull("recruitmentJobs", application.jobId);
  // Department-wise questions (when HR switched them on): the message is built from the job's
  // department. A department without finished questions is never sent a generic or another
  // department's message; HR is told to configure it instead.
  const questionPlan = await recruitmentFirestore.ackQuestions.plan({ job });
  if (questionPlan.status === "needs_configuration") {
    const wasFlagged = application.acknowledgement?.status === "Needs configuration" && application.acknowledgement?.reason === questionPlan.reason;
    const state = await record({ status: "Needs configuration", reason: questionPlan.reason, sentEmailId: null, at: new Date().toISOString(), mode: "department_questions", department: questionPlan.department || job?.department || null });
    if (!wasFlagged) {
      try {
        await createRecruitmentNotification({
          type: "acknowledgement_needs_configuration", category: "application", title: "Acknowledgement needs configuration",
          message: `No acknowledgement was sent to ${candidate.name || "a candidate"}: ${questionPlan.reason}`,
          candidateId: candidate.id, jobId: job?.id || null, applicationId,
        });
      } catch (error) { console.error(`[Acknowledgement] HR notification failed: ${error.code || "error"}`); }
    }
    return state;
  }
  // The assessment for the applied position, when HR switched assessments on (or assigned one by
  // hand). A position without a published questionnaire is still acknowledged, without a link, and
  // HR is told so it can be sent later from the Assessments page.
  const assessments = recruitmentFirestore.assessments;
  const assessmentPlan = await assessments.plan({ application, job });
  const link = assessmentPlan.status === "ready" ? assessmentEmail({ applicationId, plan: assessmentPlan, requestOrigin: origin }) : null;
  if (assessmentPlan.status === "ready" && !link) return record(notSent("The app's web address (APP_URL) is not configured, so the assessment link cannot be made"));
  let rendered;
  try {
    const values = { ...(await applicationValues({ templates, candidate, job, application, mailboxId: thread.mailboxId || null })), ...(link?.values || {}) };
    rendered = questionPlan.status === "ready"
      ? renderAcknowledgement({ common: questionPlan.common, questions: questionPlan.questions, subject: template.subject, values })
      : renderEmailStrict(template, values);
    if (link) rendered = withAssessmentSection(rendered, assessmentPlan.settings.emailSection, link.values);
  } catch (error) {
    if (error.code === "MISSING_VALUES") {
      // A missing name is the common case: say what to do, and remember it so that saving the
      // name sends the acknowledgement by itself (QA R4-4).
      if (error.missing?.includes("candidate_name") && error.missing.length === 1) {
        return record(notSent("The candidate's name is not known yet. Save the name on the candidate's profile and the acknowledgement will be sent automatically.", { missing: ["candidate_name"] }));
      }
      return record(notSent(error.message));
    }
    throw error;
  }

  const claim = await templates.claimNotice("recruitmentApplications", applicationId, "acknowledgement");
  if (!claim.claimed) return { status: "Skipped", reason: "An acknowledgement was already sent for this application" };
  const attempts = claim.record.acknowledgement?.attempts ? claim.record.acknowledgement.attempts + 1 : 1;
  try {
    // The link is stored before the email leaves, so it works the moment it arrives.
    if (link) {
      await assessments.assign({ application, job, user });
      await assessments.addLink(applicationId, link.hash, { by: user ? user.name || "HR" : "HRMS (automatic)", how: "Link added to the acknowledgement email" });
    }
    const completionState = {
      recipient: candidate.email,
      subject: rendered.subject,
      attempts,
      lastAttemptAt: new Date().toISOString(),
      sentBy: user ? user.name || user.uid || null : "automatic",
      ...(questionPlan.status === "ready" ? { mode: "department_questions", department: questionPlan.department, questionCount: questionPlan.questions.length } : {}),
      ...(link ? { assessmentLink: true } : {}),
    };
    const result = await deliverRecruitmentEmail({
      to: candidate.email, toName: candidate.name, candidateId: candidate.id, subject: rendered.subject, text: rendered.body,
      user, dryRun, thread, mailboxId: thread.mailboxId || null,
      emailType: "Application acknowledgement", jobId: job?.id || null,
      outbox: true,
      outboxKey: `acknowledgement:${applicationId}`,
      outboxForce: Boolean(user),
      completion: {
        collection: "recruitmentApplications",
        id: applicationId,
        field: "acknowledgement",
        base,
        state: completionState,
      },
    });
    const saved = await record(deliveryRecord(base, result, completionState));
    if (assessmentPlan.status === "needs_configuration") {
      try {
        await createRecruitmentNotification({
          type: "assessment_needs_configuration", category: "application", title: "Assessment needs a questionnaire",
          message: `${candidate.name || "A candidate"} was acknowledged without an assessment link. ${assessmentPlan.reason}.`,
          candidateId: candidate.id, jobId: job?.id || null, applicationId,
        });
      } catch (error) { console.error(`[Assessment] HR notification failed: ${error.code || "error"}`); }
    }
    // The questions that were asked are kept with the application so HR can record the answers.
    if (questionPlan.status === "ready" && ["Sent", "Simulated"].includes(result.status) && questionPlan.questions.length) {
      try {
        await recruitmentFirestore.ackQuestions.openRequest({ application, candidate, job, planResult: questionPlan, sentEmailId: result.sentEmailId || null, simulated: result.status === "Simulated" });
      } catch (error) { console.error(`[Acknowledgement] could not open the response record: ${error.code || "error"}`); }
    }
    return saved;
  } catch (error) {
    await record({ status: "Failed", reason: "The acknowledgement could not be sent", sentEmailId: null, at: new Date().toISOString(), attempts });
    throw error;
  }
};

/**
 * HR emails a candidate their assessment link (first time, or again). The assessment must be
 * assigned. Each send makes a new link; earlier ones keep working. A second send needs `resend`.
 * The outcome is stored on the assessment as `invitation`.
 */
export const sendAssessmentInvitation = async (applicationId, { user = null, dryRun = false, resend = false, origin = null } = {}) => {
  const templates = recruitmentFirestore.templates;
  const assessments = recruitmentFirestore.assessments;
  const template = await templates.get("assessment_invitation");
  const application = await recruitmentFirestore.get("recruitmentApplications", applicationId);
  const { record: assessment } = await assessments.get(applicationId);
  if (!assessment || assessment.status === "Cancelled") return { status: "Not sent", reason: "Assign a questionnaire first" };
  if (assessment.attempts.some((attempt) => attempt.submittedAt) && assessment.attempts.length >= assessment.content.maxAttempts + (assessment.extraAttempts || 0)) {
    return { status: "Not sent", reason: "The candidate has no attempt left. Allow another attempt first." };
  }
  const base = { eventType: "assessment_invitation", templateKind: template.kind, templateVersion: template.version };
  const record = async (state) => {
    await templates.completeNotice("recruitmentAssessments", applicationId, "invitation", { ...base, ...state });
    return { ...base, ...state };
  };
  const thread = await replyThreadFor({ candidateId: application.candidateId, applicationId });
  if (!dryRun && !isRecruitmentSmtpConfigured(thread.mailboxId || null)) return record(notSent("SMTP email delivery is not configured"));
  const candidate = await getOrNull("recruitmentCandidates", application.candidateId);
  if (!isValidEmail(candidate?.email)) return record(notSent("Missing or invalid candidate email address"));
  const job = await getOrNull("recruitmentJobs", application.jobId);
  const settings = await assessments.getSettings();
  // The expiry written in the email is the one the new link will have.
  const link = assessmentEmail({ applicationId, plan: { settings, existing: assessment, timeLimitMinutes: assessment.content.timeLimitMinutes }, requestOrigin: origin });
  if (!link) return record(notSent("The app's web address (APP_URL) is not configured, so the assessment link cannot be made"));
  let rendered;
  try {
    rendered = renderEmailStrict(template, { ...(await applicationValues({ templates, candidate, job, application, mailboxId: thread.mailboxId || null })), ...link.values });
  } catch (error) {
    if (error.code === "MISSING_VALUES") return record(notSent(error.message));
    throw error;
  }
  const claim = await templates.claimNotice("recruitmentAssessments", applicationId, "invitation", { allowResend: resend });
  if (!claim.claimed) return { status: "Skipped", reason: claim.reason === "in-progress" ? "The invitation is being sent" : "The invitation was already sent; use Send again" };
  const attempts = (claim.record.invitation?.attempts || 0) + 1;
  try {
    await assessments.addLink(applicationId, link.hash, { by: user?.name || "HR", how: resend ? "Invitation sent again" : "Invitation sent" });
    // A retry of a failed send replaces the queued message; only a new send after a delivered one
    // is a new message, so an old failed copy is never delivered alongside it.
    const previous = claim.record.invitation;
    const round = ["Sent", "Simulated"].includes(previous?.status) ? (previous.round || 1) + 1 : previous?.round || 1;
    const completionState = { round, recipient: candidate.email, subject: rendered.subject, attempts, lastAttemptAt: new Date().toISOString(), sentBy: user?.name || user?.uid || null };
    const result = await deliverRecruitmentEmail({
      to: candidate.email, toName: candidate.name, candidateId: candidate.id, subject: rendered.subject, text: rendered.body,
      user, dryRun, thread, mailboxId: thread.mailboxId || null,
      emailType: "Assessment invitation", jobId: job?.id || null,
      outbox: true,
      outboxKey: `assessment:${applicationId}:${round}`,
      outboxForce: true,
      completion: { collection: "recruitmentAssessments", id: applicationId, field: "invitation", base, state: completionState },
    });
    return record(deliveryRecord(base, result, completionState));
  } catch (error) {
    await record({ status: "Failed", reason: "The invitation could not be sent", sentEmailId: null, at: new Date().toISOString(), attempts });
    throw error;
  }
};

/**
 * After HR saves a candidate's name: sends the acknowledgements that were held back only because
 * the name was missing (QA R4-4). Automatic rules apply, so nothing is sent while automatic
 * acknowledgements are switched off. Returns the applications that were tried.
 */
export const retryNameHeldAcknowledgements = async (candidateId, { dryRun = false } = {}) => {
  const applications = await recruitmentFirestore.list("recruitmentApplications", { candidateId, limit: 100 });
  const tried = [];
  for (const application of applications) {
    const held = application.acknowledgement;
    if (held?.status !== "Not sent" || !held.missing?.includes("candidate_name")) continue;
    try {
      const result = await sendApplicationAcknowledgement(application.id, { dryRun });
      tried.push({ applicationId: application.id, status: result.status });
    } catch (error) {
      console.error(`[Acknowledgement] retry after name saved failed: ${error.code || "error"}`);
      tried.push({ applicationId: application.id, status: "Failed" });
    }
  }
  return tried;
};

/**
 * Sends the interview invitation for one interview, using the interview's current details.
 * Re-sending (e.g. after a reschedule) needs `resend`. Missing mandatory details (date, time,
 * mode, location) stop the invitation. The outcome is stored on the interview as `invitation`.
 */
export const sendInterviewInvitation = async (interviewId, { user = null, dryRun = false, resend = false } = {}) => {
  const templates = recruitmentFirestore.templates;
  const interview = await recruitmentFirestore.get("recruitmentInterviews", interviewId);
  const template = await templates.get("interview_invitation");
  const base = { eventType: "interview_scheduled", templateKind: template.kind, templateVersion: template.version };
  const record = async (state) => {
    await templates.completeNotice("recruitmentInterviews", interviewId, "invitation", { ...base, ...state });
    return { ...base, ...state };
  };
  if (interview.status === "Cancelled") {
    throw Object.assign(new Error("This interview was cancelled; no invitation can be sent"), { code: "INVALID_PAYLOAD" });
  }
  const candidate = await getOrNull("recruitmentCandidates", interview.candidateId);
  if (!candidate) throw Object.assign(new Error("Choose a candidate for this interview before sending an invitation"), { code: "INVALID_PAYLOAD" });
  const missingDetails = [
    !Number.isFinite(Date.parse(interview.scheduledAt)) && "date and time",
    !interview.mode && "interview mode",
    !String(interview.location || "").trim() && "meeting link, address or phone number",
  ].filter(Boolean);
  if (missingDetails.length) return record(notSent(`Missing interview details: ${missingDetails.join(", ")}`));
  if (!isValidEmail(candidate.email)) return record(notSent("Missing or invalid candidate email address"));
  if (!dryRun && !isRecruitmentSmtpConfigured()) return record(notSent("SMTP email delivery is not configured"));

  // The job comes only from this interview's own application (never another application of
  // the same candidate). When it cannot be found the invitation says exactly why.
  const application = await getOrNull("recruitmentApplications", interview.applicationId);
  if (application && application.candidateId !== interview.candidateId) {
    return record(notSent("The application linked to this interview belongs to another candidate"));
  }
  const jobId = interview.jobId || application?.jobId || null;
  const job = await getOrNull("recruitmentJobs", jobId);
  if (placeholdersIn(`${template.subject}\n${template.body}`).includes("job_title") && !job?.title) {
    if (!interview.applicationId) {
      return record(notSent("No job application is linked to this interview, so the invitation cannot name the job. Schedule it from the candidate's application for that job"));
    }
    if (!application) return record(notSent("The application linked to this interview no longer exists, so the invitation cannot name the job"));
    return record(notSent("The job for this interview's application no longer exists (it may have been deleted), so the invitation cannot name the job"));
  }
  const [company, settings] = await Promise.all([templates.companyName(), templates.getAutomationSettings()]);
  let rendered;
  try {
    rendered = renderEmailStrict(template, interviewValues({
      interview,
      candidateName: candidate.name || "",
      jobTitle: job?.title || "",
      companyName: company,
      hrContact: settings.hrContact,
    }));
  } catch (error) {
    if (error.code === "MISSING_VALUES") return record(notSent(error.message));
    throw error;
  }

  const claim = await templates.claimNotice("recruitmentInterviews", interviewId, "invitation", { allowResend: resend });
  if (!claim.claimed) {
    return { status: "Skipped", reason: claim.reason === "in-progress" ? "An invitation is being sent" : "An invitation was already sent; use Resend" };
  }
  const attempts = (Number(claim.record.invitation?.attempts) || 0) + 1;
  try {
    const thread = await replyThreadFor({ candidateId: candidate.id });
    const result = await deliverRecruitmentEmail({
      to: candidate.email, toName: candidate.name, candidateId: candidate.id, subject: rendered.subject, text: rendered.body,
      user, dryRun, thread, emailType: "Interview invitation", jobId: job?.id || null,
    });
    return record(deliveryRecord(base, result, {
      recipient: candidate.email, subject: rendered.subject, attempts, lastAttemptAt: new Date().toISOString(),
      sentBy: user ? user.name || user.uid || null : "automatic",
      scheduledAtSent: interview.scheduledAt,
      outdated: false,
    }));
  } catch (error) {
    await record({ status: "Failed", reason: "The invitation could not be sent", sentEmailId: null, at: new Date().toISOString(), attempts });
    throw error;
  }
};

// ---- Shortlist / rejection notifications (recruitment events, see recruitmentService.update) ----

const EVENT_COLLECTION = "recruitmentEvents";

/**
 * Sends the email for one recruitment event, at most once. The event document is the
 * delivery record: status Pending -> Sending -> Sent / Failed / Not sent / Simulated, with
 * attempts, last attempt time, recipient, subject and template version. With `retry`, a
 * Failed or Not sent event is attempted again; a Sent event never is.
 */
export const processRecruitmentEvent = async (eventId, { user = null, dryRun = false, retry = false } = {}) => {
  const templates = recruitmentFirestore.templates;
  const ref = recruitmentFirestore.rawCollection(EVENT_COLLECTION).doc(eventId);
  const snapshot = await ref.get();
  if (!snapshot.exists) throw Object.assign(new Error("Recruitment event was not found"), { code: "NOT_FOUND" });
  const event = { id: snapshot.id, ...snapshot.data() };
  if (!retry && event.status !== "Pending") return { status: "Skipped", reason: `Already ${event.status}` };
  if (retry && !["Failed", "Not sent", "Pending"].includes(event.status)) {
    return { status: "Skipped", reason: event.status === "Sending" ? "This email is being sent" : "This email was already sent" };
  }
  const template = await templates.get(event.templateKind);
  const record = async (state) => {
    await templates.completeNotice(EVENT_COLLECTION, eventId, "delivery", state);
    await ref.set({ status: state.status, updatedAt: new Date().toISOString() }, { merge: true });
    return state;
  };
  const base = { templateKind: template.kind, templateVersion: template.version };
  // The decision to send is made by the switch at the time of the status change; HR can
  // still send a disabled one deliberately with `user` (manual send / retry).
  if (!user && !template.enabled) return record({ ...base, ...notSent(`The "${template.label}" automation is turned off`) });
  const application = await getOrNull("recruitmentApplications", event.applicationId);
  if (!application) return record({ ...base, ...notSent("The application no longer exists") });
  if (String(application.status || "").toLowerCase() !== String(event.toStatus || "").toLowerCase()) {
    return record({ ...base, ...notSent(`The application is no longer ${event.toStatus}`) });
  }
  const candidate = await getOrNull("recruitmentCandidates", event.candidateId || application.candidateId);
  if (!isValidEmail(candidate?.email)) return record({ ...base, ...notSent("Missing or invalid candidate email address") });
  if (!dryRun && !isRecruitmentSmtpConfigured()) return record({ ...base, ...notSent("SMTP email delivery is not configured") });
  const job = await getOrNull("recruitmentJobs", event.jobId || application.jobId);
  let rendered;
  try {
    rendered = renderEmailStrict(template, await applicationValues({ templates, candidate, job, application }));
  } catch (error) {
    if (error.code === "MISSING_VALUES") return record({ ...base, ...notSent(error.message) });
    throw error;
  }

  // Claim the event atomically so concurrent processors cannot both send it.
  const claimed = await recruitmentFirestore.rawTransaction(async (transaction) => {
    const latest = (await transaction.get(ref)).data() || {};
    const stale = latest.status === "Sending" && Date.now() - Date.parse(latest.claimedAt || 0) > 10 * 60 * 1000;
    const allowed = latest.status === "Pending" || (retry && ["Failed", "Not sent"].includes(latest.status)) || stale;
    if (!allowed) return null;
    const timestamp = new Date().toISOString();
    const attempts = (Number(latest.attempts) || 0) + 1;
    transaction.set(ref, { status: "Sending", claimedAt: timestamp, attempts, lastAttemptAt: timestamp }, { merge: true });
    return { attempts };
  });
  if (!claimed) return { status: "Skipped", reason: "This email was already sent or is being sent" };
  try {
    const thread = await replyThreadFor({ candidateId: candidate.id });
    const result = await deliverRecruitmentEmail({
      to: candidate.email, toName: candidate.name, candidateId: candidate.id, subject: rendered.subject, text: rendered.body,
      user, dryRun, thread, emailType: template.label, jobId: job?.id || null,
    });
    return record(deliveryRecord(base, result, {
      recipient: candidate.email, subject: rendered.subject, attempts: claimed.attempts, lastAttemptAt: new Date().toISOString(),
      sentBy: user ? user.name || user.uid || null : "automatic",
    }));
  } catch (error) {
    await record({ ...base, status: "Failed", reason: "The email could not be sent", attempts: claimed.attempts, at: new Date().toISOString() });
    throw error;
  }
};

// Sends every Pending event (optionally only those for one application). Used right after
// a status change and by the background sweep, so an email is not lost if the request ends.
export const processPendingRecruitmentEvents = async ({ applicationId = null } = {}) => {
  const query = recruitmentFirestore.rawCollection(EVENT_COLLECTION).where("status", "==", "Pending");
  const snapshot = await (applicationId ? query.where("applicationId", "==", applicationId) : query).get();
  const results = [];
  for (const doc of snapshot.docs) {
    try {
      results.push({ eventId: doc.id, ...(await processRecruitmentEvent(doc.id)) });
    } catch (error) {
      console.error(`[Recruitment] Event ${doc.id} failed: ${error.code || "error"}`);
      results.push({ eventId: doc.id, status: "Failed" });
    }
  }
  return results;
};

/**
 * Links a received email that intake could not match (Needs Review) to a job chosen by HR:
 * finds or creates the sender's candidate, creates the application if it does not exist,
 * attaches the email's stored CVs to it and acknowledges a new application.
 */
export const linkEmailToJob = async (emailId, jobId, { user } = {}) => {
  const email = await recruitmentFirestore.get("recruitmentEmailReplies", emailId);
  if (email.deletedAt) throw Object.assign(new Error("Restore this email from Trash first"), { code: "INVALID_PAYLOAD" });
  const job = await recruitmentFirestore.get("recruitmentJobs", jobId);
  const address = String(email.fromEmail || "").trim().toLowerCase();
  if (!address) throw Object.assign(new Error("This email has no sender address"), { code: "INVALID_PAYLOAD" });

  // Name evidence: the email's stored CVs and its text (never the sender's display name).
  const cvTexts = [];
  for (const item of (email.attachments || []).filter((attachment) => attachment.resumeId)) {
    const resume = await getOrNull("recruitmentResumes", item.resumeId);
    if (resume?.extractedText) cvTexts.push(resume.extractedText);
  }
  const nameFound = nameEvidence({ cvTexts, bodyText: email.body || "" });
  const existing = email.candidateId ? await getOrNull("recruitmentCandidates", email.candidateId) : null;
  const { candidate } = existing
    ? { candidate: await applyNameEvidence(existing, nameFound) }
    : await findOrCreateCandidate(address, nameFound);
  const stored = (email.attachments || []).filter((item) => item.resumeId);
  const { application, created } = await findOrCreateApplication(candidate, job, {
    receivedAt: email.receivedAt, subject: email.subject,
  }, { hasCv: stored.length > 0 });
  for (const item of stored) {
    await recruitmentFirestore.update("recruitmentResumes", item.resumeId, { applicationId: application.id, jobId: job.id });
  }
  await markEmail(email, {
    candidateId: candidate.id,
    applicationId: application.id,
    processingStatus: "Processed",
    processingNote: `Linked to ${job.title} by ${user?.name || "HR"}`.slice(0, 300),
  });
  let acknowledgement = null;
  if (created) {
    try {
      acknowledgement = await sendApplicationAcknowledgement(application.id, { emailRecordId: email.id });
    } catch (error) {
      console.error(`[Recruitment] Acknowledgement for application ${application.id} failed: ${error.code || "error"}`);
    }
  }
  return { candidateId: candidate.id, applicationId: application.id, applicationCreated: created, acknowledgement };
};

// ---------------------------------------------------------------------------------------
// Candidate names needing HR review
// ---------------------------------------------------------------------------------------

/**
 * Candidates whose name is not confirmed: names copied from an email display name before
 * extraction existed (no recorded source), names flagged for review, and missing names.
 * Suggestions are re-read from each candidate's stored CVs and received emails. Nothing is
 * changed here; HR saves the correct name (which then becomes HR-verified).
 */
export const listCandidateNameReview = async () => {
  const [candidates, resumes, emails] = await Promise.all([
    recruitmentFirestore.list("recruitmentCandidates", { limit: 1000 }),
    recruitmentFirestore.list("recruitmentResumes", { limit: 1000 }),
    recruitmentFirestore.list("recruitmentEmailReplies", { limit: 1000 }),
  ]);
  return candidates
    .filter((candidate) => candidate.nameSource !== "hr_verified" && (!candidate.nameSource || !candidate.name || candidate.nameReview?.required))
    .map((candidate) => {
      const cvTexts = resumes.filter((resume) => resume.candidateId === candidate.id && resume.extractedText).map((resume) => resume.extractedText);
      const bodies = emails
        .filter((email) => email.candidateId === candidate.id && !email.deletedAt)
        .sort((a, b) => String(a.receivedAt || "").localeCompare(String(b.receivedAt || "")))
        .map((email) => email.body || "");
      const cv = cvTexts.map((text) => extractNameFromCv(text)).find(Boolean) || null;
      const body = bodies.map((text) => extractNameFromEmailBody(text)).find(Boolean) || null;
      return {
        candidateId: candidate.id,
        email: candidate.email || "",
        currentName: candidate.name || null,
        nameSource: candidate.nameSource || null,
        reason: candidate.nameReview?.reason
          || (!candidate.name ? "No name recorded"
            : "Name recorded before CV/email name extraction (it may be the sender's email display name)"),
        suggestions: {
          ...(cv ? { cv: cv.name } : {}),
          ...(body ? { emailBody: body.name } : {}),
          ...(candidate.nameReview?.suggestions || {}),
        },
      };
    })
    .sort((a, b) => String(a.currentName || a.email).localeCompare(String(b.currentName || b.email)));
};

// ---------------------------------------------------------------------------------------
// Candidate interview reminders and WhatsApp consent
// ---------------------------------------------------------------------------------------

export const CONSENT_SOURCES = ["Application form", "Email reply", "Phone call", "In person", "WhatsApp message", "Other"];

/**
 * Records a candidate's WhatsApp consent (granted with its source) or its withdrawal. The
 * history of changes is kept. Without granted consent no WhatsApp message is ever sent.
 */
export const setWhatsappConsent = async (candidateId, { granted, source = "", note = "" } = {}, { user = null, via = null } = {}) => {
  if (typeof granted !== "boolean") throw Object.assign(new Error("Choose whether consent is given or withdrawn"), { code: "INVALID_PAYLOAD" });
  if (granted && !CONSENT_SOURCES.includes(source)) {
    throw Object.assign(new Error(`Choose how consent was given: ${CONSENT_SOURCES.join(", ")}`), { code: "INVALID_PAYLOAD" });
  }
  const candidate = await recruitmentFirestore.get("recruitmentCandidates", candidateId);
  const current = candidate.whatsappConsent || {};
  const timestamp = new Date().toISOString();
  const recordedBy = via || user?.name || user?.uid || "HR";
  const entry = { at: timestamp, status: granted ? "granted" : "withdrawn", source: granted ? source : current.source || null, note: String(note || "").slice(0, 300), recordedBy };
  const whatsappConsent = granted
    ? { status: "granted", grantedAt: timestamp, source, withdrawnAt: null, recordedBy, history: [...(current.history || []), entry].slice(-50) }
    : { ...current, status: "withdrawn", withdrawnAt: timestamp, recordedBy, history: [...(current.history || []), entry].slice(-50) };
  await recruitmentFirestore.update("recruitmentCandidates", candidateId, { whatsappConsent }, { internal: true });
  return whatsappConsent;
};

/**
 * Sends one candidate reminder (email or WhatsApp) for a due reminder record. Returns the
 * reminder outcome { status, reason, providerMessageId? }.
 */
export const sendInterviewReminderToCandidate = async ({ reminder, interview, candidate, values, when, fetchImpl }) => {
  if (!candidate) return { status: "Not sent", reason: "The interview has no candidate" };
  const fullValues = { ...values, reminder_time: when };
  if (reminder.channel === "email") {
    if (!isRecruitmentSmtpConfigured()) return { status: "Not sent", reason: "SMTP email delivery is not configured" };
    if (!/^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/.test(String(candidate.email || "").trim())) {
      return { status: "Not sent", reason: "Missing or invalid candidate email address" };
    }
    let rendered;
    try {
      rendered = renderEmailStrict(await recruitmentFirestore.templates.get("interview_reminder"), fullValues);
    } catch (error) {
      if (error.code === "MISSING_VALUES") return { status: "Not sent", reason: error.message };
      throw error;
    }
    const thread = await replyThreadFor({ candidateId: candidate.id });
    const result = await deliverRecruitmentEmail({
      to: candidate.email, toName: candidate.name, candidateId: candidate.id, subject: rendered.subject, text: rendered.body,
      user: null, thread, emailType: "Interview reminder", jobId: interview.jobId || null,
    });
    return { status: result.status, reason: result.status === "Failed" ? "Email provider delivery failed" : null, sentEmailId: result.sentEmailId };
  }
  if (reminder.channel === "whatsapp") {
    // Consent is checked at send time, so a withdrawal stops every later reminder.
    const consent = candidate.whatsappConsent?.status;
    if (consent !== "granted") {
      return { status: "Not sent", reason: consent === "withdrawn" ? "The candidate withdrew WhatsApp consent" : "No WhatsApp consent recorded for this candidate" };
    }
    if (!candidate.phone) return { status: "Not sent", reason: "Missing phone number" };
    const status = whatsappStatus();
    if (!status.configured) return { status: "Not configured", reason: `WhatsApp is not configured (${status.missing.join(", ")})` };
    const parameters = REMINDER_TEMPLATE_PARAMETERS.map((name) => fullValues[name]);
    const missing = REMINDER_TEMPLATE_PARAMETERS.filter((name, index) => !String(parameters[index] || "").trim());
    if (missing.length) return { status: "Not sent", reason: `Missing information for ${missing.map((name) => `{{${name}}}`).join(", ")}` };
    try {
      const sent = await sendWhatsappTemplate({ phone: candidate.phone, parameters, fetchImpl });
      return { status: "Sent", reason: null, providerMessageId: sent.providerMessageId };
    } catch (error) {
      if (error.code === "WHATSAPP_INVALID_PHONE") return { status: "Not sent", reason: error.message };
      console.error(`[Reminders] WhatsApp reminder ${reminder.id} failed: ${error.code || "error"}${error.providerCode ? ` (${error.providerCode})` : ""}`);
      return { status: "Failed", reason: error.message || "WhatsApp delivery failed" };
    }
  }
  return { status: "Not sent", reason: "Unknown reminder channel" };
};
