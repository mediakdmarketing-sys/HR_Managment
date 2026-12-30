// Questionnaire validation and marking. Pure functions: no database, no clock.
//
// Marking rules (shown to HR in the editor; nothing else is applied):
//   - single choice   : full marks when the chosen option is the correct one, otherwise 0;
//   - multiple select : full marks only when the chosen options are exactly the correct ones
//                       (no part marks, no negative marks);
//   - written         : never marked automatically; HR gives 0..marks.
//   - screening types : short, long, url, yesno and date answers are collected for HR to read. They
//                       carry no marks and never decide anything. A question may also accept a voice note.
import { randomUUID } from "node:crypto";

// Types with answers HR only reads.
export const RESPONSE_TYPES = ["short", "long", "url", "yesno", "date"];
export const QUESTION_TYPES = ["single", "multiple", "written", ...RESPONSE_TYPES];
export const needsHrReading = (questions = []) => questions.some((question) => question.type === "written" || RESPONSE_TYPES.includes(question.type));
// A voice note answering a question.
export const AUDIO = { maxBytes: 5 * 1024 * 1024, minBytes: 1024, minSeconds: 3, maxSeconds: 180 };
export const PASS_TYPES = ["none", "percentage", "marks"];
export const LIMITS = {
  name: 120, department: 80, position: 120, instructions: 4000, questions: 100, question: 2000,
  options: 12, option: 500, marks: 100, answer: 5000, shortAnswer: 300, links: 2000, details: 1000, comment: 2000, timeLimitMinutes: 240, maxAttempts: 5,
};

export const invalid = (message) => Object.assign(new Error(message), { code: "INVALID_PAYLOAD" });

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ");
// Wording is kept as written; only surrounding blank space and Windows line ends are tidied.
const prose = (value, field, max) => {
  const out = typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "";
  if (out.length > max) throw invalid(`${field} can be up to ${max} characters`);
  return out;
};
const name = (value, field, max, { required = true } = {}) => {
  const out = clean(value);
  if (required && !out) throw invalid(`${field} is required`);
  if (out.length > max) throw invalid(`${field} can be up to ${max} characters`);
  if (/[<>{}]/.test(out)) throw invalid(`${field} contains characters that are not allowed`);
  return out;
};
const wholeNumber = (value, field, { min, max, empty = null }) => {
  if (value === undefined || value === null || value === "") return empty;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw invalid(`${field} must be a whole number from ${min} to ${max}`);
  return number;
};
export const markValue = (value, field, max = LIMITS.marks) => {
  const number = Number(value);
  if (value === "" || value === null || typeof value === "boolean" || !Number.isFinite(number) || number < 0 || number > max) {
    throw invalid(`${field} must be a number from 0 to ${max}`);
  }
  return Math.round(number * 100) / 100;
};
const takeId = (raw, seen, prefix) => {
  let id = typeof raw === "string" && ID.test(raw) ? raw : "";
  while (!id || seen.has(id)) id = `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
  seen.add(id);
  return id;
};

const normalizeQuestions = (input) => {
  if (!Array.isArray(input)) throw invalid("Questions must be a list");
  if (input.length > LIMITS.questions) throw invalid(`A questionnaire can have up to ${LIMITS.questions} questions`);
  const seen = new Set();
  return input.map((raw, index) => {
    const at = `Question ${index + 1}`;
    if (!raw || typeof raw !== "object") throw invalid(`${at} is not valid`);
    if (!QUESTION_TYPES.includes(raw.type)) throw invalid(`${at}: type must be one of ${QUESTION_TYPES.join(", ")}`);
    const question = {
      id: takeId(raw.id, seen, "q"),
      type: raw.type,
      text: prose(raw.text, `${at} text`, LIMITS.question),
      marks: raw.marks === undefined || raw.marks === null || raw.marks === "" ? null : markValue(raw.marks, `${at} marks`),
      required: raw.required !== false,
    };
    if (RESPONSE_TYPES.includes(question.type)) return { ...question, marks: 0, audio: raw.audio === true };
    if (question.type === "written") return question;
    const list = Array.isArray(raw.options) ? raw.options : [];
    if (list.length > LIMITS.options) throw invalid(`${at} can have up to ${LIMITS.options} options`);
    const optionIds = new Set();
    question.options = list.map((option, position) => ({
      id: takeId(option?.id, optionIds, "o"),
      text: prose(option?.text, `${at} option ${position + 1}`, LIMITS.option),
    }));
    question.correct = [...new Set(Array.isArray(raw.correct) ? raw.correct : [])].filter((id) => optionIds.has(id));
    if (question.type === "single" && question.correct.length > 1) throw invalid(`${at} is single choice, so it can have only one correct answer`);
    return question;
  });
};

/** What HR saves. A draft may be incomplete; publishProblems() says what is still missing. */
export const validateQuestionnaire = (payload = {}) => {
  const type = payload.passRule?.type ?? "none";
  if (!PASS_TYPES.includes(type)) throw invalid("Choose how the pass mark is set");
  const passRule = { type, value: type === "none" ? null : markValue(payload.passRule?.value, "Pass mark", type === "percentage" ? 100 : LIMITS.questions * LIMITS.marks) };
  return {
    name: name(payload.name, "Questionnaire name", LIMITS.name),
    department: name(payload.department, "Department", LIMITS.department),
    position: name(payload.position, "Job position", LIMITS.position, { required: false }) || null,
    content: {
      instructions: prose(payload.instructions, "Instructions", LIMITS.instructions),
      timeLimitMinutes: wholeNumber(payload.timeLimitMinutes, "Time limit (minutes)", { min: 1, max: LIMITS.timeLimitMinutes }),
      maxAttempts: wholeNumber(payload.maxAttempts, "Attempts allowed", { min: 1, max: LIMITS.maxAttempts, empty: 1 }),
      passRule,
      questions: normalizeQuestions(payload.questions ?? []),
    },
  };
};

export const totalMarks = (questions = []) => Math.round(questions.reduce((sum, question) => sum + (Number(question.marks) || 0), 0) * 100) / 100;

/** Everything that must be settled before a questionnaire can be given to a candidate. */
export const publishProblems = (content) => {
  const problems = [];
  if (!content.questions.length) problems.push("Add at least one question");
  content.questions.forEach((question, index) => {
    const at = `Question ${index + 1}`;
    if (!question.text) problems.push(`${at} has no text`);
    if (RESPONSE_TYPES.includes(question.type)) return;
    if (!(question.marks > 0)) problems.push(`${at} needs marks`);
    if (question.type === "written") return;
    if (question.options.length < 2) problems.push(`${at} needs at least two options`);
    if (question.options.some((option) => !option.text)) problems.push(`${at} has an empty option`);
    if (!question.correct.length) problems.push(`${at} has no correct answer marked`);
  });
  if (content.passRule.type !== "none" && !(totalMarks(content.questions) > 0)) problems.push("A pass mark needs questions with marks");
  if (content.passRule.type === "marks" && content.passRule.value > totalMarks(content.questions)) problems.push("The pass mark is higher than the total marks");
  return problems;
};

/** The question as a candidate may see it: never the correct answers. */
export const candidateQuestion = (question, index) => ({
  id: question.id,
  number: index + 1,
  type: question.type,
  text: question.text,
  marks: question.marks,
  required: question.required,
  ...(question.audio ? { audio: true } : {}),
  ...(question.options ? { options: question.options.map((option) => ({ id: option.id, text: option.text })) } : {}),
});

/** Answers as sent by the candidate's page, reduced to what the questions allow. */
export const cleanAnswers = (questions, input) => {
  const answers = {};
  if (!input || typeof input !== "object") return answers;
  for (const question of questions) {
    const raw = input[question.id];
    if (raw === undefined || raw === null) continue;
    if (question.type === "written" || RESPONSE_TYPES.includes(question.type)) {
      const limit = { short: LIMITS.shortAnswer, url: LIMITS.links, date: 10, yesno: LIMITS.details }[question.type] || LIMITS.answer;
      const text = typeof raw.text === "string" ? raw.text.replace(/\r\n/g, "\n") : "";
      if (text.length > limit) throw invalid(`An answer can be up to ${limit} characters`);
      if (question.type === "date" && text && !/^\d{4}-\d{2}-\d{2}$/.test(text)) throw invalid("Enter the date as year-month-day");
      if (question.type === "yesno") {
        const choice = ["yes", "no"].includes(raw.choice) ? raw.choice : null;
        if (choice || text.trim()) answers[question.id] = { ...(choice ? { choice } : {}), ...(text.trim() ? { text } : {}) };
        continue;
      }
      if (text.trim()) answers[question.id] = { text };
      continue;
    }
    const allowed = new Set(question.options.map((option) => option.id));
    const chosen = [...new Set(Array.isArray(raw.options) ? raw.options : [])].filter((id) => allowed.has(id));
    if (question.type === "single" && chosen.length > 1) throw invalid("Choose one option only");
    if (chosen.length) answers[question.id] = { options: chosen };
  }
  return answers;
};

// A voice note counts as an answer to the question it was attached to.
const isAnswered = (question, answers, audio) => Boolean(audio?.[question.id])
  || (question.type === "yesno" ? Boolean(answers[question.id]?.choice) : Boolean(answers[question.id]));

/** Numbers of the required questions that have no answer. */
export const unansweredRequired = (questions, answers = {}, audio = {}) => questions
  .map((question, index) => (question.required && !isAnswered(question, answers, audio) ? index + 1 : null))
  .filter(Boolean);

/**
 * The web addresses in a link answer. Several may be given, separated by spaces, commas or lines.
 * Only http and https are accepted; an address typed without one gets https://.
 */
export const parseLinks = (text) => {
  const links = [];
  const bad = [];
  for (const token of String(text || "").split(/[\s,;]+/).filter(Boolean)) {
    const candidate = /^[a-z][a-z0-9+.-]*:/i.test(token) ? token : `https://${token}`;
    try {
      const url = new URL(candidate);
      if (!["http:", "https:"].includes(url.protocol) || !url.hostname.includes(".") || /\s/.test(token)) throw new Error("not a web address");
      links.push(url.href);
    } catch { bad.push(token); }
  }
  return { links, bad };
};

/** Numbers of the link questions whose answer holds something that is not a web address. */
export const invalidLinkAnswers = (questions, answers = {}) => questions
  .map((question, index) => (question.type === "url" && answers[question.id]?.text && parseLinks(answers[question.id].text).bad.length ? index + 1 : null))
  .filter(Boolean);

/**
 * What a recording is, by its content (the name and the type the browser reports are not trusted).
 * { extension, contentType, seconds } with seconds only known for WAV files, or null.
 */
export const sniffAudio = (bytes) => {
  if (!bytes || bytes.length < 12) return null;
  const at = (start, end) => bytes.toString("latin1", start, end);
  if (at(0, 4) === "RIFF" && at(8, 12) === "WAVE") {
    let offset = 12; let byteRate = 0; let dataSize = 0;
    while (offset + 8 <= bytes.length) {
      const id = at(offset, offset + 4);
      const size = bytes.readUInt32LE(offset + 4);
      if (id === "fmt " && offset + 20 <= bytes.length) byteRate = bytes.readUInt32LE(offset + 16);
      if (id === "data") { dataSize = Math.min(size, bytes.length - offset - 8); break; }
      offset += 8 + size + (size % 2);
    }
    return { extension: ".wav", contentType: "audio/wav", seconds: byteRate ? dataSize / byteRate : null };
  }
  if (at(0, 4) === "OggS") return { extension: ".ogg", contentType: "audio/ogg", seconds: null };
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return { extension: ".webm", contentType: "audio/webm", seconds: null };
  if (at(4, 8) === "ftyp") return { extension: ".m4a", contentType: "audio/mp4", seconds: null };
  if (at(0, 4) === "fLaC") return { extension: ".flac", contentType: "audio/flac", seconds: null };
  if (at(0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2)) return { extension: ".mp3", contentType: "audio/mpeg", seconds: null };
  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) return { extension: ".aac", contentType: "audio/aac", seconds: null };
  return null;
};

const sameSet = (a, b) => a.length === b.length && a.every((item) => b.includes(item));

/**
 * Marks for one submitted set of answers. `writtenMarks` holds HR's marks for written questions.
 * `meetsPassMark` stays null until every written question has been marked, and is only ever shown
 * to HR: it never changes an application.
 */
export const gradeAssessment = ({ questions, passRule }, answers = {}, writtenMarks = {}) => {
  let objectiveScore = 0;
  let objectiveTotal = 0;
  let writtenScore = 0;
  let writtenTotal = 0;
  let writtenPending = 0;
  const perQuestion = {};
  for (const question of questions) {
    const marks = Number(question.marks) || 0;
    if (RESPONSE_TYPES.includes(question.type)) {
      perQuestion[question.id] = { automatic: false, score: null, marks: 0, response: true };
      continue;
    }
    if (question.type === "written") {
      writtenTotal += marks;
      const given = writtenMarks[question.id];
      // Nothing to read means nothing to mark.
      const score = Number.isFinite(given) ? given : answers[question.id] ? null : 0;
      if (score === null) writtenPending += 1; else writtenScore += score;
      perQuestion[question.id] = { automatic: false, score, marks };
      continue;
    }
    objectiveTotal += marks;
    const correct = sameSet(answers[question.id]?.options || [], question.correct);
    const score = correct ? marks : 0;
    objectiveScore += score;
    perQuestion[question.id] = { automatic: true, score, marks, correct };
  }
  const round = (value) => Math.round(value * 100) / 100;
  const total = round(objectiveScore + writtenScore);
  const max = round(objectiveTotal + writtenTotal);
  let meetsPassMark = null;
  if (!writtenPending && passRule?.type === "percentage" && max > 0) meetsPassMark = (total / max) * 100 >= passRule.value;
  if (!writtenPending && passRule?.type === "marks") meetsPassMark = total >= passRule.value;
  return {
    perQuestion,
    objectiveScore: round(objectiveScore), objectiveTotal: round(objectiveTotal),
    writtenScore: round(writtenScore), writtenTotal: round(writtenTotal), writtenPending,
    total, max, meetsPassMark,
  };
};
