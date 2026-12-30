// Bulk Send campaigns: one email to many candidates. (Text messaging by SMS was removed; campaigns
// stored before that keep their history, and their SMS deliveries are never sent.)
//
// Flow: preview (no writes) -> create (once per idempotency key, with one recipient record
// per candidate holding a separate delivery record per channel) -> process in the background
// (each delivery is claimed atomically before it is attempted, so it is never sent twice) ->
// retry (only Failed / Not configured deliveries go back to Pending; Sent and Simulated never
// do). Processing resumes after a restart via resumeCampaigns().
//
// Campaign emails are not individual mail threads: they are stored here and shown in Bulk
// Send History, not in Sent Mail.
import { createHash, randomUUID } from "node:crypto";
import { recruitmentFirestore } from "./recruitmentFirebaseService.js";
import { getRecruitmentSmtpConfig, isRecruitmentSmtpConfigured } from "./recruitmentEmailService.js";
import { sendRecruitmentMail } from "./mailService.js";
import { newMessageId } from "./recruitmentMailbox.js";
import {
  formatDate, hasUnreplacedPlaceholder, interviewValues, missingValues, placeholderProblems, renderEmail, writtenNames,
} from "./recruitmentTemplates.js";
import { splitName } from "../utils/candidateName.js";
import { displayStatus, isActiveCandidate, isClosedStatus, statusOf } from "../utils/applicationStatus.js";
import {
  maskPhone, normalizePhone,
} from "../utils/phoneNumber.js";

const CAMPAIGNS = "recruitmentCampaigns";
const RECIPIENTS = "recruitmentCampaignRecipients";
const GROUPS = ["all", "job", "shortlisted", "status", "manual"];
const SUCCESS = new Set(["Sent", "Delivered"]);
const STALE_MS = 10 * 60 * 1000;
const MAX_RECIPIENTS = 1000;

const invalid = (message) => Object.assign(new Error(message), { code: "INVALID_PAYLOAD" });
const isValidEmail = (value) => /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/.test(String(value || "").trim());
const emailProblem = (value) => (!String(value || "").trim() ? "Missing email address" : isValidEmail(value) ? null : "Invalid email address");
const text = (value, max) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").trim().slice(0, max) : "");
const collection = (name) => recruitmentFirestore.rawCollection(name);

// The bulk interview email status on an application, kept apart from the application
// status: Draft -> Sent / Failed (Delivered only if a provider ever confirms delivery;
// a bounce makes it Failed). Changing it never triggers shortlist/rejection automations.
const setInterviewEmailStatus = async (applicationId, state) => {
  try {
    const application = await recruitmentFirestore.get("recruitmentApplications", applicationId);
    const current = application.interviewEmail || {};
    if (current.status === "Sent" && state.status === "Draft" && current.campaignId === state.campaignId) return;
    await recruitmentFirestore.update("recruitmentApplications", applicationId, {
      interviewEmail: { ...current, ...state, updatedAt: new Date().toISOString() },
    }, { internal: true });
  } catch (error) {
    console.error(`[Campaign] Interview email status for application ${applicationId} not saved: ${error.code || "error"}`);
  }
};

// Sending pace for campaign emails (provider limits). RECRUITMENT_EMAILS_PER_MINUTE, default
// 30; 0 means no pause between emails.
const emailPauseMs = () => {
  const raw = process.env.RECRUITMENT_EMAILS_PER_MINUTE;
  const perMinute = raw === undefined || raw === "" ? 30 : Number(raw);
  return Number.isFinite(perMinute) && perMinute > 0 ? Math.ceil(60_000 / perMinute) : 0;
};
const pause = (ms) => (ms ? new Promise((resolve) => setTimeout(resolve, ms)) : null);

/**
 * A bounce for one of our campaign emails: the delivery becomes "Bounced" (counted as failed)
 * and an interview email status becomes Failed. Returns true when a campaign email matched.
 */
export const markCampaignBounce = async (messageId, reason = "The recipient's mail server returned the email (bounced)") => {
  const matches = await collection(RECIPIENTS).where("emailMessageId", "==", messageId).get();
  for (const doc of matches.docs) {
    const recipient = doc.data();
    if (!recipient.emailDelivery || recipient.emailDelivery.status === "Bounced") continue;
    const timestamp = new Date().toISOString();
    await collection(RECIPIENTS).doc(doc.id).set({
      emailDelivery: {
        ...recipient.emailDelivery,
        status: "Bounced",
        reason,
        history: [...(recipient.emailDelivery.history || []), { at: timestamp, status: "Bounced", reason }].slice(-20),
      },
      updatedAt: timestamp,
    }, { merge: true });
    const campaign = (await collection(CAMPAIGNS).doc(recipient.campaignId).get()).data();
    if (campaign?.campaignType === "interview_invitation" && recipient.applicationId) {
      await setInterviewEmailStatus(recipient.applicationId, { status: "Failed", reason: "Bounced", campaignId: recipient.campaignId });
    }
    await refreshCampaign(recipient.campaignId);
  }
  return matches.docs.length > 0;
};

// A reply to a campaign email: recorded on the recipient and the interview email status.
export const markCampaignReply = async (messageId, replyEmailId) => {
  const matches = await collection(RECIPIENTS).where("emailMessageId", "==", messageId).get();
  for (const doc of matches.docs) {
    const recipient = doc.data();
    const timestamp = new Date().toISOString();
    await collection(RECIPIENTS).doc(doc.id).set({ respondedAt: recipient.respondedAt || timestamp, replyEmailId }, { merge: true });
    if (recipient.applicationId) {
      const application = await recruitmentFirestore.get("recruitmentApplications", recipient.applicationId).catch(() => null);
      if (application?.interviewEmail?.campaignId === recipient.campaignId) {
        await setInterviewEmailStatus(recipient.applicationId, { respondedAt: application.interviewEmail.respondedAt || timestamp, replyEmailId });
      }
    }
  }
  return matches.docs.length > 0;
};

// ---------------------------------------------------------------- input validation

export const normalizeCampaignInput = (body = {}) => {
  if (body.channel === "message" || body.channel === "both") throw invalid("Text messages (SMS) are no longer supported. Send the campaign by email.");
  const channels = { email: body.channel === "email", message: false };
  if (!channels.email) throw invalid("Choose the delivery channel: email");
  const group = GROUPS.includes(body.recipientGroup) ? body.recipientGroup : null;
  if (!group) throw invalid("Choose who receives the campaign");
  const input = {
    name: text(body.name, 120),
    description: text(body.description, 500),
    channel: body.channel,
    channels,
    recipientGroup: group,
    jobId: typeof body.jobId === "string" && body.jobId ? body.jobId : null,
    applicationStatus: text(body.applicationStatus, 60),
    candidateIds: Array.isArray(body.candidateIds) ? [...new Set(body.candidateIds.filter((id) => typeof id === "string" && id && !id.includes("/")))] : [],
    subject: text(body.subject, 300).replace(/[\r\n]+/g, " "),
    emailBody: text(body.emailBody, 20_000),
    // "interview_invitation" = the PDF bulk interview email: To is the company address, the
    // candidate is in BCC, and each application records a separate interview email status.
    campaignType: body.campaignType === "interview_invitation" ? "interview_invitation" : "general",
    proposedInterviewAt: typeof body.proposedInterviewAt === "string" && body.proposedInterviewAt ? body.proposedInterviewAt : null,
  };
  if (input.proposedInterviewAt && !Number.isFinite(Date.parse(input.proposedInterviewAt))) throw invalid("The proposed interview time is not a valid date and time");
  if (input.campaignType === "interview_invitation" && !channels.email) throw invalid("The interview invitation email is sent by email only");
  if (!input.name) throw invalid("Give the campaign a name");
  if (group === "job" && !input.jobId) throw invalid("Choose the job whose candidates receive the campaign");
  if (group === "status" && !input.applicationStatus) throw invalid("Choose the application status");
  if (group === "manual" && !input.candidateIds.length) throw invalid("Select at least one candidate");
  if (input.candidateIds.length > MAX_RECIPIENTS) throw invalid(`A campaign can have up to ${MAX_RECIPIENTS} recipients`);
  if (channels.email && (!input.subject || !input.emailBody)) throw invalid("Email needs a subject and a message");
  // Unknown or malformed placeholders and the PDF's [bracket] tokens are refused before any
  // recipient is considered, so they can never reach a candidate as literal text.
  const problems = placeholderProblems([input.subject, input.emailBody].join("\n"));
  if (problems.length) throw invalid(problems[0]);
  return input;
};

// ---------------------------------------------------------------- recipients

const loadDirectory = async () => {
  const [candidates, applications, jobs, interviews] = await Promise.all([
    recruitmentFirestore.list("recruitmentCandidates", { limit: 1000 }),
    recruitmentFirestore.list("recruitmentApplications", { limit: 1000 }),
    recruitmentFirestore.list("recruitmentJobs", { limit: 1000 }),
    recruitmentFirestore.list("recruitmentInterviews", { limit: 1000 }),
  ]);
  return { candidates, applications, jobs, interviews, jobById: new Map(jobs.map((job) => [job.id, job])) };
};

const activeApplications = (directory, candidateId) => directory.applications
  .filter((application) => application.candidateId === candidateId && !isClosedStatus(application.status))
  .sort((a, b) => String(b.appliedAt || b.createdAt || "").localeCompare(String(a.appliedAt || a.createdAt || "")));

// Candidates in the chosen group, each once, with the application the message is about.
const resolveGroup = (input, directory) => {
  const status = displayStatus(input.applicationStatus).toLowerCase();
  const picks = [];
  for (const candidate of directory.candidates) {
    const all = directory.applications.filter((application) => application.candidateId === candidate.id);
    const active = activeApplications(directory, candidate.id);
    let application = null;
    if (input.recipientGroup === "all") {
      if (!isActiveCandidate(candidate, all)) continue;
      application = (input.jobId && active.find((item) => item.jobId === input.jobId)) || active[0] || null;
    } else if (input.recipientGroup === "job") {
      application = active.find((item) => item.jobId === input.jobId) || null;
      if (!application) continue;
    } else if (input.recipientGroup === "shortlisted") {
      application = all.find((item) => String(item.status || "").toLowerCase() === "shortlisted" && (!input.jobId || item.jobId === input.jobId)) || null;
      if (!application) continue;
    } else if (input.recipientGroup === "status") {
      application = all.find((item) => statusOf(item).toLowerCase() === status && (!input.jobId || item.jobId === input.jobId)) || null;
      if (!application) continue;
    } else if (input.recipientGroup === "manual") {
      if (!input.candidateIds.includes(candidate.id)) continue;
      application = (input.jobId && all.find((item) => item.jobId === input.jobId)) || active[0] || null;
    }
    picks.push({ candidate, application });
  }
  return picks;
};

const recipientValues = ({ candidate, application, input, directory, company, hrContact, recruiterName = "", recruiterPhone = "" }) => {
  const job = directory.jobById.get(input.jobId || application?.jobId) || null;
  const now = Date.now();
  const interview = directory.interviews
    .filter((item) => item.candidateId === candidate.id && item.status !== "Cancelled" && Date.parse(item.scheduledAt) > now)
    .sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt))
    .find((item) => !job || !item.jobId || item.jobId === job.id) || null;
  const interviewPart = interview
    ? interviewValues({ interview, candidateName: candidate.name || "", jobTitle: job?.title || "", companyName: company, hrContact })
    : {};
  // A proposed time for the whole campaign (interview invitation email) fills the interview
  // date and time for every candidate.
  const proposed = input.proposedInterviewAt
    ? interviewValues({ interview: { scheduledAt: input.proposedInterviewAt }, candidateName: "", jobTitle: "", companyName: company })
    : null;
  const { firstName, lastName } = splitName(candidate.name);
  return {
    ...interviewPart,
    ...(proposed ? { interview_date: proposed.interview_date, interview_time: proposed.interview_time, timezone: proposed.timezone } : {}),
    candidate_name: candidate.name || "",
    first_name: firstName,
    last_name: lastName,
    recruiter_name: recruiterName,
    recruiter_phone: recruiterPhone,
    job_title: job?.title || "",
    company_name: company,
    application_date: formatDate(application?.appliedAt || application?.createdAt),
    hr_contact: hrContact,
    _jobId: job?.id || null,
  };
};

/**
 * Who would receive the campaign and why anyone is left out. Writes nothing.
 * Each recipient has a separate decision per selected channel: { eligible, reason }.
 */
export const previewCampaign = async (rawInput, { dryRun = false, user = null } = {}) => {
  const input = normalizeCampaignInput(rawInput);
  const directory = await loadDirectory();
  const [company, settings] = await Promise.all([
    recruitmentFirestore.templates.companyName(),
    recruitmentFirestore.templates.getAutomationSettings(),
  ]);
  const smtpReady = dryRun || isRecruitmentSmtpConfigured();
  const emailTexts = [input.subject, input.emailBody];

  const recipients = resolveGroup(input, directory).slice(0, MAX_RECIPIENTS).map(({ candidate, application }) => {
    const values = recipientValues({
      candidate, application, input, directory, company, hrContact: settings.hrContact,
      recruiterName: user?.name || "", recruiterPhone: settings.recruiterPhone || "",
    });
    const decide = (selected, contactProblem, texts, ready, notReadyReason) => {
      if (!selected) return null;
      if (contactProblem) return { eligible: false, reason: contactProblem };
      const missing = missingValues(texts, values);
      if (missing.length) {
        const written = writtenNames(texts);
        return { eligible: false, reason: `Missing information for ${missing.map((name) => `{{${written.get(name) || name}}}`).join(", ")}` };
      }
      if (!ready) return { eligible: false, reason: notReadyReason, notConfigured: true };
      return { eligible: true, reason: null };
    };
    return {
      candidateId: candidate.id,
      name: candidate.name || candidate.email || "Unnamed candidate",
      email: candidate.email || "",
      applicationId: application?.id || null,
      jobId: values._jobId,
      jobTitle: values.job_title || null,
      emailDecision: decide(input.channels.email, emailProblem(candidate.email), emailTexts, smtpReady, "Email delivery (SMTP) is not configured"),
      values,
    };
  });

  const emailCount = recipients.filter((item) => item.emailDecision?.eligible).length;
  const excluded = recipients.filter((item) => !item.emailDecision?.eligible);
  const sample = recipients.find((item) => item.emailDecision?.eligible);
  return {
    input,
    recipients,
    summary: {
      selected: recipients.length,
      eligible: recipients.length - excluded.length,
      excluded: excluded.length,
      emailCount,
      deliveryAttempts: emailCount,
    },
    channelsReady: { email: smtpReady },
    dryRun,
    // Interview invitations: From and To are the recruiting mailbox; each eligible candidate
    // receives a separate email with only their own address in BCC.
    addressing: input.campaignType === "interview_invitation"
      ? { from: getRecruitmentSmtpConfig().user || null, to: getRecruitmentSmtpConfig().user || null, bccCount: emailCount, bccPerEmail: 1 }
      : null,
    sample: sample ? {
      name: sample.name,
      email: renderEmail({ subject: input.subject, body: input.emailBody }, sample.values),
    } : null,
  };
};

// What the client sees of a preview (no rendered values per recipient).
export const publicPreview = (preview) => ({
  summary: preview.summary,
  channelsReady: preview.channelsReady,
  dryRun: preview.dryRun,
  addressing: preview.addressing,
  sample: preview.sample,
  recipients: preview.recipients.map(({ values, ...recipient }) => recipient),
});

// ---------------------------------------------------------------- create & process

// Eligible deliveries start Pending. "Not configured" ones keep their rendered content so
// they can be retried once the channel is configured; "Not sent" ones (missing or invalid
// contact, missing values) are final for this campaign.
const deliveryFor = (decision, rendered) => {
  if (!decision) return null;
  if (decision.eligible) return { status: "Pending", reason: null, attempts: 0, history: [], ...rendered };
  if (decision.notConfigured) return { status: "Not configured", reason: decision.reason, attempts: 0, history: [], ...rendered };
  return { status: "Not sent", reason: decision.reason, attempts: 0, history: [] };
};
const renderable = (decision) => decision && (decision.eligible || decision.notConfigured);

/**
 * Creates the campaign and its recipient records, once per idempotency key (a repeated
 * submit returns the same campaign), then starts processing in the background.
 */
export const createCampaign = async (rawInput, { user, idempotencyKey, dryRun = false } = {}) => {
  if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9-]{8,100}$/.test(idempotencyKey)) {
    throw invalid("A confirmation key is required; reopen the confirmation and try again");
  }
  const preview = await previewCampaign(rawInput, { dryRun, user });
  if (!preview.recipients.length) throw invalid("No candidates match the selected recipients");
  if (!preview.summary.deliveryAttempts && !preview.recipients.some((item) => item.emailDecision?.notConfigured)) {
    throw invalid("None of the selected candidates can be contacted with the chosen channel");
  }
  const id = `c_${createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 24)}`;
  const ref = collection(CAMPAIGNS).doc(id);
  const timestamp = new Date().toISOString();
  const { input } = preview;
  const created = await recruitmentFirestore.rawTransaction(async (transaction) => {
    const existing = await transaction.get(ref);
    if (existing.exists) return false;
    transaction.set(ref, {
      name: input.name,
      description: input.description,
      channel: input.channel,
      channels: input.channels,
      recipientGroup: input.recipientGroup,
      jobId: input.jobId,
      applicationStatus: input.applicationStatus || null,
      campaignType: input.campaignType,
      proposedInterviewAt: input.proposedInterviewAt,
      subject: input.channels.email ? input.subject : null,
      emailBody: input.channels.email ? input.emailBody : null,
      dryRun,
      status: "Queued",
      totals: { selected: preview.summary.selected, eligible: preview.summary.eligible, excluded: preview.summary.excluded },
      counts: {},
      createdByUid: user?.uid || null,
      createdByName: user?.name || user?.email || null,
      startedByUid: user?.uid || null,
      createdAt: timestamp,
      startedAt: timestamp,
      completedAt: null,
      retries: [],
      updatedAt: timestamp,
    });
    for (const recipient of preview.recipients) {
      transaction.set(collection(RECIPIENTS).doc(`${id}_${recipient.candidateId}`), {
        campaignId: id,
        candidateId: recipient.candidateId,
        name: recipient.name,
        email: recipient.email || null,
        applicationId: recipient.applicationId,
        jobId: recipient.jobId,
        emailDelivery: deliveryFor(recipient.emailDecision,
          renderable(recipient.emailDecision) ? renderEmail({ subject: input.subject, body: input.emailBody }, recipient.values) : {}),
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    }
    return true;
  });
  if (created && input.campaignType === "interview_invitation") {
    // The application status is not changed; only the separate interview email status.
    for (const recipient of preview.recipients.filter((item) => item.applicationId && item.emailDecision?.eligible)) {
      await setInterviewEmailStatus(recipient.applicationId, { status: "Draft", campaignId: id });
    }
  }
  startProcessing(id);
  return { id, created };
};

const running = new Map();
const startProcessing = (id) => {
  if (!running.has(id)) {
    const run = processCampaign(id)
      .catch((error) => console.error(`[Campaign] ${id} processing stopped: ${error.code || "error"}`))
      .finally(() => running.delete(id));
    running.set(id, run);
  }
  return running.get(id);
};
// Test/ops helper: resolves when the campaign's current processing run finishes.
export const waitForCampaign = (id) => running.get(id) || Promise.resolve();

const claimDelivery = async (recipientRef, field) => recruitmentFirestore.rawTransaction(async (transaction) => {
  const recipient = (await transaction.get(recipientRef)).data() || {};
  const delivery = recipient[field];
  if (!delivery) return null;
  const stale = delivery.status === "Sending" && Date.now() - Date.parse(delivery.claimedAt || 0) > STALE_MS;
  if (delivery.status !== "Pending" && !stale) return null;
  const timestamp = new Date().toISOString();
  const claimed = { ...delivery, status: "Sending", claimedAt: timestamp, lastAttemptAt: timestamp, attempts: (Number(delivery.attempts) || 0) + 1 };
  transaction.set(recipientRef, { [field]: claimed, updatedAt: timestamp }, { merge: true });
  return { recipient, delivery: claimed };
});

const finishDelivery = async (recipientRef, field, delivery, outcome) => {
  const timestamp = new Date().toISOString();
  await recipientRef.set({
    [field]: {
      ...delivery,
      ...outcome,
      history: [...(delivery.history || []), { at: timestamp, status: outcome.status, reason: outcome.reason || null }].slice(-20),
    },
    updatedAt: timestamp,
  }, { merge: true });
};

const sendEmailDelivery = async (campaign, recipient, delivery) => {
  // Last check before anything leaves: never send text that still holds a placeholder.
  if (hasUnreplacedPlaceholder(delivery.subject) || hasUnreplacedPlaceholder(delivery.body)) {
    return { status: "Failed", reason: "The email still contains a placeholder, so it was not sent" };
  }
  if (campaign.dryRun) return { status: "Simulated", reason: null };
  if (!isRecruitmentSmtpConfigured()) return { status: "Not configured", reason: "Email delivery (SMTP) is not configured" };
  const smtp = getRecruitmentSmtpConfig();
  try {
    const messageId = newMessageId(smtp.user);
    const privateBcc = campaign.campaignType === "interview_invitation";
    await sendRecruitmentMail({
      to: privateBcc ? smtp.user : recipient.email,
      ...(privateBcc ? { bcc: recipient.email } : {}),
      subject: delivery.subject, text: delivery.body, smtp, messageId,
    });
    return { status: "Sent", reason: null, providerMessageId: messageId };
  } catch (error) {
    console.error(`[Campaign] ${campaign.id} email to recipient ${recipient.candidateId} failed: ${error.code || "error"} (${error.failure?.category || "unknown"}${error.failure?.smtpCode ? ` ${error.failure.smtpCode}` : ""})`);
    return { status: "Failed", reason: error.failure?.reason || "Email provider delivery failed" };
  }
};

export const campaignCounts = (recipients, channels) => {
  const counts = {
    email: { sent: 0, failed: 0, simulated: 0, notSent: 0, notConfigured: 0, pending: 0 },
    message: { sent: 0, failed: 0, simulated: 0, notSent: 0, notConfigured: 0, pending: 0 },
  };
  const key = { Sent: "sent", Delivered: "sent", Failed: "failed", Bounced: "failed", Simulated: "simulated", "Not sent": "notSent", "Not configured": "notConfigured", Pending: "pending", Sending: "pending" };
  for (const recipient of recipients) {
    if (channels.email && recipient.emailDelivery) counts.email[key[recipient.emailDelivery.status] || "pending"] += 1;
    if (channels.message && recipient.messageDelivery) counts.message[key[recipient.messageDelivery.status] || "pending"] += 1;
  }
  return counts;
};

// Campaign status from its delivery records. Partial failures are never reported as success.
// Recipients excluded before sending ("Not sent": missing or invalid contact details) are
// shown in the counts but are not delivery attempts, so they do not affect the status.
export const campaignStatus = (counts, channels) => {
  const parts = [channels.email && counts.email, channels.message && counts.message].filter(Boolean);
  const sum = (field) => parts.reduce((total, part) => total + part[field], 0);
  const total = parts.reduce((all, part) => all + Object.values(part).reduce((a, b) => a + b, 0), 0) - sum("notSent");
  if (sum("pending")) return "Sending";
  if (!total) return "Failed";
  if (sum("simulated") === total) return "Simulated";
  if (sum("sent") === total) return "Completed";
  if (sum("notConfigured") === total) return "Not configured";
  if (sum("sent") + sum("simulated") === 0) return "Failed";
  return "Partially successful";
};

const recipientsOf = async (campaignId) => {
  const snapshot = await collection(RECIPIENTS).where("campaignId", "==", campaignId).get();
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
};

export const refreshCampaign = async (campaignId) => {
  const ref = collection(CAMPAIGNS).doc(campaignId);
  const campaign = (await ref.get()).data();
  const recipients = await recipientsOf(campaignId);
  const counts = campaignCounts(recipients, campaign.channels);
  const status = campaignStatus(counts, campaign.channels);
  const timestamp = new Date().toISOString();
  await ref.set({ counts, status, updatedAt: timestamp, completedAt: status === "Sending" ? null : timestamp }, { merge: true });
  return { counts, status };
};

/**
 * Attempts every Pending delivery of the campaign once. A failure for one recipient or
 * channel never stops the others.
 */
export const processCampaign = async (campaignId) => {
  const ref = collection(CAMPAIGNS).doc(campaignId);
  const snapshot = await ref.get();
  if (!snapshot.exists) throw Object.assign(new Error("Campaign was not found"), { code: "NOT_FOUND" });
  const campaign = { id: snapshot.id, ...snapshot.data() };
  await ref.set({ status: "Sending", updatedAt: new Date().toISOString() }, { merge: true });
  let sentEmails = 0;
  for (const recipient of await recipientsOf(campaignId)) {
    const recipientRef = collection(RECIPIENTS).doc(recipient.id);
    for (const field of ["emailDelivery", "messageDelivery"]) {
      const claim = await claimDelivery(recipientRef, field);
      if (!claim) continue;
      if (field === "emailDelivery" && sentEmails > 0 && !campaign.dryRun) await pause(emailPauseMs());
      const outcome = field === "emailDelivery"
        ? await sendEmailDelivery(campaign, claim.recipient, claim.delivery)
        // A delivery by text message left over from before SMS was removed is never sent.
        : { status: "Not sent", reason: "Text messages (SMS) are no longer supported, so this was not sent" };
      await finishDelivery(recipientRef, field, claim.delivery, outcome);
      if (field === "emailDelivery") sentEmails += 1;
      if (field === "emailDelivery") {
        // Kept at the top level so replies and bounces can be matched to this candidate.
        if (outcome.providerMessageId) await recipientRef.set({ emailMessageId: outcome.providerMessageId }, { merge: true });
        if (campaign.campaignType === "interview_invitation" && claim.recipient.applicationId) {
          await setInterviewEmailStatus(claim.recipient.applicationId, {
            status: ["Sent", "Simulated", "Not configured"].includes(outcome.status) ? outcome.status : "Failed",
            campaignId,
            ...(outcome.status === "Sent" ? { sentAt: new Date().toISOString() } : {}),
            reason: outcome.reason || null,
          });
        }
      }
    }
  }
  return refreshCampaign(campaignId);
};

/**
 * Retries failed deliveries only (and "Not configured" ones once the channel is configured).
 * Sent, Delivered and Simulated deliveries are never touched. Every retry is recorded.
 */
export const retryCampaign = async (campaignId, { user } = {}) => {
  const ref = collection(CAMPAIGNS).doc(campaignId);
  const snapshot = await ref.get();
  if (!snapshot.exists) throw Object.assign(new Error("Campaign was not found"), { code: "NOT_FOUND" });
  const campaign = snapshot.data();
  const retryable = new Set(["Failed"]);
  if (campaign.dryRun || isRecruitmentSmtpConfigured()) retryable.add("Not configured:email");
  let queued = 0;
  for (const recipient of await recipientsOf(campaignId)) {
    const recipientRef = collection(RECIPIENTS).doc(recipient.id);
    for (const [field, channel] of [["emailDelivery", "email"]]) {
      const reset = await recruitmentFirestore.rawTransaction(async (transaction) => {
        const latest = (await transaction.get(recipientRef)).data() || {};
        const delivery = latest[field];
        if (!delivery) return false;
        const eligible = delivery.status === "Failed" ||
          (delivery.status === "Not configured" && retryable.has(`Not configured:${channel}`) && delivery.body !== undefined);
        if (!eligible) return false;
        transaction.set(recipientRef, { [field]: { ...delivery, status: "Pending", reason: null } }, { merge: true });
        return true;
      });
      if (reset) queued += 1;
    }
  }
  const timestamp = new Date().toISOString();
  await ref.set({
    retries: [...(campaign.retries || []), { at: timestamp, byUid: user?.uid || null, byName: user?.name || null, deliveries: queued }].slice(-50),
    updatedAt: timestamp,
  }, { merge: true });
  if (queued) startProcessing(campaignId);
  return { queued };
};

// Campaigns left Queued or Sending (e.g. by a restart) continue where they stopped.
export const resumeCampaigns = async () => {
  const snapshot = await collection(CAMPAIGNS).get();
  const open = snapshot.docs.filter((doc) => ["Queued", "Sending"].includes(doc.data().status));
  await Promise.all(open.map((doc) => startProcessing(doc.id)));
  return open.length;
};

// ---------------------------------------------------------------- history

const CAMPAIGN_FILTERS = {
  email: (campaign) => campaign.channel === "email",
  successful: (campaign) => campaign.status === "Completed",
  partial: (campaign) => campaign.status === "Partially successful",
  failed: (campaign) => campaign.status === "Failed",
  simulated: (campaign) => campaign.status === "Simulated",
  "not-configured": (campaign) => campaign.status === "Not configured",
};

export const listCampaigns = async ({ filter = "all" } = {}) => {
  const snapshot = await collection(CAMPAIGNS).get();
  const keep = CAMPAIGN_FILTERS[filter] || (() => true);
  return snapshot.docs
    .map((doc) => ({ id: doc.id, ...doc.data() }))
    .filter(keep)
    .map(({ emailBody, messageBody, ...campaign }) => campaign)
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
};

const publicDelivery = (delivery) => delivery && {
  status: delivery.status,
  reason: delivery.reason || null,
  attempts: Number(delivery.attempts) || 0,
  lastAttemptAt: delivery.lastAttemptAt || null,
  history: delivery.history || [],
};

// Phone numbers are masked unless `showContacts` is requested by HR.
export const getCampaign = async (campaignId, { showContacts = false } = {}) => {
  const snapshot = await collection(CAMPAIGNS).doc(campaignId).get();
  if (!snapshot.exists) throw Object.assign(new Error("Campaign was not found"), { code: "NOT_FOUND" });
  const recipients = (await recipientsOf(campaignId))
    .map((recipient) => ({
      candidateId: recipient.candidateId,
      name: recipient.name,
      email: recipient.email,
      // Older campaigns stored phone numbers; they are shown masked unless HR asks to see contacts.
      phone: recipient.phone ? (showContacts ? recipient.phone : maskPhone(recipient.phone)) : undefined,
      jobId: recipient.jobId,
      emailDelivery: publicDelivery(recipient.emailDelivery),
      messageDelivery: publicDelivery(recipient.messageDelivery),
    }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return { id: snapshot.id, ...snapshot.data(), recipients };
};

// The earlier one-row-per-send log (before campaigns existed), read-only.
export const listLegacySends = async () => {
  const [sends, recipients] = await Promise.all([
    recruitmentFirestore.list("recruitmentBulkSends", { limit: 1000 }),
    recruitmentFirestore.list("recruitmentBulkSendRecipients", { limit: 1000 }),
  ]);
  return sends.map((send) => ({
    id: send.id,
    channel: send.channel,
    status: send.status === "DryRun" ? "Simulated" : send.status,
    subject: send.subject || "",
    createdAt: send.createdAt || null,
    recipients: recipients.filter((item) => item.sendId === send.id).map((item) => ({ recipient: item.recipient, status: item.status, error: item.error || null })),
  }));
};

export const newConfirmationKey = () => randomUUID();
