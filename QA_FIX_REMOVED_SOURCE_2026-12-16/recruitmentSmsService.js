// SMS in Candidate Chat (GoHighLevel). Every SMS HR sends is stored as a chat message of the
// candidate with GoHighLevel's message, conversation and contact IDs. A read-only sync then
// takes the real status from GoHighLevel (Sent -> Delivered / Failed with the provider's
// reason) and adds the candidate's actual replies, each once (keyed by GoHighLevel's message
// ID). HR notes (type "note") are never sent and are kept apart from SMS (type "sms").
//
// "Sent" means GoHighLevel accepted the message. Only GoHighLevel's own status makes it
// "Delivered" or "Failed".
import { recruitmentFirestore } from "./recruitmentFirebaseService.js";
import { findGhlContactId, listGhlSmsMessages, messagingStatus, normalizePhone, sendSms } from "../utils/messagingProvider.js";

const MAX_TEXT = 1000;
const now = () => new Date().toISOString();
const invalid = (message, code = "INVALID_PAYLOAD") => Object.assign(new Error(message), { code });

const smsMessagesOf = async (candidateId) =>
  (await recruitmentFirestore.list("recruitmentMessages", { candidateId, limit: 1000 })).filter((row) => row.type === "sms");

const createMessage = async (payload) => {
  try {
    return await recruitmentFirestore.create("recruitmentMessages", payload, { internal: true });
  } catch (error) {
    if (error.code === "DUPLICATE_RECORD") return null; // the same provider message, already stored
    throw error;
  }
};

/**
 * Sends one SMS to the candidate's stored number and records it in their chat. The number is
 * read from the candidate record, never taken from the browser. Returns the chat message.
 */
export const sendCandidateSms = async (candidateId, text, { user, fetchImpl } = {}) => {
  const message = String(text || "").trim();
  if (!message || message.length > MAX_TEXT) throw invalid(`Enter a message of up to ${MAX_TEXT} characters`);
  const candidate = await recruitmentFirestore.get("recruitmentCandidates", candidateId);
  if (!String(candidate.phone || "").trim()) throw invalid("This candidate has no phone number");
  if (!normalizePhone(candidate.phone)) throw invalid("The candidate's phone number must be in international format, e.g. +94 77 123 4567");
  if (!messagingStatus().configured) throw invalid("SMS is not configured", "CONFIG_REQUIRED");
  const base = {
    candidateId, type: "sms", channel: "sms", direction: "outbound", sender: "HR", message,
    sentByName: user?.name || user?.email || "HR", sentAt: now(), source: "HRMS",
  };
  try {
    const sent = await sendSms({ phone: candidate.phone, message, name: candidate.name || "", email: candidate.email || "", fetchImpl });
    const record = await createMessage({
      ...base, status: "Sent", providerStatus: "accepted",
      providerMessageId: sent.providerMessageId || null, providerConversationId: sent.conversationId || null, providerContactId: sent.contactId || null,
    });
    return record || { ...base, status: "Sent" };
  } catch (error) {
    if (["MESSAGING_INVALID_PHONE", "MESSAGING_INVALID_MESSAGE", "MESSAGING_NOT_CONFIGURED"].includes(error.code)) throw invalid(error.message);
    const record = await createMessage({ ...base, status: "Failed", providerError: error.message || "The SMS provider refused the message" });
    throw Object.assign(new Error(error.message || "The SMS provider refused the message"), { code: "SMS_FAILED", record });
  }
};

const syncing = new Map(); // candidateId -> running sync (one at a time per candidate)

/**
 * Reads the candidate's GoHighLevel conversation (GET only) and brings the chat up to date:
 * status of SMS sent from the HRMS, the candidate's replies, and SMS sent from GoHighLevel
 * itself. Returns { synced, updated, added, reason? }.
 */
export const syncCandidateSms = (candidateId, options = {}) => {
  if (!syncing.has(candidateId)) {
    const run = runSync(candidateId, options).finally(() => syncing.delete(candidateId));
    syncing.set(candidateId, run);
  }
  return syncing.get(candidateId);
};

const runSync = async (candidateId, { fetchImpl } = {}) => {
  if (!messagingStatus().configured) return { synced: false, updated: 0, added: 0, reason: "SMS is not configured" };
  const candidate = await recruitmentFirestore.get("recruitmentCandidates", candidateId);
  const stored = await smsMessagesOf(candidateId);
  const contactId = stored.find((row) => row.providerContactId)?.providerContactId || await findGhlContactId({ phone: candidate.phone, fetchImpl });
  if (!contactId) return { synced: false, updated: 0, added: 0, reason: "No GoHighLevel contact exists for this number yet" };
  const conversationId = stored.find((row) => row.providerConversationId)?.providerConversationId || null;
  const remote = await listGhlSmsMessages({ contactId, conversationId, fetchImpl });
  const byProviderId = new Map(stored.filter((row) => row.providerMessageId).map((row) => [row.providerMessageId, row]));
  let updated = 0;
  let added = 0;
  for (const item of remote) {
    const existing = byProviderId.get(item.providerMessageId);
    if (existing) {
      if (existing.direction === "outbound" && (existing.status !== item.status || existing.providerError !== item.error)) {
        await recruitmentFirestore.update("recruitmentMessages", existing.id, {
          status: item.status, providerStatus: item.providerStatus, providerError: item.error,
          ...(item.status === "Delivered" && !existing.deliveredAt ? { deliveredAt: now() } : {}),
        }, { internal: true });
        updated += 1;
      }
      continue;
    }
    const record = await createMessage({
      candidateId, type: "sms", channel: "sms", direction: item.direction,
      sender: item.direction === "inbound" ? "Candidate" : "HR",
      message: item.text || "(no text)",
      status: item.status, providerStatus: item.providerStatus, providerError: item.error,
      providerMessageId: item.providerMessageId, providerConversationId: item.conversationId, providerContactId: contactId,
      source: item.direction === "inbound" ? "Candidate" : "GoHighLevel",
      ...(item.direction === "inbound" ? { receivedAt: item.at || now() } : { sentAt: item.at || now() }),
    });
    if (record) added += 1;
  }
  return { synced: true, updated, added };
};

const matchGhlMessage = (msgs, { providerMessageId, text, createdAt, claimedIds }) => {
  if (providerMessageId) {
    const byId = msgs.find((m) => m.providerMessageId === providerMessageId);
    if (byId) return byId;
  }
  const targetText = String(text || "").trim();
  const targetTime = Date.parse(createdAt || "");
  if (!targetText || !Number.isFinite(targetTime)) return null;
  let best = null;
  let bestDiff = Infinity;
  for (const m of msgs) {
    if (m.direction !== "outbound") continue;
    if (claimedIds?.has(m.providerMessageId)) continue;
    const msgText = String(m.text || "").trim();
    if (msgText !== targetText && !msgText.startsWith(targetText)) continue;
    const diff = Math.abs(Date.parse(m.at || "") - targetTime);
    if (Number.isFinite(diff) && diff <= 5 * 60 * 1000 && diff < bestDiff) {
      best = m;
      bestDiff = diff;
    }
  }
  if (best && claimedIds) claimedIds.add(best.providerMessageId);
  return best;
};

/**
 * Synchronizes GoHighLevel delivery statuses (Delivered / Failed + error reason) back to
 * legacy SMS bulk sends (recruitmentBulkSends / recruitmentBulkSendRecipients) and campaign
 * SMS deliveries (recruitmentCampaignRecipients). GET requests only; sends nothing.
 */
export const syncBulkSmsStatuses = async ({ fetchImpl } = {}) => {
  if (!messagingStatus().configured) return { synced: false, updated: 0, reason: "SMS is not configured" };
  const ghlCache = new Map(); // contactKey -> { contactId, msgs }
  const loadGhl = async (phone, contactIdHint = null, conversationIdHint = null) => {
    const key = contactIdHint || String(phone || "").trim();
    if (!key) return { contactId: null, msgs: [] };
    if (ghlCache.has(key)) return ghlCache.get(key);
    const contactId = contactIdHint || await findGhlContactId({ phone, fetchImpl }).catch(() => null);
    if (!contactId) {
      const empty = { contactId: null, msgs: [] };
      ghlCache.set(key, empty);
      return empty;
    }
    const msgs = await listGhlSmsMessages({ contactId, conversationId: conversationIdHint || null, fetchImpl }).catch(() => []);
    const entry = { contactId, msgs };
    ghlCache.set(key, entry);
    return entry;
  };

  let updated = 0;
  const claimedIds = new Set();

  // 1. Legacy bulk sends (Earlier send log)
  const [sends, recipients] = await Promise.all([
    recruitmentFirestore.list("recruitmentBulkSends", { limit: 500 }),
    recruitmentFirestore.list("recruitmentBulkSendRecipients", { limit: 1000 }),
  ]);
  const smsSends = new Map(sends.filter((s) => s.channel === "SMS").map((s) => [s.id, s]));
  const affectedSendIds = new Set();
  for (const recipient of recipients) {
    const parent = smsSends.get(recipient.sendId);
    if (!parent || recipient.status !== "Sent") continue;
    const { contactId, msgs } = await loadGhl(recipient.recipient, recipient.providerContactId, recipient.providerConversationId);
    if (!contactId || !msgs.length) continue;
    const matched = matchGhlMessage(msgs, {
      providerMessageId: recipient.providerMessageId,
      text: parent.message,
      createdAt: recipient.createdAt || parent.createdAt,
      claimedIds,
    });
    if (!matched || !["Delivered", "Failed"].includes(matched.status)) continue;
    await recruitmentFirestore.update("recruitmentBulkSendRecipients", recipient.id, {
      status: matched.status,
      error: matched.error || null,
      providerMessageId: matched.providerMessageId,
      providerConversationId: matched.conversationId || null,
      providerContactId: contactId,
      providerStatus: matched.providerStatus || null,
      ...(matched.status === "Delivered" ? { deliveredAt: matched.at || now() } : {}),
    }, { internal: true });
    affectedSendIds.add(parent.id);
    updated += 1;
  }

  if (affectedSendIds.size) {
    const refreshedRecipients = await recruitmentFirestore.list("recruitmentBulkSendRecipients", { limit: 1000 });
    for (const sendId of affectedSendIds) {
      const rows = refreshedRecipients.filter((r) => r.sendId === sendId);
      if (!rows.length) continue;
      const statuses = rows.map((r) => r.status);
      let nextStatus = "Sent";
      if (statuses.every((s) => s === "Failed")) nextStatus = "Failed";
      else if (statuses.every((s) => s === "Delivered")) nextStatus = "Delivered";
      else if (statuses.some((s) => s === "Failed") && statuses.some((s) => s === "Delivered" || s === "Sent")) nextStatus = "Partially successful";
      await recruitmentFirestore.update("recruitmentBulkSends", sendId, { status: nextStatus }, { internal: true });
    }
  }

  // 2. Campaign SMS deliveries
  const campSnap = await recruitmentFirestore.rawCollection("recruitmentCampaignRecipients").get().catch(() => ({ docs: [] }));
  const affectedCampaigns = new Set();
  for (const doc of campSnap.docs) {
    const row = doc.data();
    const delivery = row.messageDelivery;
    if (!delivery || delivery.status !== "Sent") continue;
    const { contactId, msgs } = await loadGhl(row.phone, delivery.providerContactId, delivery.providerConversationId);
    if (!contactId || !msgs.length) continue;
    const matched = matchGhlMessage(msgs, {
      providerMessageId: delivery.providerMessageId,
      text: delivery.body,
      createdAt: delivery.lastAttemptAt || row.createdAt,
      claimedIds,
    });
    if (!matched || !["Delivered", "Failed"].includes(matched.status)) continue;
    const timestamp = now();
    await doc.ref.set({
      messageDelivery: {
        ...delivery,
        status: matched.status,
        reason: matched.error || null,
        providerMessageId: matched.providerMessageId,
        providerConversationId: matched.conversationId || null,
        providerContactId: contactId,
        providerStatus: matched.providerStatus || null,
        history: [...(delivery.history || []), { at: timestamp, status: matched.status, reason: matched.error || null }].slice(-20),
      },
      updatedAt: timestamp,
    }, { merge: true });
    if (row.campaignId) affectedCampaigns.add(row.campaignId);
    updated += 1;
  }

  if (affectedCampaigns.size) {
    const { refreshCampaign } = await import("./recruitmentCampaignService.js");
    for (const campaignId of affectedCampaigns) {
      await refreshCampaign(campaignId).catch(() => {});
    }
  }

  return { synced: true, updated };
};

/**
 * Syncs every candidate with an SMS in the last 30 days (background job) plus bulk/campaign SMS
 * statuses. Errors are logged as codes only; one candidate failing never stops the others.
 */
export const syncRecentSms = async ({ fetchImpl } = {}) => {
  if (!messagingStatus().configured) return { candidates: 0, bulkUpdated: 0 };
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const recent = (await recruitmentFirestore.list("recruitmentMessages", { type: "sms", limit: 1000 }))
    .filter((row) => String(row.sentAt || row.receivedAt || row.createdAt || "") >= since);
  const candidateIds = [...new Set(recent.map((row) => row.candidateId).filter(Boolean))];
  for (const candidateId of candidateIds) {
    try {
      await syncCandidateSms(candidateId, { fetchImpl });
    } catch (error) {
      console.error(`[SMS sync] candidate ${candidateId}: ${error.code || "error"}`);
    }
  }
  let bulkUpdated = 0;
  try {
    const bulkResult = await syncBulkSmsStatuses({ fetchImpl });
    bulkUpdated = bulkResult.updated || 0;
  } catch (error) {
    console.error(`[SMS sync] bulk status sync: ${error.code || "error"}`);
  }
  return { candidates: candidateIds.length, bulkUpdated };
};

