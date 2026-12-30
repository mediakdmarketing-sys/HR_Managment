// Recruitment mailbox: received mail (recruitmentEmailReplies), mail sent from the HRMS
// (recruitmentSentEmails) and older bulk-send logs, presented as Inbox / Sent / Trash with
// conversation threads. Emails are never deleted: "delete" moves a message to Trash
// (deletedAt) and it can be restored. This module only reads and writes Firestore; SMTP
// delivery is done by the caller.
import { createHash, randomUUID } from "node:crypto";

export const RECEIVED = "received";
export const SENT = "sent";
export const LEGACY_SENT = "legacy-sent";
const MAIN_ACCOUNT_ID = "main";

const RECEIVED_COLLECTION = "recruitmentEmailReplies";
const SENT_COLLECTION = "recruitmentSentEmails";
const MAX_LIST = 1000;
const PREVIEW_LENGTH = 140;

// Message-IDs from real headers look like <local@domain>; synthetic IDs such as
// "<mailbox>-uid42" (used when a message has none) must never be sent as threading headers.
export const isHeaderMessageId = (value) =>
  typeof value === "string" && /^<[^<>\s@]+@[^<>\s@]+>$/.test(value.trim());

const normalizeReferences = (value) => {
  const list = Array.isArray(value) ? value : String(value || "").split(/\s+/);
  return list.map((item) => String(item).trim()).filter(isHeaderMessageId).slice(-20);
};

export const threadIdFor = (rootKey) =>
  `t_${createHash("sha256").update(String(rootKey)).digest("hex").slice(0, 32)}`;

export const replySubject = (subject) => {
  const clean = String(subject || "").trim();
  if (!clean) return "Re: (no subject)";
  return /^re:/i.test(clean) ? clean : `Re: ${clean}`;
};

const notFound = () => Object.assign(new Error("Email was not found"), { code: "NOT_FOUND" });
const invalid = (message) => Object.assign(new Error(message), { code: "INVALID_PAYLOAD" });

// Characters that take space but show nothing (mail layout padding): zero-width and joiner characters,
// soft hyphens, the combining grapheme joiner, byte-order marks.
const INVISIBLE = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF]/g;
// The list preview is for reading at a glance (QA U-3): no tracking links, no invisible padding, and no
// pasted "Forwarded message" header block. The full message body is never changed.
export const previewText = (text) => String(text || "")
  .replace(INVISIBLE, "")
  .replace(/-{3,}\s*Forwarded message\s*-{3,}\s*(?:(?:From|Date|Sent|Subject|To|Cc|Reply-To):[^\n]*(?:\n|$))*/gi, " ")
  .replace(/<?\bhttps?:\/\/[^\s<>)]+>?/gi, " ")
  .replace(/\[\s*\]/g, " ");

const preview = (text) => {
  const flat = previewText(text).replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW_LENGTH ? `${flat.slice(0, PREVIEW_LENGTH - 1)}…` : flat;
};

const receivedThreadId = (row) => row.threadId || threadIdFor(row.providerMessageId || `received:${row.id}`);

const attachmentSummary = (attachments) =>
  (Array.isArray(attachments) ? attachments : []).map((item) => ({
    fileName: item.fileName || "attachment",
    contentType: item.contentType || "application/octet-stream",
    size: Number(item.size) || 0,
    stored: Boolean(item.attachmentId),
    attachmentId: item.attachmentId || null,
    note: item.attachmentId ? null : item.note || "Not stored",
  }));

// Shapes shared by the list (no body) and the reader (with body).
const fromReceived = (row) => ({
  kind: RECEIVED,
  id: row.id,
  threadId: receivedThreadId(row),
  mailboxId: row.mailboxId || MAIN_ACCOUNT_ID,
  mailboxAddress: row.mailboxAddress || "",
  source: row.source || "Other/Unknown",
  sourceReason: row.sourceReason || "No source evidence was stored",
  fromName: row.fromName || "",
  fromEmail: row.fromEmail || "",
  toEmail: row.toEmail || "",
  subject: row.subject || "",
  date: row.receivedAt || row.createdAt || null,
  isRead: Boolean(row.isRead ?? row.is_read),
  candidateId: row.candidateId || null,
  applicationId: row.applicationId || null,
  processingStatus: row.processingStatus || null,
  processingNote: row.processingNote || null,
  lastRepliedAt: row.lastRepliedAt || null,
  deletedAt: row.deletedAt || null,
  attachments: attachmentSummary(row.attachments),
  status: null,
  simulated: false,
});

const fromSent = (row) => ({
  kind: SENT,
  id: row.id,
  threadId: row.threadId,
  mailboxId: row.mailboxId || MAIN_ACCOUNT_ID,
  // The name in the real From header (the mailbox's sender name); the staff member who pressed send is separate (QA R4-7).
  fromName: row.fromDisplayName || row.sentByName || "",
  fromIsIdentity: Boolean(row.fromDisplayName),
  sentByName: row.sentByName || "",
  fromEmail: row.fromEmail || "",
  toName: row.toName || "",
  toEmail: row.toEmail || "",
  subject: row.subject || "",
  date: row.sentAt || row.createdAt || null,
  isRead: row.isRead !== false,
  candidateId: row.candidateId || null,
  inReplyToEmailId: row.inReplyToEmailId || null,
  inReplyToKind: row.inReplyToKind || null,
  jobId: row.jobId || null,
  emailType: row.emailType || (row.inReplyToEmailId ? "Reply" : "Manual email"),
  status: row.status,
  simulated: row.deliveryMode === "simulated",
  deliveryMode: row.deliveryMode,
  error: row.error || null,
  deletedAt: row.deletedAt || null,
  attachments: [],
});

const fromLegacy = (send, recipients) => ({
  kind: LEGACY_SENT,
  id: send.id,
  threadId: `legacy_${send.id}`,
  fromName: "",
  fromEmail: "",
  toName: "",
  toEmail: recipients.map((recipient) => recipient.recipient).filter(Boolean).join(", "),
  recipients: recipients.map((recipient) => ({ email: recipient.recipient, status: recipient.status, error: recipient.error || null })),
  subject: send.subject || "",
  date: send.createdAt || null,
  isRead: true,
  candidateId: null,
  status: send.status === "DryRun" ? "Simulated" : send.status,
  simulated: send.status === "DryRun",
  deletedAt: null,
  attachments: [],
  readOnly: true,
});

const withBody = (shape, body) => ({ ...shape, body: String(body || "") });
const listShape = ({ ...shape }, body) => ({ ...shape, preview: preview(body) });

const byDate = (direction) => (a, b) => {
  const left = Date.parse(a.date) || 0;
  const right = Date.parse(b.date) || 0;
  return direction === "asc" ? left - right : right - left;
};

export const createRecruitmentMailbox = ({ database, now = () => new Date().toISOString() }) => {
  const all = async (collection) => {
    const snapshot = await database.collection(collection).limit(MAX_LIST).get();
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  };
  const where = async (collection, field, value, limit = MAX_LIST) => {
    const snapshot = await database.collection(collection).where(field, "==", value).limit(limit).get();
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  };
  const collectionFor = (kind) => {
    if (kind === RECEIVED) return RECEIVED_COLLECTION;
    if (kind === SENT) return SENT_COLLECTION;
    if (kind === LEGACY_SENT) throw invalid("Older send-history entries are read-only");
    throw invalid("Unknown mailbox");
  };
  const getRaw = async (kind, id) => {
    if (typeof id !== "string" || !id || id.length > 128 || id.includes("/")) throw notFound();
    const snapshot = await database.collection(collectionFor(kind)).doc(id).get();
    if (!snapshot.exists) throw notFound();
    return { id: snapshot.id, ...snapshot.data() };
  };

  // Which conversation an incoming message belongs to: the thread of the newest message it
  // replies to (ours or theirs), otherwise a new thread rooted at its own Message-ID.
  const resolveInboundThread = async ({ messageId, inReplyTo, references, mailboxId = MAIN_ACCOUNT_ID }) => {
    const receivingMailboxId = String(mailboxId || MAIN_ACCOUNT_ID).trim() || MAIN_ACCOUNT_ID;
    const chain = [...normalizeReferences(references), ...normalizeReferences(inReplyTo)].reverse();
    for (const reference of [...new Set(chain)]) {
      const sent = (await where(SENT_COLLECTION, "providerMessageId", reference, 100))
        .find((row) => (row.mailboxId || MAIN_ACCOUNT_ID) === receivingMailboxId);
      if (sent) return {
        threadId: sent.threadId,
        candidateId: sent.candidateId || null,
        mailboxId: sent.mailboxId || MAIN_ACCOUNT_ID,
        related: true,
      };
      const received = (await where(RECEIVED_COLLECTION, "providerMessageId", reference, 100))
        .find((row) => (row.mailboxId || MAIN_ACCOUNT_ID) === receivingMailboxId);
      if (received) {
        const threadId = receivedThreadId(received);
        if (!received.threadId) {
          // Older mail stored before threads existed: record its thread so both messages
          // are found by the same thread query.
          await database.collection(RECEIVED_COLLECTION).doc(received.id).set({
            threadId,
            mailboxId: received.mailboxId || MAIN_ACCOUNT_ID,
          }, { merge: true });
        }
        return {
          threadId,
          candidateId: received.candidateId || null,
          mailboxId: received.mailboxId || MAIN_ACCOUNT_ID,
          related: true,
        };
      }
      // A reply to a Bulk Send / interview invitation email (each has its own Message-ID).
      const [campaignRecipient] = await where("recruitmentCampaignRecipients", "emailMessageId", reference, 1);
      if (campaignRecipient) {
        return {
          threadId: threadIdFor(reference),
          candidateId: campaignRecipient.candidateId || null,
          mailboxId: receivingMailboxId,
          related: true,
          campaignMessageId: reference,
        };
      }
    }
    return {
      threadId: threadIdFor(`${receivingMailboxId}:${messageId}`),
      candidateId: null,
      mailboxId: receivingMailboxId,
      related: false,
    };
  };

  const recordSent = async (data) => {
    const ref = database.collection(SENT_COLLECTION).doc();
    const timestamp = now();
    const record = {
      toEmail: data.toEmail,
      toName: data.toName || "",
      candidateId: data.candidateId || null,
      fromEmail: data.fromEmail || "",
      mailboxId: data.mailboxId || MAIN_ACCOUNT_ID,
      subject: data.subject,
      body: data.body,
      threadId: data.threadId || threadIdFor(`sent:${ref.id}`),
      providerMessageId: data.providerMessageId || null,
      inReplyTo: data.inReplyTo || null,
      references: data.references || [],
      inReplyToEmailId: data.inReplyToEmailId || null,
      inReplyToKind: data.inReplyToKind || null,
      bulkSendId: data.bulkSendId || null,
      jobId: data.jobId || null,
      emailType: data.emailType || "Manual email",
      forwardedFromEmailId: data.forwardedFromEmailId || null,
      sentByUid: data.sentByUid || null,
      sentByName: data.sentByName || "",
      fromDisplayName: data.fromDisplayName || "",
      deliveryMode: data.deliveryMode, // "smtp" (real) or "simulated" (dry run; nothing sent)
      status: data.status,
      error: null,
      isRead: true,
      deletedAt: null,
      sentAt: timestamp,
      createdAt: timestamp,
      updatedAt: timestamp,
      ...(data.testMetadata?.isTestData ? { isTestData: true, seedBatchId: data.testMetadata.seedBatchId } : {}),
    };
    await ref.set(record);
    return { id: ref.id, ...record };
  };

  const findSentByMessageId = async (messageId) => where(SENT_COLLECTION, "providerMessageId", messageId, 5);

  const updateSent = async (id, changes) => {
    // A row that is now Sent carries no failure from an earlier attempt.
    const cleared = changes.status === "Sent" ? { error: null, failureCategory: null } : {};
    await database.collection(SENT_COLLECTION).doc(id).set({ ...cleared, ...changes, updatedAt: now() }, { merge: true });
  };

  // Candidate, job and application status for each message (by candidateId / applicationId).
  const relatedLookup = async () => {
    const [candidates, applications, jobs] = await Promise.all([
      all("recruitmentCandidates"), all("recruitmentApplications"), all("recruitmentJobs"),
    ]);
    const candidateById = new Map(candidates.map((row) => [row.id, row]));
    const applicationById = new Map(applications.map((row) => [row.id, row]));
    const jobById = new Map(jobs.map((row) => [row.id, row]));
    return (row) => {
      const application = row.applicationId ? applicationById.get(row.applicationId) : null;
      const candidate = candidateById.get(row.candidateId || application?.candidateId);
      const job = jobById.get(row.jobId || application?.jobId);
      return {
        candidateName: candidate?.name || null,
        jobId: job?.id || null,
        jobTitle: job?.title || null,
        applicationStatus: application?.status || null,
      };
    };
  };

  // Inbox: received mail. Sent: one row per conversation containing mail sent from the HRMS,
  // showing its latest outgoing message, so replies stay in their conversation instead of
  // appearing as separate rows. Trash: anything deleted. Bulk campaigns are not mail threads
  // and live in Bulk Send History.
  const list = async ({
    box = "inbox",
    search = "",
    filter = "all",
    sort = "newest",
    mailboxId = "",
    source = "",
    allowedMailboxIds = null,
  } = {}) => {
    if (!["inbox", "sent", "trash"].includes(box)) throw invalid("Mailbox must be inbox, sent or trash");
    const related = await relatedLookup();
    let rows;
    if (box === "inbox" || box === "trash") {
      const received = (await all(RECEIVED_COLLECTION))
        .map((row) => ({ ...listShape(fromReceived(row), row.body), ...related(row) }));
      rows = received;
      if (box === "trash") {
        const sent = (await all(SENT_COLLECTION)).map((row) => ({ ...listShape(fromSent(row), row.body), ...related(row) }));
        rows = [...received, ...sent].filter((row) => row.deletedAt);
      } else {
        rows = rows.filter((row) => !row.deletedAt);
      }
    } else {
      const sent = (await all(SENT_COLLECTION)).filter((row) => !row.deletedAt);
      const receivedThreads = new Set((await all(RECEIVED_COLLECTION)).map(receivedThreadId));
      const byThread = new Map();
      for (const row of sent) {
        const group = byThread.get(row.threadId) || [];
        group.push(row);
        byThread.set(row.threadId, group);
      }
      rows = [...byThread.values()].map((group) => {
        group.sort((a, b) => (Date.parse(b.sentAt || b.createdAt) || 0) - (Date.parse(a.sentAt || a.createdAt) || 0));
        const latest = group[0];
        return {
          ...listShape(fromSent(latest), latest.body),
          ...related(latest),
          sentCount: group.length,
          inConversation: receivedThreads.has(latest.threadId) || group.length > 1,
        };
      });
    }

    if (Array.isArray(allowedMailboxIds)) {
      const allowed = new Set(allowedMailboxIds);
      rows = rows.filter((row) => allowed.has(row.mailboxId || MAIN_ACCOUNT_ID));
    }
    if (mailboxId) rows = rows.filter((row) => (row.mailboxId || MAIN_ACCOUNT_ID) === mailboxId);
    if (source) rows = rows.filter((row) => row.kind === RECEIVED && row.source === source);

    if (filter === "unread") rows = rows.filter((row) => !row.isRead);
    else if (filter === "read") rows = rows.filter((row) => row.isRead);
    else if (filter === "attachments") rows = rows.filter((row) => row.attachments.length);
    else if (filter === "needs-review") rows = rows.filter((row) => row.processingStatus === "Needs Review" || row.processingStatus === "Failed");
    else if (filter === "replied") rows = rows.filter((row) => row.kind === RECEIVED && row.lastRepliedAt);
    else if (filter === "not-replied") rows = rows.filter((row) => row.kind === RECEIVED && !row.lastRepliedAt);
    else if (filter === "failed") rows = rows.filter((row) => row.status === "Failed");
    else if (filter === "simulated") rows = rows.filter((row) => row.simulated);
    else if (filter === "delivered") rows = rows.filter((row) => !row.simulated && (row.status === "Sent" || row.status === "Delivered"));

    const term = String(search || "").trim().toLowerCase().slice(0, 200);
    if (term) {
      rows = rows.filter((row) =>
        [row.subject, row.fromName, row.fromEmail, row.toName, row.toEmail, row.preview, row.candidateName, row.jobTitle]
          .some((value) => String(value || "").toLowerCase().includes(term)));
    }
    rows.sort(byDate(sort === "oldest" ? "asc" : "desc"));
    return rows;
  };

  // Links a received email to an existing candidate (e.g. a reply from another address).
  const linkCandidate = async (id, candidateId) => {
    const raw = await getRaw(RECEIVED, id);
    if (typeof candidateId !== "string" || !candidateId || candidateId.includes("/")) throw invalid("Choose a candidate");
    const candidate = await database.collection("recruitmentCandidates").doc(candidateId).get();
    if (!candidate.exists) throw notFound();
    await database.collection(RECEIVED_COLLECTION).doc(id).set({ candidateId, updatedAt: now() }, { merge: true });
    return { id: raw.id, candidateId };
  };

  // One message with its whole conversation (oldest first), including bodies.
  const getConversation = async (kind, id) => {
    if (kind === LEGACY_SENT) {
      const snapshot = await database.collection("recruitmentBulkSends").doc(id).get();
      if (!snapshot.exists || snapshot.data().channel !== "Email") throw notFound();
      const send = { id: snapshot.id, ...snapshot.data() };
      const recipients = await where("recruitmentBulkSendRecipients", "sendId", id);
      const message = withBody(fromLegacy(send, recipients), send.message);
      return { message, thread: [message] };
    }
    const raw = await getRaw(kind, id);
    const message = kind === RECEIVED ? withBody(fromReceived(raw), raw.body) : withBody(fromSent(raw), raw.body);
    const [received, sent] = await Promise.all([
      raw.threadId ? where(RECEIVED_COLLECTION, "threadId", message.threadId) : Promise.resolve([raw].filter(() => kind === RECEIVED)),
      where(SENT_COLLECTION, "threadId", message.threadId),
    ]);
    const thread = [
      ...received.map((row) => withBody(fromReceived(row), row.body)),
      ...sent.map((row) => withBody(fromSent(row), row.body)),
    ];
    if (!thread.some((item) => item.kind === message.kind && item.id === message.id)) thread.push(message);
    thread.sort(byDate("asc"));
    const lookup = await relatedLookup();
    const linked = thread.find((item) => item.candidateId || item.applicationId) || raw;
    return { message, thread, related: { candidateId: linked.candidateId || null, applicationId: linked.applicationId || null, ...lookup(linked) } };
  };

  const setRead = async (kind, id, isRead) => {
    if (typeof isRead !== "boolean") throw invalid("isRead must be true or false");
    await getRaw(kind, id);
    await database.collection(collectionFor(kind)).doc(id).set({ isRead, updatedAt: now() }, { merge: true });
    return { kind, id, isRead };
  };

  const moveToTrash = async (kind, id, user) => {
    const raw = await getRaw(kind, id);
    if (raw.deletedAt) return { kind, id, deletedAt: raw.deletedAt };
    const deletedAt = now();
    await database.collection(collectionFor(kind)).doc(id).set({
      deletedAt,
      deletedBy: user?.uid || user?.id || null,
      updatedAt: deletedAt,
    }, { merge: true });
    return { kind, id, deletedAt };
  };

  const restore = async (kind, id, user) => {
    await getRaw(kind, id);
    const restoredAt = now();
    await database.collection(collectionFor(kind)).doc(id).set({
      deletedAt: null,
      deletedBy: null,
      restoredAt,
      restoredBy: user?.uid || user?.id || null,
      updatedAt: restoredAt,
    }, { merge: true });
    return { kind, id, deletedAt: null };
  };

  // Everything needed to send a reply to `kind/id`. The recipient comes from the stored
  // message, never from the client, so a reply always goes back to the right person.
  const prepareReply = async (kind, id) => {
    const raw = await getRaw(kind, id);
    if (raw.deletedAt) throw invalid("Restore this email from Trash before replying");
    const toEmail = kind === RECEIVED ? raw.fromEmail : raw.toEmail;
    if (!toEmail) throw invalid("This email has no address to reply to");
    let threadId = raw.threadId;
    const mailboxId = raw.mailboxId || MAIN_ACCOUNT_ID;
    if (!threadId || !raw.mailboxId) {
      // Older received mail had no stored thread; fix its thread now so the reply joins it.
      threadId = threadId || receivedThreadId({ ...raw, id });
      await database.collection(collectionFor(kind)).doc(id).set({ threadId, mailboxId }, { merge: true });
    }
    const parentId = isHeaderMessageId(raw.providerMessageId) ? raw.providerMessageId.trim() : null;
    const references = [...normalizeReferences(raw.references), ...(parentId ? [parentId] : [])].slice(-20);
    return {
      original: raw,
      toEmail,
      toName: kind === RECEIVED ? raw.fromName || "" : raw.toName || "",
      candidateId: raw.candidateId || null,
      mailboxId,
      subject: replySubject(raw.subject),
      threadId,
      inReplyTo: parentId,
      references,
    };
  };

  const markReplied = async (kind, id) => {
    const timestamp = now();
    await database.collection(collectionFor(kind)).doc(id).set({
      lastRepliedAt: timestamp,
      ...(kind === RECEIVED ? { isRead: true } : {}),
      updatedAt: timestamp,
    }, { merge: true });
  };

  const mailboxIdFor = async (kind, id) => {
    if (kind === LEGACY_SENT) return MAIN_ACCOUNT_ID;
    const raw = await getRaw(kind, id);
    return raw.mailboxId || MAIN_ACCOUNT_ID;
  };

  const mailboxIdsForAttachment = async (attachmentId) => {
    const received = await all(RECEIVED_COLLECTION);
    const fromEmail = received
      .filter((item) => (Array.isArray(item.attachments) ? item.attachments : [])
        .some((attachment) => attachment.attachmentId === attachmentId))
      .map((item) => item.mailboxId || MAIN_ACCOUNT_ID);
    if (fromEmail.length) return [...new Set(fromEmail)];
    const attachment = await database.collection("recruitmentAttachments").doc(attachmentId).get();
    return attachment.exists && attachment.data().mailboxId ? [attachment.data().mailboxId] : [];
  };

  return {
    resolveInboundThread,
    recordSent,
    updateSent,
    list,
    linkCandidate,
    relatedLookup,
    findSentByMessageId,
    sentForCandidate: (candidateId) => where(SENT_COLLECTION, "candidateId", candidateId),
    receivedForCandidate: (candidateId) => where(RECEIVED_COLLECTION, "candidateId", candidateId),
    getConversation,
    setRead,
    moveToTrash,
    restore,
    prepareReply,
    markReplied,
    mailboxIdFor,
    mailboxIdsForAttachment,
  };
};

// Our own Message-ID for an outgoing email, on the sending account's domain.
export const newMessageId = (fromAddress) => {
  const domain = String(fromAddress || "").split("@")[1]?.trim() || "hrms.local";
  return `<${randomUUID()}@${domain.replace(/[^a-z0-9.-]/gi, "") || "hrms.local"}>`;
};
