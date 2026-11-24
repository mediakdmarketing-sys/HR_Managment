// Candidate assessments.
//
// Collections (server only; the Firestore rules refuse every direct client access):
//   recruitmentQuestionnaires         one per questionnaire: HR's working draft
//   recruitmentQuestionnaireVersions  one per published version, never changed afterwards
//   recruitmentAssessments            one per application (same id), with its own copy of the
//                                     questions it was assigned, so later edits cannot touch it
// Candidates, applications and jobs stay in the existing recruitment collections.
//
// A candidate's link is "<applicationId>.<random secret>". Only the SHA-256 of the secret is
// stored, and the link is the only thing that reaches an assessment without a sign-in.
// Nothing here ever changes an application's status: that stays an HR decision.
import { createHash, randomBytes } from "node:crypto";
import {
  AUDIO, candidateQuestion, cleanAnswers, gradeAssessment, invalid, invalidLinkAnswers, LIMITS, markValue, needsHrReading,
  publishProblems, sniffAudio, totalMarks, unansweredRequired, validateQuestionnaire,
} from "../utils/assessmentRules.js";

export const ASSESSMENT_RESULTS = ["Passed", "Not passed", "On hold"];
export const SETTINGS_DOC = "assessment_settings";
export const DEFAULT_SETTINGS = Object.freeze({
  enabled: false,
  linkValidDays: 7,
  emailSection: [
    "Please complete the assessment for this position using your personal link:",
    "{{assessment_link}}",
    "",
    "The link is valid until {{assessment_expiry}}.",
    "Time allowed once you start: {{assessment_duration}}",
    "Please do not share this link with anyone.",
  ].join("\n"),
});

// Network time allowed after the deadline for a request the candidate sent in time.
const GRACE_MS = 30_000;
const MAX_LINKS = 5;
const TOKEN = /^([A-Za-z0-9_-]{1,128})\.([A-Za-z0-9_-]{43})$/;

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });
const notFound = (message) => fail("NOT_FOUND", message);
const conflict = (message) => fail("STATUS_CONFLICT", message);
const badLink = () => fail("INVALID_LINK", "This assessment link is not valid. Please ask the recruitment team for a new one.");
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const key = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const who = (user) => user?.name || user?.email || user?.uid || "HR";

// The claim a published questionnaire holds on "this department and position" (also used when a
// department is renamed, so the claim moves with it).
export const questionnaireTargetId = (department, position) => sha256(`questionnaire-target:${key(department)}|${key(position)}`);

export const createLinkSecret = () => {
  const secret = randomBytes(32).toString("base64url");
  return { secret, hash: sha256(secret) };
};

// Voice notes live in Firebase Storage, next to the candidates' CVs, and are only ever read through HR's
// signed-in API. The assessment record keeps their details, never their address.
const AUDIO_FOLDER = "assessment-audio";
const publicAudio = (audio = {}) => Object.fromEntries(Object.entries(audio).map(([id, file]) => [id, {
  fileName: file.fileName, contentType: file.contentType, size: file.size, durationSeconds: file.durationSeconds, uploadedAt: file.uploadedAt,
}]));

export const createAssessmentService = ({ database, bucket = null, now = () => new Date().toISOString() }) => {
  const settingsRef = () => database.collection("recruitmentSettings").doc(SETTINGS_DOC);
  const questionnaires = () => database.collection("recruitmentQuestionnaires");
  const versions = () => database.collection("recruitmentQuestionnaireVersions");
  const assessments = () => database.collection("recruitmentAssessments");
  const uniqueKey = (department, position) =>
    database.collection("recruitmentUniqueKeys").doc(sha256(`questionnaire-target:${key(department)}|${key(position)}`));

  const millis = () => Date.parse(now());
  const data = (snapshot) => (snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null);
  const all = async (collection) => (await collection.get()).docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  const read = async (collection, id) => (id ? data(await collection.doc(id).get()) : null);

  // ---- settings ----
  const getSettings = async () => {
    const snapshot = await settingsRef().get();
    const saved = snapshot.exists ? snapshot.data().value || {} : {};
    return {
      enabled: saved.enabled === true,
      linkValidDays: Number(saved.linkValidDays) || DEFAULT_SETTINGS.linkValidDays,
      emailSection: saved.emailSection || DEFAULT_SETTINGS.emailSection,
    };
  };
  const saveSettings = async (payload, user) => {
    const linkValidDays = Number(payload?.linkValidDays);
    if (!Number.isInteger(linkValidDays) || linkValidDays < 1 || linkValidDays > 60) throw invalid("Link validity must be 1 to 60 days");
    const emailSection = String(payload?.emailSection || "").replace(/\r\n/g, "\n").trim();
    if (!emailSection.includes("{{assessment_link}}")) throw invalid("The email wording must contain {{assessment_link}}");
    if (emailSection.length > 2000) throw invalid("The email wording can be up to 2000 characters");
    const unknown = [...emailSection.matchAll(/\{\{([^{}]*)\}\}/g)].map((match) => match[1].trim())
      .filter((item) => !["assessment_link", "assessment_expiry", "assessment_duration"].includes(item));
    if (unknown.length) throw invalid(`Unknown placeholder: {{${unknown[0]}}}`);
    await settingsRef().set({ key: SETTINGS_DOC, value: { enabled: payload?.enabled === true, linkValidDays, emailSection }, updatedAt: now(), updatedBy: who(user) });
    return getSettings();
  };

  // ---- questionnaires ----
  const shapeQuestionnaire = (row) => ({
    id: row.id,
    name: row.name,
    department: row.department,
    position: row.position || null,
    archived: row.archived === true,
    publishedVersion: row.publishedVersion || 0,
    hasUnpublishedChanges: row.hasUnpublishedChanges === true,
    state: row.archived ? "Archived" : row.publishedVersion ? "Published" : "Draft",
    ...row.draft,
    totalMarks: totalMarks(row.draft?.questions),
    problems: row.draft ? publishProblems(row.draft) : [],
    updatedAt: row.updatedAt || null,
    updatedBy: row.updatedBy || null,
  });

  const listQuestionnaires = async () => (await all(questionnaires())).map(shapeQuestionnaire)
    .sort((a, b) => `${a.department}|${a.position || ""}|${a.name}`.localeCompare(`${b.department}|${b.position || ""}|${b.name}`));

  const requireQuestionnaire = async (id) => {
    const row = await read(questionnaires(), id);
    if (!row) throw notFound("The questionnaire was not found");
    return row;
  };

  const getQuestionnaire = async (id) => {
    const row = await requireQuestionnaire(id);
    const history = (await versions().where("questionnaireId", "==", id).get()).docs.map((doc) => doc.data())
      .sort((a, b) => b.version - a.version)
      .map(({ version, publishedAt, publishedBy, content }) => ({ version, publishedAt, publishedBy, ...content }));
    return { ...shapeQuestionnaire(row), versions: history };
  };

  const saveQuestionnaire = async (id, payload, user) => {
    const { name, department, position, content } = validateQuestionnaire(payload);
    const existing = id ? await requireQuestionnaire(id) : null;
    const ref = existing ? questionnaires().doc(id) : questionnaires().doc(randomBytes(10).toString("hex"));
    const timestamp = now();
    const row = {
      name, department, position, draft: content,
      archived: existing?.archived === true,
      publishedVersion: existing?.publishedVersion || 0,
      hasUnpublishedChanges: Boolean(existing?.publishedVersion),
      createdAt: existing?.createdAt || timestamp,
      updatedAt: timestamp,
      updatedBy: who(user),
    };
    const moved = existing?.publishedVersion && (key(existing.department) !== key(department) || key(existing.position) !== key(position));
    if (moved && !existing.archived) {
      // A live questionnaire moves to another job or department in one step: the new target must be free,
      // and the old one is released. Assessments already assigned keep the version they were given.
      await database.runTransaction(async (transaction) => {
        const next = uniqueKey(department, position);
        const reserved = await transaction.get(next);
        if (reserved.exists && reserved.data().recordId !== id) {
          throw fail("DUPLICATE_RECORD", `Another published questionnaire already covers ${position || "the whole department"} in ${department}. Unpublish it first.`);
        }
        const old = uniqueKey(existing.department, existing.position);
        const held = await transaction.get(old);
        if (held.exists && held.data().recordId === id) transaction.delete(old);
        transaction.set(next, { collection: "recruitmentQuestionnaires", recordId: id, createdAt: timestamp });
        transaction.set(ref, row);
      });
    } else {
      await ref.set(row);
    }
    return getQuestionnaire(ref.id);
  };

  const publishQuestionnaire = async (id, user) => {
    const ref = questionnaires().doc(id);
    await database.runTransaction(async (transaction) => {
      const row = data(await transaction.get(ref));
      if (!row) throw notFound("The questionnaire was not found");
      const target = uniqueKey(row.department, row.position);
      const reserved = await transaction.get(target);
      if (reserved.exists && reserved.data().recordId !== id) {
        throw fail("DUPLICATE_RECORD", `Another published questionnaire already covers ${row.position || "the whole department"} in ${row.department}. Archive it first.`);
      }
      const problems = publishProblems(row.draft);
      if (problems.length) throw invalid(`This questionnaire cannot be published yet: ${problems.join("; ")}`);
      const version = (row.publishedVersion || 0) + 1;
      const timestamp = now();
      transaction.set(versions().doc(`${id}_v${version}`), {
        questionnaireId: id, version, name: row.name, department: row.department, position: row.position || null,
        content: row.draft, publishedAt: timestamp, publishedBy: who(user),
      });
      transaction.set(target, { collection: "recruitmentQuestionnaires", recordId: id, createdAt: timestamp });
      transaction.set(ref, { publishedVersion: version, hasUnpublishedChanges: false, archived: false, updatedAt: timestamp, updatedBy: who(user) }, { merge: true });
    });
    return getQuestionnaire(id);
  };

  // Archived questionnaires are no longer assigned; what was already assigned is unaffected.
  const archiveQuestionnaire = async (id, user) => {
    const row = await requireQuestionnaire(id);
    const target = uniqueKey(row.department, row.position);
    await database.runTransaction(async (transaction) => {
      const reserved = await transaction.get(target);
      if (reserved.exists && reserved.data().recordId === id) transaction.delete(target);
      transaction.set(questionnaires().doc(id), { archived: true, updatedAt: now(), updatedBy: who(user) }, { merge: true });
    });
    return getQuestionnaire(id);
  };

  // Switches an unpublished (archived) questionnaire back on without a new version.
  const restoreQuestionnaire = async (id, user) => {
    const ref = questionnaires().doc(id);
    await database.runTransaction(async (transaction) => {
      const row = data(await transaction.get(ref));
      if (!row) throw notFound("The questionnaire was not found");
      if (!row.publishedVersion) throw conflict("Only a questionnaire that was published before can be switched back on");
      const target = uniqueKey(row.department, row.position);
      const reserved = await transaction.get(target);
      if (reserved.exists && reserved.data().recordId !== id) {
        throw fail("DUPLICATE_RECORD", `Another published questionnaire already covers ${row.position || "the whole department"} in ${row.department}. Unpublish it first.`);
      }
      transaction.set(target, { collection: "recruitmentQuestionnaires", recordId: id, createdAt: now() });
      transaction.set(ref, { archived: false, updatedAt: now(), updatedBy: who(user) }, { merge: true });
    });
    return getQuestionnaire(id);
  };

  const deleteQuestionnaire = async (id) => {
    const row = await requireQuestionnaire(id);
    if (row.publishedVersion) throw conflict("A published questionnaire is kept for its records. Archive it instead.");
    await questionnaires().doc(id).delete();
  };

  // The published questionnaire for a job: the position's own one, else the department's.
  const resolveFor = async (job) => {
    const department = key(job?.department);
    if (!department) return null;
    const live = (await all(questionnaires())).filter((row) => row.publishedVersion && !row.archived && key(row.department) === department);
    return live.find((row) => row.position && key(row.position) === key(job?.title)) || live.find((row) => !row.position) || null;
  };

  // ---- links and state ----
  const latestAttempt = (record) => record?.attempts?.[record.attempts.length - 1] || null;
  const lastSubmitted = (record) => [...(record?.attempts || [])].reverse().find((attempt) => attempt.submittedAt) || null;
  const linkExpired = (record) => Boolean(record.expiresAt) && millis() > Date.parse(record.expiresAt);
  const openAttempt = (record) => { const attempt = latestAttempt(record); return attempt && !attempt.submittedAt ? attempt : null; };
  const overdue = (record) => { const attempt = openAttempt(record); return Boolean(attempt) && millis() > Date.parse(attempt.deadlineAt) + GRACE_MS; };
  const historyEntry = (by, action, details) => ({ at: now(), by, action, ...(details ? { details } : {}) });

  const gradeOf = (record, attempt = lastSubmitted(record)) => (attempt
    ? gradeAssessment(record.content, attempt.answers, record.review?.attemptNumber === attempt.number ? record.review.marks || {} : {})
    : null);

  const closeAttempt = (record, attempt, { submittedAt, submittedBy }) => {
    const submitted = {
      ...attempt, submittedAt, submittedBy,
      autoScore: gradeAssessment(record.content, attempt.answers).objectiveScore,
      unanswered: unansweredRequired(record.content.questions, attempt.answers, attempt.audio),
    };
    return {
      ...record,
      attempts: [...record.attempts.slice(0, -1), submitted],
      status: "Submitted",
      // A review belongs to the attempt it was made for.
      review: null,
      history: [...(record.history || []), historyEntry("Candidate", submittedBy === "candidate" ? "Submitted" : "Submitted automatically when the time ran out", { attempt: attempt.number })],
      updatedAt: now(),
    };
  };

  /**
   * Runs `change(record)` on one assessment inside a transaction. An attempt whose time has run
   * out is submitted first, with whatever was saved. `change` returns the new record, or nothing.
   */
  const mutate = async (applicationId, change, { missing = notFound("No assessment has been assigned for this application") } = {}) => {
    const ref = assessments().doc(applicationId);
    let autoSubmitted = null;
    let error = null;
    const record = await database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw missing;
      let current = { id: snapshot.id, ...snapshot.data() };
      let changed = false;
      autoSubmitted = null;
      error = null;
      if (overdue(current)) {
        current = closeAttempt(current, openAttempt(current), { submittedAt: openAttempt(current).deadlineAt, submittedBy: "time limit" });
        autoSubmitted = current;
        changed = true;
      }
      // A refused change must not undo the automatic submission, so it is reported afterwards.
      try {
        const next = change ? change(current) : null;
        if (next) { current = next; changed = true; }
      } catch (refused) { error = refused; }
      if (changed) {
        const { id, ...stored } = current;
        transaction.set(ref, stored);
      }
      return current;
    });
    if (error) throw Object.assign(error, { autoSubmitted });
    return { record, autoSubmitted };
  };

  // ---- assigning ----
  const contentOf = async (questionnaire) => {
    const version = await read(versions(), `${questionnaire.id}_v${questionnaire.publishedVersion}`);
    if (!version) throw notFound("The published version of the questionnaire was not found");
    return version;
  };

  /**
   * What an acknowledgement should include for this application:
   * { status: "disabled" | "needs_configuration" | "ready", questionnaire?, settings, reason? }
   */
  const plan = async ({ application, job }) => {
    const settings = await getSettings();
    const existing = await read(assessments(), application.id);
    if (existing && existing.status !== "Cancelled") {
      return existing.attempts.some((attempt) => attempt.submittedAt)
        ? { status: "disabled", settings }
        : { status: "ready", settings, existing, timeLimitMinutes: existing.content.timeLimitMinutes };
    }
    if (!settings.enabled) return { status: "disabled", settings };
    const questionnaire = await resolveFor(job);
    if (!questionnaire) {
      return { status: "needs_configuration", settings, reason: `No published questionnaire for ${job?.title || "this job"}${job?.department ? ` (${job.department})` : "; the job has no department"}` };
    }
    const version = await contentOf(questionnaire);
    return { status: "ready", settings, questionnaire, timeLimitMinutes: version.content.timeLimitMinutes };
  };

  const expiryFrom = (days) => new Date(millis() + days * 86_400_000).toISOString();

  const assign = async ({ application, job, questionnaireId = null, user = null }) => {
    const settings = await getSettings();
    const current = await read(assessments(), application.id);
    const live = current && current.status !== "Cancelled" ? current : null;
    let questionnaire = null;
    if (questionnaireId) {
      questionnaire = await requireQuestionnaire(questionnaireId);
      if (!questionnaire.publishedVersion || questionnaire.archived) throw conflict("Only a published questionnaire can be assigned");
    } else if (!live) {
      questionnaire = await resolveFor(job);
      if (!questionnaire) throw conflict("No published questionnaire matches this job. Publish one, or choose one by hand.");
    }
    if (live && (!questionnaire || live.questionnaireId === questionnaire.id)) return live;
    if (live?.attempts.length) throw conflict("The candidate has already started, so the questionnaire cannot be changed");
    const version = await contentOf(questionnaire);
    const ref = assessments().doc(application.id);
    const record = await database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const previous = snapshot.exists ? snapshot.data() : null;
      if (previous?.attempts?.length && previous.status !== "Cancelled") throw conflict("The candidate has already started, so the questionnaire cannot be changed");
      // Two assignments at once (intake and HR) keep the first one.
      if (previous && previous.status !== "Cancelled" && previous.questionnaireId === questionnaire.id) return previous;
      const timestamp = now();
      const next = {
        applicationId: application.id,
        candidateId: application.candidateId,
        jobId: job?.id || application.jobId || null,
        questionnaireId: questionnaire.id,
        questionnaireVersion: version.version,
        questionnaireName: version.name,
        department: version.department,
        position: version.position,
        content: version.content,
        status: "Assigned",
        linkHashes: [],
        expiresAt: expiryFrom(settings.linkValidDays),
        attempts: [],
        extraAttempts: 0,
        review: null,
        invitation: null,
        history: [...(previous?.history || []), historyEntry(user ? who(user) : "HRMS (automatic)", previous ? "Questionnaire changed" : "Questionnaire assigned", { questionnaire: version.name, version: version.version })],
        assignedAt: timestamp,
        createdAt: previous?.createdAt || timestamp,
        updatedAt: timestamp,
      };
      transaction.set(ref, next);
      return next;
    });
    return { id: application.id, ...record };
  };

  // A new link is about to be handed out. Earlier links keep working until HR revokes them.
  const addLink = async (applicationId, hash, { by = "HRMS (automatic)", how = "Link created" } = {}) => {
    const settings = await getSettings();
    const { record } = await mutate(applicationId, (current) => {
      if (current.status === "Cancelled") throw conflict("This assessment was cancelled. Assign it again first.");
      const untouched = !current.attempts.length;
      const renewed = expiryFrom(settings.linkValidDays);
      return {
        ...current,
        linkHashes: [...current.linkHashes, hash].slice(-MAX_LINKS),
        expiresAt: untouched && renewed > String(current.expiresAt) ? renewed : current.expiresAt,
        history: [...current.history, historyEntry(by, how)],
        updatedAt: now(),
      };
    });
    return record;
  };

  const cancel = async (applicationId, user) => (await mutate(applicationId, (current) => {
    if (current.status === "Cancelled") return null;
    return { ...current, status: "Cancelled", linkHashes: [], history: [...current.history, historyEntry(who(user), "Cancelled; every link stopped working")], updatedAt: now() };
  })).record;

  const extend = async (applicationId, { days }, user) => {
    const count = Number(days);
    if (!Number.isInteger(count) || count < 1 || count > 60) throw invalid("Extend by 1 to 60 days");
    return (await mutate(applicationId, (current) => {
      if (current.status === "Cancelled") throw conflict("This assessment was cancelled");
      return { ...current, expiresAt: expiryFrom(count), history: [...current.history, historyEntry(who(user), "Link validity extended", { days: count })], updatedAt: now() };
    })).record;
  };

  const allowAttempt = async (applicationId, user) => (await mutate(applicationId, (current) => {
    if (current.status === "Cancelled") throw conflict("This assessment was cancelled");
    if (openAttempt(current)) throw conflict("The candidate is still working on the current attempt");
    const allowed = current.content.maxAttempts + (current.extraAttempts || 0);
    if (current.attempts.length < allowed) throw conflict("The candidate still has an unused attempt");
    if (allowed >= LIMITS.maxAttempts) throw conflict(`No more than ${LIMITS.maxAttempts} attempts can be given`);
    return { ...current, extraAttempts: (current.extraAttempts || 0) + 1, history: [...current.history, historyEntry(who(user), "Another attempt allowed")], updatedAt: now() };
  })).record;

  // ---- the candidate's side ----
  const authorise = (record, secret) => {
    if (record.status === "Cancelled" || !record.linkHashes.includes(sha256(secret))) throw badLink();
  };
  const parse = (token) => {
    const match = TOKEN.exec(String(token || ""));
    if (!match) throw badLink();
    return { applicationId: match[1], secret: match[2] };
  };
  const attemptsAllowed = (record) => record.content.maxAttempts + (record.extraAttempts || 0);

  const candidateView = (record) => {
    const attempt = openAttempt(record);
    const submitted = lastSubmitted(record);
    const expired = linkExpired(record);
    const canStart = !attempt && !expired && record.attempts.length < attemptsAllowed(record) && record.status !== "Reviewed";
    const state = attempt ? "in_progress" : submitted ? "submitted" : expired ? "expired" : "ready";
    return {
      state,
      canStart,
      questionnaireName: record.questionnaireName,
      instructions: record.content.instructions,
      timeLimitMinutes: record.content.timeLimitMinutes,
      questionCount: record.content.questions.length,
      totalMarks: totalMarks(record.content.questions),
      attemptsUsed: record.attempts.length,
      attemptsAllowed: attemptsAllowed(record),
      expiresAt: record.expiresAt,
      submittedAt: submitted?.submittedAt || null,
      submittedByTimeLimit: submitted?.submittedBy === "time limit",
      // Questions are only sent once the candidate has started, so reading ahead is not possible.
      attempt: attempt ? {
        number: attempt.number,
        remainingSeconds: Math.max(0, Math.ceil((Date.parse(attempt.deadlineAt) - millis()) / 1000)),
        deadlineAt: attempt.deadlineAt,
        savedAt: attempt.savedAt || null,
        answers: attempt.answers,
        audio: publicAudio(attempt.audio),
        questions: record.content.questions.map(candidateQuestion),
      } : null,
    };
  };

  const asCandidate = async (token, change) => {
    const { applicationId, secret } = parse(token);
    // The link is checked inside the same transaction, before anything is read back or changed.
    const ref = assessments().doc(applicationId);
    const first = data(await ref.get());
    if (!first) throw badLink();
    authorise(first, secret);
    return mutate(applicationId, (current) => {
      authorise(current, secret);
      return change ? change(current) : null;
    }, { missing: badLink() });
  };

  const open = async (token) => {
    const { record, autoSubmitted } = await asCandidate(token);
    return { view: candidateView(record), record, autoSubmitted };
  };

  const start = async (token) => {
    const { record, autoSubmitted } = await asCandidate(token, (current) => {
      // Starting twice (a double click, a second tab) returns the attempt already running.
      if (openAttempt(current)) return null;
      if (linkExpired(current)) throw fail("LINK_EXPIRED", "This assessment link has expired. Please ask the recruitment team for a new one.");
      if (current.status === "Reviewed" || current.attempts.length >= attemptsAllowed(current)) throw conflict("There are no attempts left for this assessment");
      const startedAt = now();
      const limit = current.content.timeLimitMinutes;
      const byLimit = limit ? new Date(Date.parse(startedAt) + limit * 60_000).toISOString() : current.expiresAt;
      const deadlineAt = byLimit < current.expiresAt ? byLimit : current.expiresAt;
      const number = current.attempts.length + 1;
      return {
        ...current,
        status: "In progress",
        attempts: [...current.attempts, { number, startedAt, deadlineAt, savedAt: null, submittedAt: null, answers: {} }],
        history: [...current.history, historyEntry("Candidate", "Started", { attempt: number })],
        updatedAt: startedAt,
      };
    });
    return { view: candidateView(record), record, autoSubmitted };
  };

  const writeAnswers = (current, input) => {
    const attempt = openAttempt(current);
    if (!attempt) {
      throw lastSubmitted(current)
        ? fail("ALREADY_SUBMITTED", "This assessment has already been submitted and cannot be changed")
        : conflict("The assessment has not been started");
    }
    const answers = cleanAnswers(current.content.questions, input);
    return { ...current, attempts: [...current.attempts.slice(0, -1), { ...attempt, answers, savedAt: now() }], updatedAt: now() };
  };

  const save = async (token, answers) => {
    const { record } = await asCandidate(token, (current) => writeAnswers(current, answers));
    return { view: candidateView(record), record };
  };

  const submit = async (token, answers) => {
    // What the candidate has typed is kept even when the submission is then refused (a required
    // answer is missing): a refused change is not stored, so the answers are saved on their own first.
    if (answers !== undefined) await asCandidate(token, (current) => writeAnswers(current, answers));
    const { record } = await asCandidate(token, (current) => {
      const saved = current;
      const attempt = openAttempt(saved);
      if (!attempt) throw fail("ALREADY_SUBMITTED", "This assessment has already been submitted and cannot be changed");
      // The page submits by itself when the time is up: what was answered is what counts then.
      const timeUp = millis() >= Date.parse(attempt.deadlineAt) - 2000;
      const missing = timeUp ? [] : unansweredRequired(saved.content.questions, attempt.answers, attempt.audio);
      if (missing.length) {
        throw fail("INCOMPLETE", `Please answer the required question${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}`, { unanswered: missing });
      }
      const badLinks = timeUp ? [] : invalidLinkAnswers(saved.content.questions, attempt.answers);
      if (badLinks.length) {
        throw fail("INCOMPLETE", `Please enter a web address (for example https://github.com/name) for question${badLinks.length > 1 ? "s" : ""}: ${badLinks.join(", ")}`, { unanswered: badLinks });
      }
      return closeAttempt(saved, attempt, { submittedAt: now(), submittedBy: timeUp ? "time limit" : "candidate" });
    });
    return { view: candidateView(record), record };
  };

  // ---- HR's side ----
  const linkState = (record) => (record.status === "Cancelled" ? "Cancelled"
    : lastSubmitted(record) ? "Used"
      : linkExpired(record) ? "Expired"
        : record.linkHashes.length ? "Active" : "No link yet");

  // What HR sees. The link hashes never leave the server.
  const hrView = (record) => {
    if (!record) return null;
    const attempt = lastSubmitted(record);
    const grade = gradeOf(record, attempt);
    const { linkHashes, content, ...rest } = record;
    return {
      ...rest,
      linkState: linkState(record),
      hasLink: linkHashes.length > 0,
      attemptsAllowed: attemptsAllowed(record),
      timeLimitMinutes: content.timeLimitMinutes,
      passRule: content.passRule,
      totalMarks: totalMarks(content.questions),
      questions: content.questions,
      submittedAt: attempt?.submittedAt || null,
      submittedBy: attempt?.submittedBy || null,
      grade,
      // Written answers wait for marks; screening answers (no marks) wait until HR records a result.
      writtenReview: !attempt || !needsHrReading(content.questions) ? "Not needed"
        : grade.writtenPending || (content.questions.some((question) => question.type !== "written" && !["single", "multiple"].includes(question.type)) && !record.review?.result) ? "Pending" : "Done",
      attempts: record.attempts.map((item) => (item.audio ? { ...item, audio: publicAudio(item.audio) } : item)),
      result: record.review?.result || null,
    };
  };

  const finalizeOverdue = async (record) => (overdue(record) ? (await mutate(record.id)) : { record, autoSubmitted: null });

  const get = async (applicationId) => {
    const row = await read(assessments(), applicationId);
    if (!row) return { record: null, autoSubmitted: null };
    return finalizeOverdue(row);
  };

  const list = async () => {
    const rows = await all(assessments());
    return Promise.all(rows.map(finalizeOverdue));
  };

  const review = async (applicationId, payload, user) => {
    const marks = payload?.marks && typeof payload.marks === "object" ? payload.marks : {};
    const comments = payload?.comments && typeof payload.comments === "object" ? payload.comments : {};
    const result = payload?.result || null;
    if (result && !ASSESSMENT_RESULTS.includes(result)) throw invalid(`The result must be one of ${ASSESSMENT_RESULTS.join(", ")}`);
    return (await mutate(applicationId, (current) => {
      const attempt = lastSubmitted(current);
      if (!attempt || openAttempt(current)) throw conflict("There is no finished submission to review");
      const previous = current.review?.attemptNumber === attempt.number ? current.review : null;
      const byId = new Map(current.content.questions.map((question) => [question.id, question]));
      const nextMarks = { ...(previous?.marks || {}) };
      for (const [id, value] of Object.entries(marks)) {
        const question = byId.get(id);
        if (!question || question.type !== "written") throw invalid("Marks can only be given to written questions");
        if (value === null || value === "") delete nextMarks[id];
        else nextMarks[id] = markValue(value, "Marks", question.marks);
      }
      const nextComments = { ...(previous?.comments || {}) };
      for (const [id, value] of Object.entries(comments)) {
        if (!byId.has(id)) throw invalid("A comment refers to a question that was not asked");
        const note = String(value || "").trim().slice(0, LIMITS.comment);
        if (note) nextComments[id] = note; else delete nextComments[id];
      }
      const next = {
        attemptNumber: attempt.number,
        marks: nextMarks,
        comments: nextComments,
        comment: payload?.comment === undefined ? previous?.comment || "" : String(payload.comment || "").trim().slice(0, LIMITS.comment),
        result: payload?.result === undefined ? previous?.result || null : result,
        reviewedAt: now(),
        reviewedBy: who(user),
      };
      const grade = gradeAssessment(current.content, attempt.answers, nextMarks);
      if (grade.writtenPending && ["Passed", "Not passed"].includes(next.result)) {
        throw conflict("Mark every written answer before recording Passed or Not passed");
      }
      return {
        ...current,
        review: next,
        status: next.result && !grade.writtenPending ? "Reviewed" : "Submitted",
        history: [...current.history, historyEntry(who(user), "Review saved", { total: grade.total, of: grade.max, result: next.result, previousResult: previous?.result || null })],
        updatedAt: now(),
      };
    })).record;
  };

  // ---- voice notes ----
  const storageFolder = (applicationId) => `${AUDIO_FOLDER}/${sha256(applicationId).slice(0, 32)}`;
  const dropFile = async (path) => { if (bucket && path) await bucket.file(path).delete({ ignoreNotFound: true }).catch(() => {}); };

  const audioQuestion = (record, questionId) => {
    const question = record.content.questions.find((item) => item.id === questionId);
    if (!question || !question.audio) throw invalid("This question does not take a voice note");
    return question;
  };

  const attachAudio = async (token, questionId, { fileName, base64, durationSeconds }) => {
    if (!bucket) throw fail("CONFIG_REQUIRED", "Voice notes are not available right now. Please type your answer instead.");
    // The link and the question are checked before the file is looked at.
    const first = await asCandidate(token);
    const attempt = openAttempt(first.record);
    if (!attempt) throw fail("ALREADY_SUBMITTED", "This assessment is not open for answers");
    audioQuestion(first.record, questionId);
    if (typeof base64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw invalid("The recording could not be read");
    const bytes = Buffer.from(base64, "base64");
    if (bytes.length > AUDIO.maxBytes) throw invalid("The recording is larger than 5 MB. Please send a shorter one.");
    if (bytes.length < AUDIO.minBytes) throw invalid("The recording is empty or too short");
    const kind = sniffAudio(bytes);
    if (!kind) throw invalid("This file is not a recording we can accept. Please upload an MP3, M4A, WAV, OGG or WebM file.");
    const seconds = Math.round((kind.seconds ?? Number(durationSeconds)) * 10) / 10;
    if (!Number.isFinite(seconds)) throw invalid("The length of the recording could not be read");
    if (seconds < AUDIO.minSeconds) throw invalid(`The recording is shorter than ${AUDIO.minSeconds} seconds`);
    if (seconds > AUDIO.maxSeconds) throw invalid(`The recording is longer than ${AUDIO.maxSeconds / 60} minutes. Please send a shorter one (1 to 2 minutes).`);

    const safeName = String(fileName || "voice-note").replace(/[^\w.\- ]/g, "_").slice(0, 100) || "voice-note";
    const storagePath = `${storageFolder(first.record.id)}/a${attempt.number}-${questionId}-${randomBytes(6).toString("hex")}${kind.extension}`;
    await bucket.file(storagePath).save(bytes, { resumable: false, metadata: { contentType: kind.contentType, metadata: { applicationId: first.record.id } } });
    const meta = {
      fileName: safeName, storagePath, contentType: kind.contentType, size: bytes.length, durationSeconds: seconds,
      contentHash: sha256(bytes), uploadedAt: now(),
    };
    let replaced = null;
    try {
      const { record, autoSubmitted } = await asCandidate(token, (current) => {
        const open = openAttempt(current);
        if (!open || open.number !== attempt.number) throw fail("ALREADY_SUBMITTED", "This assessment is not open for answers");
        replaced = open.audio?.[questionId]?.storagePath || null;
        return {
          ...current,
          attempts: [...current.attempts.slice(0, -1), { ...open, audio: { ...(open.audio || {}), [questionId]: meta }, savedAt: now() }],
          updatedAt: now(),
        };
      });
      if (replaced) await dropFile(replaced);
      return { view: candidateView(record), record, autoSubmitted };
    } catch (error) {
      await dropFile(storagePath);
      throw error;
    }
  };

  const removeAudio = async (token, questionId) => {
    let removed = null;
    const { record, autoSubmitted } = await asCandidate(token, (current) => {
      const open = openAttempt(current);
      if (!open) throw fail("ALREADY_SUBMITTED", "This assessment is not open for answers");
      audioQuestion(current, questionId);
      removed = open.audio?.[questionId]?.storagePath || null;
      if (!removed) return null;
      const { [questionId]: _gone, ...rest } = open.audio;
      return { ...current, attempts: [...current.attempts.slice(0, -1), { ...open, audio: rest, savedAt: now() }], updatedAt: now() };
    });
    await dropFile(removed);
    return { view: candidateView(record), record, autoSubmitted };
  };

  // HR plays a recording: the bytes are read here, on the signed-in route, never from a public address.
  const audioFile = async (applicationId, attemptNumber, questionId) => {
    if (!bucket) throw fail("CONFIG_REQUIRED", "File storage is not configured");
    const record = await read(assessments(), applicationId);
    const meta = record?.attempts?.find((item) => item.number === Number(attemptNumber))?.audio?.[questionId];
    if (!meta) throw notFound("The recording was not found");
    const [bytes] = await bucket.file(meta.storagePath).download();
    return { bytes, contentType: meta.contentType, fileName: meta.fileName };
  };

  const removeForApplication = async (applicationId) => {
    const record = await read(assessments(), applicationId);
    for (const attempt of record?.attempts || []) {
      for (const file of Object.values(attempt.audio || {})) await dropFile(file.storagePath);
    }
    await assessments().doc(applicationId).delete();
  };

  return {
    getSettings, saveSettings, listQuestionnaires, getQuestionnaire, saveQuestionnaire, publishQuestionnaire, archiveQuestionnaire, restoreQuestionnaire,
    deleteQuestionnaire, resolveFor, plan, assign, addLink, cancel, extend, allowAttempt, open, start, save, submit,
    attachAudio, removeAudio, audioFile, get, list, hrView, review, removeForApplication,
  };
};
