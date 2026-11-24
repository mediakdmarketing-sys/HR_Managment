// Department-wise CV acknowledgement: HR-managed question sets, message generation and the
// candidate's answers (including voice recordings).
//
// Nothing here is hard-coded per department. HR stores
//   - one "common" set (introduction, closing, signature and questions asked of everyone),
//   - one set per department (department-specific questions), and optionally
//   - one set per department + job position (extra questions for that position only).
// A question set is stored as one document in `recruitmentSettings` whose id is derived from the
// normalised department/position, so a second set for the same department cannot exist.
//
// A message is generated only when the application's department has a set that HR has marked
// "ready". Otherwise the result is "needs configuration": nothing is sent, no other department's
// questions are used, and HR is told (see plan()).
import { createHash, randomUUID } from "node:crypto";
import { placeholderProblems, renderEmailStrict } from "./recruitmentTemplates.js";

export const MESSAGE_PLACEHOLDERS = ["candidate_name", "job_title", "company_name", "application_date", "hr_contact"];
export const QUESTION_KINDS = ["text", "voice", "url"];
export const LIMITS = {
  questions: 30, label: 60, question: 600, intro: 2000, closing: 2000, signature: 500, department: 80, position: 120, answer: 4000, url: 500,
};
// Voice recordings: audio only. The JSON request limit (8 MB) bounds the size; 5 MB is about
// 5 minutes of ordinary phone-quality audio, far above the 1-2 minutes HR asks for.
export const VOICE = {
  maxBytes: 5 * 1024 * 1024,
  // extension -> accepted content types
  types: {
    ".mp3": ["audio/mpeg", "audio/mp3"],
    ".m4a": ["audio/mp4", "audio/x-m4a", "audio/m4a"],
    ".wav": ["audio/wav", "audio/x-wav", "audio/wave"],
    ".ogg": ["audio/ogg"],
    ".webm": ["audio/webm"],
    ".amr": ["audio/amr"],
  },
};

const invalid = (message) => Object.assign(new Error(message), { code: "INVALID_PAYLOAD" });
const notFound = (message) => Object.assign(new Error(message), { code: "NOT_FOUND" });

const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ");
export const normalizeKey = (value) => clean(value).toLowerCase();
const slug = (value) => normalizeKey(value).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
const digest = (value) => createHash("sha256").update(normalizeKey(value)).digest("hex").slice(0, 10);
// Deterministic, collision-safe id: readable slug plus a short hash of the normalised text.
const part = (value) => `${slug(value) || "x"}-${digest(value)}`;
export const COMMON_ID = "ack_questions_common";
export const departmentDocId = (department) => `ack_questions_dept_${part(department)}`;
export const positionDocId = (department, position) => `ack_questions_pos_${part(department)}__${part(position)}`;

// ---- defaults (company-neutral; HR edits them) ----
export const DEFAULT_COMMON = Object.freeze({
  enabled: false,
  intro: [
    "Hi,",
    "",
    "Thank you for applying for the {{job_title}} position at {{company_name}}.",
    "",
    "Before scheduling an interview, kindly review and confirm the following details:",
  ].join("\n"),
  closing: [
    "Kindly provide your answers to the above questions so we can review your application and proceed with the interview process if you are shortlisted.",
    "",
    "Thank you for your time and cooperation!",
  ].join("\n"),
  signature: "HR Department\n{{company_name}}",
  questions: [],
});

// ---- validation / normalisation of what HR saves ----
const text = (value, field, max, { required = false } = {}) => {
  const out = typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "";
  if (required && !out) throw invalid(`${field} is required`);
  if (out.length > max) throw invalid(`${field} can be up to ${max} characters`);
  const problems = placeholderProblems(out, MESSAGE_PLACEHOLDERS);
  if (problems.length) throw invalid(problems[0]);
  return out;
};

const normalizeQuestions = (input, { common }) => {
  if (!Array.isArray(input)) throw invalid("Questions must be a list");
  if (input.length > LIMITS.questions) throw invalid(`A question set can have up to ${LIMITS.questions} questions`);
  const seen = new Set();
  return input.map((raw, index) => {
    if (!raw || typeof raw !== "object") throw invalid(`Question ${index + 1} is not valid`);
    const kind = raw.kind === undefined ? "text" : raw.kind;
    if (!QUESTION_KINDS.includes(kind)) throw invalid(`Question ${index + 1}: type must be one of ${QUESTION_KINDS.join(", ")}`);
    let id = typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(raw.id) ? raw.id : `q_${randomUUID().slice(0, 8)}`;
    if (seen.has(id)) id = `q_${randomUUID().slice(0, 8)}`;
    seen.add(id);
    const question = {
      id,
      label: text(raw.label ?? "", `Question ${index + 1} heading`, LIMITS.label),
      text: text(raw.text, `Question ${index + 1} text`, LIMITS.question, { required: true }),
      kind,
      required: raw.required === true,
      enabled: raw.enabled !== false,
      // The list order is the order of the array; it is stored so a reload cannot reshuffle.
      order: index,
    };
    if (common) question.placement = raw.placement === "end" ? "end" : "start";
    return question;
  });
};

export const validateCommon = (payload) => ({
  enabled: payload?.enabled === true,
  intro: text(payload?.intro, "Introduction", LIMITS.intro, { required: true }),
  closing: text(payload?.closing, "Closing message", LIMITS.closing, { required: true }),
  signature: text(payload?.signature ?? "", "Signature", LIMITS.signature),
  questions: normalizeQuestions(payload?.questions ?? [], { common: true }),
});

export const validateSet = (payload) => ({
  // "Ready" is HR's statement that this list is final. A department without a ready set never
  // gets an acknowledgement (HR is told to configure it).
  ready: payload?.ready === true,
  questions: normalizeQuestions(payload?.questions ?? [], { common: false }),
});

const requireName = (value, field, max) => {
  const out = clean(value);
  if (!out) throw invalid(`${field} is required`);
  if (out.length > max) throw invalid(`${field} can be up to ${max} characters`);
  if (/[<>{}]/.test(out)) throw invalid(`${field} contains characters that are not allowed`);
  return out;
};

// ---- message generation (pure) ----
const enabledOf = (questions = []) => [...questions].filter((question) => question.enabled !== false).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

/**
 * The ordered questions for one application: common "start" questions, department questions,
 * position questions, then common "end" questions. Only enabled questions are included, and
 * only from the sets passed in, so another department's questions can never appear.
 */
export const assembleQuestions = ({ common, department, position }) => {
  const commonEnabled = enabledOf(common?.questions);
  return [
    ...commonEnabled.filter((question) => question.placement !== "end"),
    ...enabledOf(department?.questions),
    ...enabledOf(position?.questions),
    ...commonEnabled.filter((question) => question.placement === "end"),
  ].map((question, index) => ({
    id: `${question.id}`, number: index + 1, label: question.label || "", text: question.text, kind: question.kind || "text", required: question.required === true,
  }));
};

export const renderQuestionList = (questions) =>
  questions.map((question) => {
    const head = question.label ? `${question.number}. ${question.label}: ` : `${question.number}. `;
    return `${head}${question.text}${question.required ? "" : " (optional)"}`;
  }).join("\n\n");

export const composeBody = ({ common, questions }) => [
  common.intro,
  renderQuestionList(questions),
  common.closing,
  common.signature,
].filter((section) => String(section || "").trim()).join("\n\n");

/** Message for sending/preview. Throws MISSING_VALUES when a placeholder has no value. */
export const renderAcknowledgement = ({ common, questions, subject, values }) =>
  renderEmailStrict({ subject, body: composeBody({ common, questions }) }, values);

// ---- answers ----
const URL_PATTERN = /^https?:\/\/[^\s<>"']{3,}$/i;
export const isValidUrl = (value) => {
  if (!URL_PATTERN.test(value)) return false;
  try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && Boolean(url.hostname.includes(".")); } catch { return false; }
};

// Magic-number check: the bytes must look like the audio format the extension claims.
const startsWith = (bytes, signature, offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);
export const looksLikeAudio = (bytes, extension) => {
  if (!bytes || bytes.length < 12) return false;
  switch (extension) {
    case ".mp3": return startsWith(bytes, [0x49, 0x44, 0x33]) || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    case ".m4a": return startsWith(bytes, [0x66, 0x74, 0x79, 0x70], 4);
    case ".wav": return startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x41, 0x56, 0x45], 8);
    case ".ogg": return startsWith(bytes, [0x4f, 0x67, 0x67, 0x53]);
    case ".webm": return startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]);
    case ".amr": return startsWith(bytes, [0x23, 0x21, 0x41, 0x4d, 0x52]);
    default: return false;
  }
};

export const validateVoiceFile = ({ fileName, contentType, bytes }) => {
  const name = String(fileName || "").replace(/[^\w.\- ]/g, "_").slice(-120);
  const extension = name.includes(".") ? `.${name.split(".").pop().toLowerCase()}` : "";
  if (!VOICE.types[extension]) throw invalid(`Voice recordings must be ${Object.keys(VOICE.types).join(", ")} files`);
  if (!VOICE.types[extension].includes(String(contentType || "").toLowerCase())) throw invalid("The file type does not match an accepted audio format");
  if (!bytes || !bytes.length) throw invalid("The recording is empty");
  if (bytes.length > VOICE.maxBytes) throw invalid(`The recording is larger than ${Math.round(VOICE.maxBytes / 1024 / 1024)} MB`);
  if (!looksLikeAudio(bytes, extension)) throw invalid("The file content is not a valid audio recording");
  return { name: name || `recording${extension}`, extension };
};

const isCompleted = (questions, answers) => {
  const required = (questions || []).filter((question) => question.required);
  return required.every((question) => {
    const answer = answers?.[question.id];
    if (!answer) return false;
    if (question.kind === "voice") return Boolean(answer.recordingId);
    if (question.kind === "url") return Boolean(answer.url);
    return Boolean(String(answer.text || "").trim());
  });
};

export const responseStatus = (questions, answers) => {
  const answered = Object.values(answers || {}).some((answer) => answer && (answer.text || answer.url || answer.recordingId));
  // Pending: nothing answered yet. Completed: every required question answered.
  if (!answered) return "Pending";
  return isCompleted(questions, answers) ? "Completed" : "Partially answered";
};

const stamp = (user) => user?.name || user?.email || user?.uid || null;

export const createAcknowledgementQuestions = ({ database, bucket = null, now = () => new Date().toISOString() }) => {
  const settings = () => database.collection("recruitmentSettings");

  const readDoc = async (id) => {
    const snapshot = await settings().doc(id).get();
    return snapshot.exists ? { id, ...snapshot.data() } : null;
  };

  const writeDoc = async (id, value, user, extra = {}) => {
    const ref = settings().doc(id);
    const timestamp = now();
    await database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const previous = snapshot.exists ? snapshot.data() : null;
      transaction.set(ref, {
        key: id,
        ...extra,
        value,
        version: (Number(previous?.version) || 0) + 1,
        createdAt: previous?.createdAt || timestamp,
        updatedAt: timestamp,
        updatedBy: stamp(user),
      });
    });
    return readDoc(id);
  };

  // ---- common settings ----
  const getCommon = async () => {
    const doc = await readDoc(COMMON_ID);
    const saved = doc?.value || {};
    const merged = {
      enabled: saved.enabled === true,
      intro: saved.intro || DEFAULT_COMMON.intro,
      closing: saved.closing || DEFAULT_COMMON.closing,
      signature: typeof saved.signature === "string" ? saved.signature : DEFAULT_COMMON.signature,
      questions: Array.isArray(saved.questions) ? saved.questions : [],
    };
    return { ...merged, customized: Boolean(doc), version: Number(doc?.version) || 0, updatedAt: doc?.updatedAt || null, updatedBy: doc?.updatedBy || null };
  };
  const saveCommon = async (payload, user) => {
    await writeDoc(COMMON_ID, validateCommon(payload), user);
    return getCommon();
  };

  // ---- department and position sets ----
  const getSet = async (department, position = null) => {
    const name = requireName(department, "Department", LIMITS.department);
    const positionName = position ? requireName(position, "Position", LIMITS.position) : null;
    const id = positionName ? positionDocId(name, positionName) : departmentDocId(name);
    const doc = await readDoc(id);
    return doc ? shapeSet(doc) : null;
  };
  const shapeSet = (doc) => ({
    id: doc.id,
    department: doc.department,
    position: doc.position || null,
    ready: doc.value?.ready === true,
    questions: Array.isArray(doc.value?.questions) ? doc.value.questions : [],
    version: Number(doc.version) || 0,
    updatedAt: doc.updatedAt || null,
    updatedBy: doc.updatedBy || null,
  });
  const saveSet = async ({ department, position = null, ready, questions }, user) => {
    const name = requireName(department, "Department", LIMITS.department);
    const positionName = position ? requireName(position, "Position", LIMITS.position) : null;
    const id = positionName ? positionDocId(name, positionName) : departmentDocId(name);
    // The id is derived from the normalised names, so saving "seo" and "SEO " updates one set.
    const existing = await readDoc(id);
    const value = validateSet({ ready, questions });
    const doc = await writeDoc(id, value, user, { department: existing?.department || name, position: existing?.position || positionName });
    return shapeSet(doc);
  };
  const deleteSet = async (department, position = null) => {
    const name = requireName(department, "Department", LIMITS.department);
    const positionName = position ? requireName(position, "Position", LIMITS.position) : null;
    const id = positionName ? positionDocId(name, positionName) : departmentDocId(name);
    if (!(await readDoc(id))) throw notFound("There is no saved question set for that department");
    await settings().doc(id).delete();
  };
  const listSets = async () => {
    const snapshot = await settings().get();
    return snapshot.docs
      .filter((doc) => /^ack_questions_(dept|pos)_/.test(doc.id))
      .map((doc) => shapeSet({ id: doc.id, ...doc.data() }))
      .sort((a, b) => `${a.department}|${a.position || ""}`.localeCompare(`${b.department}|${b.position || ""}`));
  };

  // Departments to configure: the standard list, plus departments used by jobs, with the state
  // of each one's set.
  const overview = async ({ departments = [] } = {}) => {
    const [sets, common] = await Promise.all([listSets(), getCommon()]);
    const names = new Map();
    for (const name of departments) if (clean(name)) names.set(normalizeKey(name), clean(name));
    for (const set of sets) if (!names.has(normalizeKey(set.department))) names.set(normalizeKey(set.department), set.department);
    const rows = [...names.values()].map((department) => {
      const own = sets.find((set) => !set.position && normalizeKey(set.department) === normalizeKey(department)) || null;
      const positions = sets.filter((set) => set.position && normalizeKey(set.department) === normalizeKey(department));
      return {
        department,
        configured: Boolean(own),
        ready: own?.ready === true,
        questionCount: own ? own.questions.filter((question) => question.enabled !== false).length : 0,
        positions: positions.map((set) => ({ position: set.position, ready: set.ready, questionCount: set.questions.filter((question) => question.enabled !== false).length })),
        updatedAt: own?.updatedAt || null,
      };
    });
    return { enabled: common.enabled, departments: rows.sort((a, b) => a.department.localeCompare(b.department)) };
  };

  // ---- plan for one application ----
  /**
   * What would be sent for this job: { status: "ready" | "needs_configuration" | "disabled", ... }.
   * Never falls back to another department's questions or to a generic message.
   */
  const plan = async ({ job }) => {
    const common = await getCommon();
    if (!common.enabled) return { status: "disabled", common };
    if (!job) return { status: "needs_configuration", common, reason: "The application is not linked to a job, so the department's questions cannot be chosen" };
    const department = clean(job?.department);
    const position = clean(job?.title);
    if (!department) {
      return { status: "needs_configuration", common, reason: "The job has no department, so the department's questions cannot be chosen. Set the job's department, then send the acknowledgement" };
    }
    const departmentSet = await getSet(department);
    if (!departmentSet || !departmentSet.ready) {
      return { status: "needs_configuration", common, department, reason: `No finished acknowledgement questions for the ${department} department. Complete them in Recruitment settings, then send the acknowledgement` };
    }
    const positionSet = position ? await getSet(department, position) : null;
    const readyPosition = positionSet && positionSet.ready ? positionSet : null;
    const questions = assembleQuestions({ common, department: departmentSet, position: readyPosition });
    return {
      status: "ready", common, department, position, questions,
      sets: [departmentSet.id, ...(readyPosition ? [readyPosition.id] : [])],
    };
  };

  // ---- responses (one record per application) ----
  const responses = () => database.collection("recruitmentAckResponses");
  const shapeResponse = (id, data) => ({ ...data, applicationId: id, answers: data.answers || {}, questions: data.questions || [] });

  // Created when an acknowledgement with questions is sent; later answers update it in place.
  const openRequest = async ({ application, candidate, job, planResult, sentEmailId = null, simulated = false }) => {
    const ref = responses().doc(application.id);
    const existing = await ref.get();
    if (existing.exists) return shapeResponse(application.id, existing.data());
    const record = {
      applicationId: application.id,
      candidateId: candidate?.id || application.candidateId || null,
      jobId: job?.id || application.jobId || null,
      department: planResult.department,
      position: planResult.position || null,
      questions: planResult.questions,
      answers: {},
      status: "Pending",
      requestedAt: now(),
      sentEmailId,
      simulated,
      createdAt: now(),
      updatedAt: now(),
    };
    await ref.set(record);
    return shapeResponse(application.id, record);
  };

  const getResponse = async (applicationId) => {
    const snapshot = await responses().doc(applicationId).get();
    if (!snapshot.exists) return null;
    return shapeResponse(applicationId, snapshot.data());
  };

  const cleanAnswer = (question, raw) => {
    if (raw === null || raw === undefined) return null;
    if (question.kind === "url") {
      const url = clean(raw.url ?? raw.text ?? "");
      if (!url) return null;
      if (url.length > LIMITS.url || !isValidUrl(url)) throw invalid(`"${question.label || question.text}" needs a valid web address starting with http:// or https://`);
      return { url };
    }
    if (question.kind === "voice") return null; // recordings are attached by the upload endpoint only
    const answer = typeof raw.text === "string" ? raw.text.trim() : "";
    if (!answer) return null;
    if (answer.length > LIMITS.answer) throw invalid(`An answer can be up to ${LIMITS.answer} characters`);
    return { text: answer };
  };

  // HR records what the candidate answered (typed from their reply). Answers not sent keep
  // their saved value; sending an empty answer clears it.
  const saveAnswers = async (applicationId, { answers = {}, note, receivedAt } = {}, user) => {
    const ref = responses().doc(applicationId);
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw notFound("No acknowledgement questions were sent for this application");
      const record = snapshot.data();
      const merged = { ...(record.answers || {}) };
      for (const [questionId, raw] of Object.entries(answers || {})) {
        const question = (record.questions || []).find((item) => item.id === questionId);
        if (!question) throw invalid("An answer refers to a question that was not asked");
        if (question.kind === "voice") throw invalid("Voice answers are added by uploading a recording");
        const answer = cleanAnswer(question, raw);
        if (answer) merged[questionId] = { ...(merged[questionId] || {}), ...answer, recordedAt: now(), recordedBy: stamp(user) };
        else delete merged[questionId];
      }
      let respondedAt = record.respondedAt || null;
      if (receivedAt !== undefined) {
        if (receivedAt !== null && !Number.isFinite(Date.parse(receivedAt))) throw invalid("The response date is not valid");
        respondedAt = receivedAt;
      }
      const status = responseStatus(record.questions, merged);
      const update = {
        answers: merged, status, respondedAt: respondedAt || (Object.keys(merged).length ? now() : null),
        note: typeof note === "string" ? note.trim().slice(0, 1000) : record.note || "", updatedAt: now(), updatedBy: stamp(user),
      };
      // The whole record is written: a merge would keep an answer HR just cleared.
      transaction.set(ref, { ...record, ...update });
      return shapeResponse(applicationId, { ...record, ...update });
    });
  };

  // Stores one voice recording for a "voice" question (replaces that question's earlier one).
  const addRecording = async (applicationId, questionId, { fileName, contentType, bytes }, user) => {
    const record = await getResponse(applicationId);
    if (!record) throw notFound("No acknowledgement questions were sent for this application");
    const question = record.questions.find((item) => item.id === questionId);
    if (!question || question.kind !== "voice") throw invalid("That question does not take a voice recording");
    const { name, extension } = validateVoiceFile({ fileName, contentType, bytes });
    if (!bucket) throw Object.assign(new Error("Firebase Storage is not configured"), { code: "CONFIG_REQUIRED" });
    const recordingId = randomUUID();
    const path = `recruitment/ack-responses/${applicationId}/${recordingId}${extension}`;
    await bucket.file(path).save(bytes, { resumable: false, metadata: { contentType: String(contentType).toLowerCase(), metadata: { applicationId, questionId } } });
    const previous = record.answers?.[questionId]?.storagePath || null;
    try {
      const ref = responses().doc(applicationId);
      await database.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(ref);
        const current = snapshot.data();
        const answers = {
          ...(current.answers || {}),
          [questionId]: { recordingId, storagePath: path, fileName: name, contentType: String(contentType).toLowerCase(), size: bytes.length, recordedAt: now(), recordedBy: stamp(user) },
        };
        transaction.set(ref, { ...current, answers, status: responseStatus(current.questions, answers), respondedAt: current.respondedAt || now(), updatedAt: now(), updatedBy: stamp(user) });
      });
    } catch (error) {
      // Never leave a file nothing refers to.
      try { await bucket.file(path).delete?.({ ignoreNotFound: true }); } catch { /* keep the original error */ }
      throw error;
    }
    // The replaced recording is removed only after the new one is saved.
    if (previous) { try { await bucket.file(previous).delete?.({ ignoreNotFound: true }); } catch { /* an orphan is harmless; it is never linked */ } }
    return getResponse(applicationId);
  };

  const removeRecording = async (applicationId, questionId, user) => {
    const record = await getResponse(applicationId);
    const answer = record?.answers?.[questionId];
    if (!answer?.recordingId) throw notFound("There is no recording for that question");
    const ref = responses().doc(applicationId);
    await database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const current = snapshot.data();
      const answers = { ...(current.answers || {}) };
      delete answers[questionId];
      transaction.set(ref, { ...current, answers, status: responseStatus(current.questions, answers), updatedAt: now(), updatedBy: stamp(user) });
    });
    try { await bucket.file(answer.storagePath).delete?.({ ignoreNotFound: true }); } catch { /* the reference is already gone */ }
    return getResponse(applicationId);
  };

  // A short-lived link for one recording. Only reachable by an authenticated HR user (route).
  const recordingLink = async (applicationId, questionId) => {
    const record = await getResponse(applicationId);
    const answer = record?.answers?.[questionId];
    if (!answer?.storagePath) throw notFound("There is no recording for that question");
    if (!bucket) throw Object.assign(new Error("Firebase Storage is not configured"), { code: "CONFIG_REQUIRED" });
    const expires = Date.now() + 10 * 60 * 1000;
    const safeName = String(answer.fileName || "recording").replace(/[^\w.\- ]/g, "_").slice(0, 100);
    const [url] = await bucket.file(answer.storagePath).getSignedUrl({
      action: "read", expires, responseDisposition: `attachment; filename="${safeName}"`, responseType: answer.contentType,
    });
    return { url, expiresAt: new Date(expires).toISOString(), fileName: answer.fileName, contentType: answer.contentType };
  };

  // Responses with a candidate, newest first (for a candidate's profile).
  const responsesForCandidate = async (candidateId) => {
    const snapshot = await responses().where("candidateId", "==", candidateId).get();
    return snapshot.docs.map((doc) => shapeResponse(doc.id, doc.data()))
      .sort((a, b) => String(b.requestedAt || "").localeCompare(String(a.requestedAt || "")));
  };

  // The application was deleted: its answers and recordings go with it.
  const removeForApplication = async (applicationId) => {
    const record = await getResponse(applicationId);
    if (!record) return;
    for (const answer of Object.values(record.answers)) {
      if (answer?.storagePath && bucket) { try { await bucket.file(answer.storagePath).delete?.({ ignoreNotFound: true }); } catch { /* an unlinked file is harmless */ } }
    }
    await responses().doc(applicationId).delete();
  };

  return {
    removeForApplication, getCommon, saveCommon, getSet, saveSet, deleteSet, listSets, overview, plan,
    openRequest, getResponse, saveAnswers, addRecording, removeRecording, recordingLink, responsesForCandidate,
  };
};
