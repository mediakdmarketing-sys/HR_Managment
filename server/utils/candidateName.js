// Candidate name extraction. The sender's email display name is NEVER used as a candidate's
// name (it is often a nickname, a parent's or an agency's account). Sources, in priority:
//   1. hr_verified - typed or confirmed by HR (never overwritten automatically)
//   2. cv          - found in the CV text
//   3. email_body  - found in the application email text ("My name is …", signature)
// When no source gives a reliable name, the name stays empty and is flagged for HR review.
// Nothing here guesses or invents a name.

export const NAME_SOURCES = { HR: "hr_verified", CV: "cv", BODY: "email_body" };
const PRIORITY = { hr_verified: 3, cv: 2, email_body: 1 };

const NOT_NAME_WORDS = new Set([
  "curriculum", "vitae", "resume", "résumé", "cv", "profile", "summary", "objective", "contact", "details",
  "personal", "experience", "education", "skills", "address", "phone", "mobile", "email", "e-mail", "date",
  "birth", "references", "page", "developer", "engineer", "manager", "designer", "assistant", "executive",
  "officer", "analyst", "consultant", "intern", "specialist", "accountant", "senior", "junior", "lead",
  "software", "graphic", "sales", "marketing", "application", "name", "form", "position", "role", "job",
  "dear", "hello", "hi", "regards", "sincerely", "thanks", "thank", "you", "best", "kind", "yours", "team",
  "sir", "madam", "hr", "recruitment", "recruiter", "the", "for", "and", "of", "at", "to", "in", "my", "cover", "letter",
  "university", "college", "school", "company", "ltd", "inc", "pvt", "limited", "street", "road", "linkedin", "github",
]);

const WORD = /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ.'’-]*$/;

const titleCase = (word) => word
  .split(/([-'’])/)
  .map((part) => (part.length > 1 || /[A-Za-zÀ-ÿ]/.test(part) ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : part))
  .join("");

// "JANE  doe-smith" -> "Jane Doe-Smith"; null when it does not look like a person's name.
export const cleanPersonName = (value) => {
  // A trailing note such as "[Sample]" or "(Kumar)" is not part of the name, and initials written
  // against the name ("K.M.Perera") are words of their own.
  const raw = String(value || "").replace(/\s+/g, " ")
    .replace(/(?:\s*(?:\([^()]*\)|\[[^[\]]*\]))+\s*$/, "")
    .replace(/^((?:[A-Z]\.\s?){1,5})(?=[A-Z][A-Za-z])/, (initials) => initials.replace(/\.\s?/g, ". "))
    .replace(/[,;|]+$/, "").trim();
  if (raw.length < 3 || raw.length > 60 || /\d|@|https?:|www\./i.test(raw)) return null;
  const words = raw.split(" ").filter(Boolean);
  // Up to four names; initials in front of them do not count towards that.
  if (words.length < 2 || words.length > 8 || words.filter((word) => !/^[A-Za-z]\.?$/.test(word)).length > 4) return null;
  if (!words.every((word) => WORD.test(word))) return null;
  if (words.some((word) => NOT_NAME_WORDS.has(word.toLowerCase().replace(/[.'’]/g, "")))) return null;
  // Mixed lower-case words ("john smith from colombo") are not trusted; Title Case or CAPS are.
  const caseOk = words.every((word) => /^[A-ZÀ-ÖØ-Þ]/.test(word)) || raw === raw.toUpperCase();
  if (!caseOk) return null;
  return words.map((word) => (word === word.toUpperCase() || word === word.toLowerCase() ? titleCase(word) : word)).join(" ");
};

const lines = (text) => String(text || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

/**
 * Name from CV text: an explicit "Name:" line (high confidence), otherwise the first
 * name-shaped line near the top of the CV (medium confidence).
 */
export const extractNameFromCv = (text) => {
  const top = lines(text).slice(0, 25);
  for (const line of top) {
    const labelled = line.match(/^(?:full\s+name|candidate\s+name|name)\s*[:\-–]\s*(.+)$/i);
    if (labelled) {
      const name = cleanPersonName(labelled[1]);
      if (name) return { name, confidence: "high", method: "cv_label" };
    }
  }
  for (const line of top.slice(0, 8)) {
    const name = cleanPersonName(line);
    if (name) return { name, confidence: "medium", method: "cv_heading" };
  }
  return null;
};

const SIGN_OFF = /^(?:best\s+regards|kind\s+regards|warm\s+regards|regards|sincerely|yours\s+(?:sincerely|faithfully|truly)|thanks(?:\s+and\s+regards)?|thank\s+you|best|cheers)[,.!]?$/i;

/**
 * Name from an application email: "My name is …" (high), "Name: …" (high), or the line after
 * a sign-off such as "Kind regards," (medium).
 */
export const extractNameFromEmailBody = (text) => {
  const all = lines(text).slice(0, 200);
  const joined = all.join("\n");
  const introduced = joined.match(/\bmy\s+name\s+is\s+([A-Za-zÀ-ÿ.'’ -]{3,60}?)(?=[,.!\n]|\s+and\b|\s+i\b|$)/i);
  if (introduced) {
    const name = cleanPersonName(introduced[1].split(" ").map((word) => titleCase(word)).join(" "));
    if (name) return { name, confidence: "high", method: "email_intro" };
  }
  for (const line of all) {
    const labelled = line.match(/^(?:full\s+name|name)\s*[:\-–]\s*(.+)$/i);
    if (labelled) {
      const name = cleanPersonName(labelled[1]);
      if (name) return { name, confidence: "high", method: "email_label" };
    }
  }
  for (let index = all.length - 2; index >= 0; index -= 1) {
    if (SIGN_OFF.test(all[index])) {
      const name = cleanPersonName(all[index + 1]);
      if (name) return { name, confidence: "medium", method: "email_signature" };
      break;
    }
  }
  return null;
};

const same = (a, b) => String(a || "").trim().toLowerCase().replace(/\s+/g, " ") === String(b || "").trim().toLowerCase().replace(/\s+/g, " ");

/**
 * The name fields to store for a candidate, given what the CV and email say and what the
 * candidate record already has. Returns null when nothing should change.
 *   current: { name, nameSource, nameReview }
 *   found:   { cv: {name, confidence} | null, body: {name, confidence} | null }
 */
export const resolveCandidateName = ({ current = null, found = {} }) => {
  const cv = found.cv?.name ? found.cv : null;
  const body = found.body?.name ? found.body : null;
  const best = cv ? { ...cv, source: NAME_SOURCES.CV } : body ? { ...body, source: NAME_SOURCES.BODY } : null;
  const conflict = cv && body && !same(cv.name, body.name)
    ? { cv: cv.name, emailBody: body.name }
    : null;
  const suggestions = { ...(cv ? { cv: cv.name } : {}), ...(body ? { emailBody: body.name } : {}) };
  const currentPriority = PRIORITY[current?.nameSource] || 0;

  if (current?.nameSource === NAME_SOURCES.HR) {
    // HR's name stands. A different extracted name is only noted for HR to look at.
    if (best && !same(best.name, current.name)) {
      return { nameReview: { required: true, reason: "A newer CV or email shows a different name from the HR-verified name", suggestions, at: new Date().toISOString() } };
    }
    return null;
  }
  if (!best) {
    if (current?.name && currentPriority) return null; // keep an earlier extracted name
    return {
      ...(current?.name && !currentPriority ? {} : { name: null }),
      nameSource: current?.nameSource || null,
      nameConfidence: null,
      nameReview: { required: true, reason: "No reliable name was found in the CV or the email", suggestions: {}, at: new Date().toISOString() },
    };
  }
  const bestPriority = PRIORITY[best.source];
  if (bestPriority < currentPriority) {
    return !same(best.name, current.name)
      ? { nameReview: { required: true, reason: "The email gives a different name from the CV", suggestions: { ...suggestions, current: current.name }, at: new Date().toISOString() } }
      : null;
  }
  if (bestPriority === currentPriority && !same(best.name, current.name)) {
    return { nameReview: { required: true, reason: "A newer document gives a different name", suggestions: { ...suggestions, current: current.name }, at: new Date().toISOString() } };
  }
  return {
    name: best.name,
    nameSource: best.source,
    nameConfidence: best.confidence,
    nameReview: conflict || best.confidence !== "high" && best.source === NAME_SOURCES.BODY
      ? { required: true, reason: conflict ? "The CV and the email give different names" : "The name was taken from the email text; please confirm it", suggestions, at: new Date().toISOString() }
      : null,
  };
};

// First and last name for personalisation. Empty when the full name is unknown.
export const splitName = (fullName) => {
  const parts = String(fullName || "").trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] || "", lastName: parts.slice(1).join(" ") };
};
