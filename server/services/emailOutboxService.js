import { createHash } from "node:crypto";
import { recruitmentFirestore } from "./recruitmentFirebaseService.js";
import { writeAuditEntry } from "./auditService.js";

const OUTBOX_COLLECTION = "emailOutbox";
const STALE_MS = 10 * 60 * 1000;
const retryDelayMs = () => (process.env.NODE_ENV === "test" ? 5 : 30 * 1000);
const outboxRef = (key) => recruitmentFirestore.rawCollection(OUTBOX_COLLECTION)
  .doc(createHash("sha256").update(key).digest("hex"));

const writeOutbox = (ref, data) =>
  ref.set({ ...data, updatedAt: new Date().toISOString() }, { merge: true });

const auditOutbox = (action, record, extra = {}) =>
  writeAuditEntry("adminAuditLog", {
    action,
    performedBy: "HRMS background",
    details: {
      mailboxId: record.mailboxId,
      sentEmailId: record.sentEmailId,
      acknowledgement: record.completion?.field === "acknowledgement",
      attempts: record.attempts,
      ...extra,
    },
  });

const enqueue = async ({ key, mailboxId, to, subject, text, thread, messageId, sentEmailId, completion }) => {
  const ref = outboxRef(key);
  let record = null;
  await recruitmentFirestore.rawTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (snapshot.exists) {
      record = { id: snapshot.id, ...snapshot.data() };
      // A retry creates a fresh Sent-box row. The queued message must follow it, otherwise the new
      // row would stay on "Sending" for ever because only the old row is ever updated (QA R4-1).
      // A message that is being sent right now, or whose delivery is uncertain, is left alone.
      const inFlight = record.state === "Sending" && Date.parse(record.claimedAt || "") > Date.now() - STALE_MS;
      if (record.state !== "Sent" && record.state !== "Uncertain" && !inFlight && sentEmailId && record.sentEmailId !== sentEmailId) {
        const retry = { mailboxId, to, subject, text, thread, messageId, sentEmailId, completion, previousSentEmailId: record.sentEmailId, updatedAt: new Date().toISOString() };
        transaction.set(ref, retry, { merge: true });
        record = { ...record, ...retry };
      }
      return;
    }
    const now = new Date().toISOString();
    record = {
      id: ref.id,
      key,
      mailboxId,
      to,
      subject,
      text,
      thread,
      messageId,
      sentEmailId,
      completion,
      state: "Queued",
      attempts: 0,
      nextAttemptAt: now,
      createdAt: now,
      updatedAt: now,
    };
    transaction.set(ref, record);
  });
  return record;
};

const claim = async (ref, { force = false } = {}) => {
  let claimed = null;
  await recruitmentFirestore.rawTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) return;
    const record = { id: snapshot.id, ...snapshot.data() };
    const now = Date.now();
    if (record.state === "Sent") return;
    if (record.state === "Sending" && Date.parse(record.claimedAt || "") > now - STALE_MS) return;
    if (record.state === "Uncertain" && !force) return;
    if (record.state === "Failed" && record.nextAttemptAt === null && !force) return;
    if (!force && record.state === "Failed" && Date.parse(record.nextAttemptAt || "") > now) return;
    const timestamp = new Date(now).toISOString();
    claimed = {
      ...record,
      state: "Sending",
      attempts: (Number(record.attempts) || 0) + 1,
      claimedAt: timestamp,
      updatedAt: timestamp,
    };
    transaction.set(ref, claimed, { merge: true });
  });
  return claimed;
};

const processRecord = async (record, { smtpResolver, sendFn, force = false }) => {
  const ref = outboxRef(record.key);
  const claimed = await claim(ref, { force });
  if (!claimed) return record;
  let accepted = false;
  try {
    const smtp = smtpResolver(claimed.mailboxId);
    if (!smtp?.host || !smtp?.user || (!smtp.password && !smtp.getAccessToken)) {
      throw Object.assign(new Error("SMTP email delivery is not configured"), {
        code: "CONFIG_REQUIRED",
        failure: { category: "configuration", temporary: true },
      });
    }
    await sendFn({
      to: claimed.to,
      subject: claimed.subject,
      text: claimed.text,
      smtp,
      messageId: claimed.messageId,
      inReplyTo: claimed.thread?.inReplyTo,
      references: claimed.thread?.references,
    });
    accepted = true;
    // A success wipes the failure left by an earlier attempt (QA R4-1b: stale error after retry).
    await recruitmentFirestore.mailbox.updateSent(claimed.sentEmailId, { status: "Sent", error: null, failureCategory: null });
    if (claimed.completion) {
      await recruitmentFirestore.templates.completeNotice(
        claimed.completion.collection,
        claimed.completion.id,
        claimed.completion.field,
        {
          ...claimed.completion.base,
          ...claimed.completion.state,
          status: "Sent",
          sentEmailId: claimed.sentEmailId,
          at: new Date().toISOString(),
        },
      );
    }
    await writeOutbox(ref, {
      state: "Sent",
      sentAt: new Date().toISOString(),
      error: null,
      failureCategory: null,
      nextAttemptAt: null,
    });
    await auditOutbox("EMAIL_OUTBOX_SENT", claimed, { state: "Sent" });
    return { ...claimed, state: "Sent" };
  } catch (error) {
    if (accepted) {
      await writeOutbox(ref, {
        state: "Uncertain",
        error: "The provider accepted the message but the completion could not be recorded",
        failureCategory: "uncertain",
        nextAttemptAt: null,
      });
      await auditOutbox("EMAIL_OUTBOX_UNCERTAIN", claimed, { state: "Uncertain" });
      return { ...claimed, state: "Uncertain", error: "The provider accepted the message but the completion could not be recorded" };
    }
    const temporary = error.failure?.temporary !== false;
    const nextAttemptAt = temporary ? new Date(Date.now() + retryDelayMs()).toISOString() : null;
    await recruitmentFirestore.mailbox.updateSent(claimed.sentEmailId, {
      status: "Failed",
      error: error.failure?.reason || "Email provider delivery failed",
      failureCategory: error.failure?.category || "unknown",
    });
    await writeOutbox(ref, {
      state: "Failed",
      error: error.failure?.reason || "Email provider delivery failed",
      failureCategory: error.failure?.category || "unknown",
      nextAttemptAt,
    });
    await auditOutbox("EMAIL_OUTBOX_FAILED", claimed, {
      state: "Failed",
      failureCategory: error.failure?.category || "unknown",
      temporary,
    });
    return {
      ...claimed,
      state: "Failed",
      error: error.failure?.reason || "Email provider delivery failed",
      failureCategory: error.failure?.category || "unknown",
    };
  }
};

export const enqueueAndSendEmail = async ({
  key,
  mailboxId,
  to,
  subject,
  text,
  thread,
  messageId,
  sentEmailId,
  completion,
  force = false,
  smtp,
  sendFn,
}) => {
  const record = await enqueue({ key, mailboxId, to, subject, text, thread, messageId, sentEmailId, completion });
  if (record.state === "Sent") {
    return { status: "Sent", delivered: true, sentEmailId: record.sentEmailId };
  }
  const result = await processRecord(record, {
    smtpResolver: () => smtp,
    sendFn,
    force,
  });
  // Nothing was attempted for this row (another send holds the message, or its delivery is
  // uncertain): say so on the row instead of leaving it on "Sending".
  if (["Queued", "Sending", "Uncertain"].includes(result.state) && sentEmailId && result.sentEmailId !== sentEmailId) {
    const reason = result.state === "Uncertain"
      ? "An earlier attempt may already have been delivered, so it was not sent again. Check the mailbox before retrying."
      : "Another send of this message is already in progress.";
    await recruitmentFirestore.mailbox.updateSent(sentEmailId, { status: "Failed", error: reason, failureCategory: "in_progress" });
    return { status: "Failed", delivered: false, sentEmailId, reason, failureCategory: "in_progress" };
  }
  if (result.state === "Sent") {
    return { status: "Sent", delivered: true, sentEmailId: result.sentEmailId };
  }
  return {
    status: "Failed",
    delivered: false,
    sentEmailId: result.sentEmailId,
    reason: result.error || "Email provider delivery failed",
    failureCategory: result.failureCategory || "unknown",
  };
};

export const processEmailOutbox = async ({ smtpResolver, sendFn }) => {
  const snapshot = await recruitmentFirestore.rawCollection(OUTBOX_COLLECTION).get();
  const records = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  const now = Date.now();
  const eligible = records.filter((record) => {
    if (record.state === "Sent") return false;
    if (record.state === "Uncertain") return false;
    if (record.state === "Failed" && record.nextAttemptAt === null) return false;
    if (record.state === "Failed" && Date.parse(record.nextAttemptAt || "") > now) return false;
    if (record.state === "Sending" && Date.parse(record.claimedAt || "") > now - STALE_MS) return false;
    return true;
  });
  let processed = 0;
  let sent = 0;
  let failed = 0;
  for (const record of eligible) {
    try {
      const result = await processRecord(record, { smtpResolver, sendFn });
      if (result.state === "Sent") sent += 1;
      else if (result.state === "Failed") failed += 1;
      processed += 1;
    } catch (error) {
      failed += 1;
      processed += 1;
      await auditOutbox("EMAIL_OUTBOX_ERROR", record, {
        state: "Error",
        errorCode: error.code || "UNKNOWN",
      });
    }
  }
  return { processed, sent, failed };
};
