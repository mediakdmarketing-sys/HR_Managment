// Meta WhatsApp Cloud API webhook (public: Meta calls it, so there is no HR login here).
// Every POST must carry a valid X-Hub-Signature-256 made with WHATSAPP_APP_SECRET over the raw
// body; anything else is rejected. It records delivery statuses for reminder messages
// ("Delivered" comes only from here) and treats a STOP reply as a consent withdrawal.
import express from "express";
import { recruitmentFirestore } from "../services/recruitmentFirebaseService.js";
import { setWhatsappConsent } from "../services/recruitmentEmailService.js";
import { normalizePhone } from "../utils/phoneNumber.js";
import { statusFromWebhook, verifyWebhookHandshake, verifyWebhookSignature } from "../utils/whatsappProvider.js";

const router = express.Router();
const STOP_WORDS = new Set(["stop", "unsubscribe", "stop all", "cancel"]);

router.get("/", (req, res) => {
  if (verifyWebhookHandshake({ mode: req.query["hub.mode"], token: req.query["hub.verify_token"] })) {
    return res.status(200).type("text/plain").send(String(req.query["hub.challenge"] || ""));
  }
  return res.sendStatus(403);
});

const recordStatus = async (status) => {
  const next = statusFromWebhook(status.status);
  if (!next || !status.id) return;
  const reminders = recruitmentFirestore.rawCollection("recruitmentReminders");
  const matches = await reminders.where("providerMessageId", "==", String(status.id)).get();
  for (const doc of matches.docs) {
    const current = doc.data();
    // Never move backwards (e.g. a late "sent" after "delivered").
    if (current.status === "Delivered" && next !== "Failed") continue;
    const timestamp = new Date().toISOString();
    const error = status.errors?.[0];
    await reminders.doc(doc.id).set({
      status: next,
      ...(status.status === "read" ? { readAt: timestamp } : {}),
      ...(next === "Delivered" ? { deliveredAt: timestamp } : {}),
      reason: next === "Failed" ? `WhatsApp could not deliver the message${error?.code ? ` (code ${Number(error.code)})` : ""}` : null,
      history: [...(current.history || []), { at: timestamp, status: next, reason: next === "Failed" ? "Reported by WhatsApp" : null }].slice(-20),
      updatedAt: timestamp,
    }, { merge: true });
  }
};

const recordStop = async (message) => {
  const text = String(message.text?.body || "").trim().toLowerCase();
  if (!STOP_WORDS.has(text) || !message.from) return;
  const phone = normalizePhone(`+${message.from}`);
  if (!phone) return;
  const candidates = await recruitmentFirestore.list("recruitmentCandidates", { limit: 1000 });
  for (const candidate of candidates.filter((item) => normalizePhone(item.phone) === phone && item.whatsappConsent?.status === "granted")) {
    await setWhatsappConsent(candidate.id, { granted: false, note: "Candidate replied STOP on WhatsApp" }, { via: "WhatsApp STOP reply" });
  }
};

router.post("/", express.raw({ type: "*/*", limit: "1mb" }), async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
  if (!verifyWebhookSignature(raw, req.get("x-hub-signature-256"))) return res.sendStatus(401);
  let payload;
  try { payload = JSON.parse(raw.toString("utf8")); } catch { return res.sendStatus(400); }
  try {
    for (const entry of payload.entry || []) {
      for (const change of entry.changes || []) {
        for (const status of change.value?.statuses || []) await recordStatus(status);
        for (const message of change.value?.messages || []) await recordStop(message);
      }
    }
  } catch (error) {
    console.error(`[WhatsApp webhook] Processing failed: ${error.code || "error"}`);
  }
  // Meta retries on non-2xx; the payload was authenticated, so acknowledge it.
  return res.sendStatus(200);
});

export default router;
