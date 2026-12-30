/**
 * The candidate's assessment — /api/assessment
 * No sign-in: the private token in the request body is the only thing that grants access, and it
 * reaches one application's assessment (services/assessmentService.js). Correct answers, marks
 * given by HR and the result are never part of a reply.
 */
import express from "express";
import { createRateLimit } from "../middleware/rateLimitMiddleware.js";
import { announceSubmission, auditCandidate } from "../services/assessmentNotices.js";
import { recruitmentFirestore } from "../services/recruitmentFirebaseService.js";

const router = express.Router();
const openLimit = createRateLimit(30, "Too many attempts. Please wait a minute and try again.");
// Answers are saved as the candidate types, so saving has a larger allowance.
const saveLimit = createRateLimit(120, "Saving too often. Please wait a moment.");
const MAX_BYTES = 700 * 1024;

// Cloud Functions reads the body before Express does, so express.json's own limit does not apply
// there. The size actually received is checked too.
const atMost = (req, res, next) => {
  const size = Math.max(Number(req.headers["content-length"]) || 0, req.rawBody?.length || 0);
  if (size > MAX_BYTES) return res.status(413).json({ success: false, message: "Your answers are too long to save." });
  return next();
};
const body = express.json({ limit: MAX_BYTES });

// A recording of up to 5 MB is about 6.7 MB once encoded.
const AUDIO_BYTES = 8 * 1024 * 1024;
const audioLimit = createRateLimit(20, "Too many uploads. Please wait a minute and try again.");
const atMostAudio = (req, res, next) => {
  const size = Math.max(Number(req.headers["content-length"]) || 0, req.rawBody?.length || 0);
  if (size > AUDIO_BYTES) return res.status(413).json({ success: false, message: "The recording is larger than 5 MB. Please send a shorter one." });
  return next();
};

const STATUS = { CONFIG_REQUIRED: 503, INVALID_LINK: 404, LINK_EXPIRED: 410, ALREADY_SUBMITTED: 409, STATUS_CONFLICT: 409, INCOMPLETE: 400, INVALID_PAYLOAD: 400 };

// Names shown on the page. Nothing else about the candidate or the job is sent.
const heading = async (record) => {
  const [candidate, job, companyName] = await Promise.all([
    recruitmentFirestore.get("recruitmentCandidates", record.candidateId).catch(() => null),
    recruitmentFirestore.get("recruitmentJobs", record.jobId).catch(() => null),
    recruitmentFirestore.templates.companyName(),
  ]);
  return { candidateName: candidate?.name || "", jobTitle: job?.title || record.position || "", companyName };
};

const handle = (work) => async (req, res) => {
  try {
    const { view, record, autoSubmitted } = await work(recruitmentFirestore.assessments, req.body || {});
    if (autoSubmitted) await announceSubmission(autoSubmitted);
    res.json({ success: true, data: { ...(await heading(record)), ...view } });
  } catch (error) {
    if (error.autoSubmitted) await announceSubmission(error.autoSubmitted);
    const status = STATUS[error.code];
    if (!status) {
      console.error(`[Assessment] ${error.code || error.message}`);
      return res.status(500).json({ success: false, message: "Something went wrong. Your saved answers are kept; please try again." });
    }
    res.status(status).json({ success: false, code: error.code, message: error.message, ...(error.unanswered ? { unanswered: error.unanswered } : {}) });
  }
};

router.post("/open", openLimit, atMost, body, handle((store, { token }) => store.open(token)));
router.post("/start", openLimit, atMost, body, handle(async (store, { token }) => {
  const result = await store.start(token);
  await auditCandidate("ASSESSMENT_STARTED", result.record, { attempt: result.record.attempts.length });
  return result;
}));
router.post("/save", saveLimit, atMost, body, handle((store, { token, answers }) => store.save(token, answers || {})));
router.post("/submit", openLimit, atMost, body, handle(async (store, { token, answers }) => {
  const result = await store.submit(token, answers);
  await announceSubmission(result.record);
  return result;
}));

// A voice note for one question. The recording is checked by its content on the server.
router.post("/audio", audioLimit, atMostAudio, express.json({ limit: AUDIO_BYTES }), handle(async (store, { token, questionId, fileName, fileBase64, durationSeconds }) => {
  const result = await store.attachAudio(token, String(questionId || ""), { fileName, base64: fileBase64, durationSeconds });
  await auditCandidate("ASSESSMENT_VOICE_NOTE_ADDED", result.record, { question: String(questionId) });
  return result;
}));
router.post("/audio/remove", openLimit, atMost, body, handle((store, { token, questionId }) => store.removeAudio(token, String(questionId || ""))));

export default router;
