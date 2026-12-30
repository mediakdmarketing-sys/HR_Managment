/**
 * HR's assessment pages — mounted by index.js at /api/recruitment/assessments, ahead of the
 * recruitment router. Every request needs a signed-in HR user and replies have secrets removed,
 * exactly as for the rest of /api/recruitment.
 */
import express from "express";
import { appLinkBase } from "../config/origins.js";
import authenticate from "../middleware/authMiddleware.js";
import requirePermission from "../middleware/permissionMiddleware.js";
import { emailRateLimit } from "../middleware/rateLimitMiddleware.js";
import { assessmentUrl } from "../services/assessmentEmail.js";
import { announceSubmission } from "../services/assessmentNotices.js";
import { ASSESSMENT_RESULTS, createLinkSecret } from "../services/assessmentService.js";
import { sendAssessmentInvitation } from "../services/recruitmentEmailService.js";
import { recruitmentFirestore } from "../services/recruitmentFirebaseService.js";
import { statusOf } from "../utils/applicationStatus.js";
import { QUESTION_TYPES, LIMITS } from "../utils/assessmentRules.js";
import { describeOfficial, installOfficial } from "../services/officialQuestionnaires.js";
import { describeProposed, installProposed } from "../services/proposedQuestionnaires.js";
import { departmentOptions } from "../utils/departments.js";
import { redactJsonResponses } from "../utils/mailSecurity.js";
import { STAGES, stageOf, timelineOf } from "../utils/recruitmentStage.js";

const router = express.Router();
// The same protection as the rest of /api/recruitment, which this is mounted beside.
router.use(authenticate);
router.use(redactJsonResponses);
const settingsOnly = requirePermission("settings");
const store = () => recruitmentFirestore.assessments;

const STATUS = { CONFIG_REQUIRED: 503, INVALID_PAYLOAD: 400, NOT_FOUND: 404, STATUS_CONFLICT: 409, DUPLICATE_RECORD: 409 };
const handle = (work, created = false) => async (req, res) => {
  try {
    res.status(created ? 201 : 200).json({ success: true, data: await work(req) });
  } catch (error) {
    const status = STATUS[error.code];
    if (!status) console.error(`[Assessment] ${error.code || error.message}`);
    res.status(status || 500).json({ success: false, code: status ? error.code : undefined, message: status ? error.message : "The assessment request failed" });
  }
};

// A record an attempt's time ran out on is submitted while it is read; HR is told once.
const settled = async ({ record, autoSubmitted }) => {
  if (autoSubmitted) await announceSubmission(autoSubmitted);
  return store().hrView(record);
};

const related = async (application) => {
  const [candidate, job] = await Promise.all([
    recruitmentFirestore.get("recruitmentCandidates", application.candidateId).catch(() => null),
    application.jobId ? recruitmentFirestore.get("recruitmentJobs", application.jobId).catch(() => null) : null,
  ]);
  return { candidate, job };
};

const row = (application, candidate, job, assessment) => ({
  applicationId: application.id,
  candidateId: application.candidateId,
  candidateName: candidate?.name || "",
  email: candidate?.email || "",
  phone: candidate?.phone || "",
  // The position the candidate applied for (never an AI suggestion).
  jobTitle: job?.title || "",
  department: job?.department || "",
  appliedAt: application.appliedAt || application.createdAt || null,
  applicationStatus: statusOf(application),
  stage: stageOf(application, assessment),
  acknowledgement: application.acknowledgement ? { status: application.acknowledgement.status, reason: application.acknowledgement.reason || null, at: application.acknowledgement.at || null } : null,
});

const summary = (assessment) => assessment && {
  questionnaireName: assessment.questionnaireName,
  questionnaireVersion: assessment.questionnaireVersion,
  status: assessment.status,
  linkState: assessment.linkState,
  expiresAt: assessment.expiresAt,
  sentAt: assessment.invitation?.at || null,
  invitationStatus: assessment.invitation?.status || null,
  submittedAt: assessment.submittedAt,
  objectiveScore: assessment.grade?.objectiveScore ?? null,
  objectiveTotal: assessment.grade?.objectiveTotal ?? null,
  writtenReview: assessment.writtenReview,
  writtenScore: assessment.grade?.writtenScore ?? null,
  writtenTotal: assessment.grade?.writtenTotal ?? null,
  total: assessment.grade?.total ?? null,
  max: assessment.totalMarks,
  meetsPassMark: assessment.grade?.meetsPassMark ?? null,
  result: assessment.result,
};

router.get("/", handle(async () => {
  const [applications, candidates, jobs, records, questionnaires, settings] = await Promise.all([
    recruitmentFirestore.list("recruitmentApplications", { limit: 1000 }),
    recruitmentFirestore.list("recruitmentCandidates", { limit: 1000 }),
    recruitmentFirestore.list("recruitmentJobs", { limit: 1000 }),
    store().list(),
    store().listQuestionnaires(),
    store().getSettings(),
  ]);
  const byCandidate = new Map(candidates.map((item) => [item.id, item]));
  const byJob = new Map(jobs.map((item) => [item.id, item]));
  const byApplication = new Map();
  for (const result of records) byApplication.set(result.record.id, await settled(result));
  return {
    rows: applications.map((application) => {
      const assessment = byApplication.get(application.id) || null;
      return { ...row(application, byCandidate.get(application.candidateId), byJob.get(application.jobId), assessment), assessment: summary(assessment) };
    }).sort((a, b) => String(b.appliedAt || "").localeCompare(String(a.appliedAt || ""))),
    questionnaires,
    settings,
    departments: departmentOptions(jobs.map((job) => job.department), await recruitmentFirestore.departmentNames()),
    positions: jobs.filter((job) => job.title).map((job) => ({ title: job.title, department: job.department || "" })),
    official: describeOfficial(questionnaires, jobs),
    proposed: describeProposed(questionnaires, jobs),
    options: { types: QUESTION_TYPES, results: ASSESSMENT_RESULTS, stages: STAGES, limits: LIMITS },
  };
}));

router.put("/settings", settingsOnly, handle((req) => store().saveSettings(req.body, req.user)));

// The four official screening questionnaires, added only when HR asks, for the positions HR confirms.
router.post("/questionnaires/install-official", settingsOnly, handle((req) => installOfficial(store(), req.body?.items, req.user)));

// Drafts for the other job positions: added as drafts only, never published or sent.
router.post("/questionnaires/install-proposed", settingsOnly, handle((req) => installProposed(store(), req.body?.items, req.user)));

router.get("/questionnaires/:id", handle((req) => store().getQuestionnaire(req.params.id)));
router.post("/questionnaires", settingsOnly, handle((req) => store().saveQuestionnaire(null, req.body, req.user), true));
router.put("/questionnaires/:id", settingsOnly, handle((req) => store().saveQuestionnaire(req.params.id, req.body, req.user)));
router.post("/questionnaires/:id/publish", settingsOnly, handle((req) => store().publishQuestionnaire(req.params.id, req.user)));
router.post("/questionnaires/:id/restore", settingsOnly, handle((req) => store().restoreQuestionnaire(req.params.id, req.user)));
router.post("/questionnaires/:id/archive", settingsOnly, handle((req) => store().archiveQuestionnaire(req.params.id, req.user)));
router.delete("/questionnaires/:id", settingsOnly, handle(async (req) => { await store().deleteQuestionnaire(req.params.id); return { deleted: true }; }));

const detail = async (applicationId) => {
  const application = await recruitmentFirestore.get("recruitmentApplications", applicationId);
  const [{ candidate, job }, result, analyses] = await Promise.all([
    related(application),
    store().get(applicationId),
    recruitmentFirestore.list("recruitmentAiResults", { candidateId: application.candidateId, limit: 20 }),
  ]);
  const assessment = await settled(result);
  // Shown apart from the applied position: these are suggestions, not applications.
  const suggested = [...new Set(analyses.flatMap((item) => item.result?.jobMatches || []).map((match) => match.jobTitle).filter(Boolean))].slice(0, 3);
  return {
    ...row(application, candidate, job, assessment),
    suggestedJobs: suggested.filter((title) => title !== job?.title),
    timeline: timelineOf(application, assessment),
    assessment,
  };
};

router.get("/applications/:id", handle((req) => detail(req.params.id)));

// A recording is read here, on the signed-in route, and sent to HR's page; it has no public address.
router.get("/applications/:id/audio/:attempt/:question", async (req, res) => {
  try {
    const file = await store().audioFile(req.params.id, req.params.attempt, req.params.question);
    res.set({ "Content-Type": file.contentType, "Content-Length": String(file.bytes.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    res.send(file.bytes);
  } catch (error) {
    const status = STATUS[error.code];
    if (!status) console.error(`[Assessment] ${error.code || error.message}`);
    res.status(status || 500).json({ success: false, message: status ? error.message : "The recording could not be loaded" });
  }
});

router.post("/applications/:id/assign", handle(async (req) => {
  const application = await recruitmentFirestore.get("recruitmentApplications", req.params.id);
  const { job } = await related(application);
  await store().assign({ application, job, questionnaireId: req.body?.questionnaireId || null, user: req.user });
  return detail(req.params.id);
}));

// A link for HR to pass on by hand. It is shown once; only its hash is kept.
router.post("/applications/:id/link", handle(async (req) => {
  await recruitmentFirestore.get("recruitmentApplications", req.params.id);
  const base = appLinkBase(req.headers.origin);
  if (!base) throw Object.assign(new Error("The app's web address (APP_URL) is not configured on the server, so a link cannot be made"), { code: "STATUS_CONFLICT" });
  const { secret, hash } = createLinkSecret();
  const record = await store().addLink(req.params.id, hash, { by: req.user?.name || "HR", how: "Link copied by HR" });
  return { url: assessmentUrl(base, req.params.id, secret), expiresAt: record.expiresAt };
}));

router.post("/applications/:id/invitation", emailRateLimit, handle(async (req) => {
  const result = await sendAssessmentInvitation(req.params.id, { user: req.user, dryRun: req.body?.dryRun === true, resend: req.body?.resend === true, origin: req.headers.origin });
  return { result, detail: await detail(req.params.id) };
}));

router.post("/applications/:id/cancel", handle(async (req) => { await store().cancel(req.params.id, req.user); return detail(req.params.id); }));
router.post("/applications/:id/extend", handle(async (req) => { await store().extend(req.params.id, req.body || {}, req.user); return detail(req.params.id); }));
router.post("/applications/:id/allow-attempt", handle(async (req) => { await store().allowAttempt(req.params.id, req.user); return detail(req.params.id); }));
router.put("/applications/:id/review", handle(async (req) => { await store().review(req.params.id, req.body || {}, req.user); return detail(req.params.id); }));

export default router;
