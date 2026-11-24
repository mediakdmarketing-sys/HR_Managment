// Rules applied to an AI CV analysis before it is stored, so they do not depend on the model
// obeying its prompt:
//   - spoken languages and programming languages are kept apart (and soft skills out of technical);
//   - "extracted" lists hold only what the CV text actually contains; anything else is moved to
//     `inferred`, and words the model ran together are restored to the CV's own spacing;
//   - years of experience come from the CV (stated, or calculated from complete month-and-year
//     dates) or are left unknown, and unsupported "N years" claims are removed from AI prose.

const SPOKEN = new Set([
  "english", "sinhala", "sinhalese", "tamil", "hindi", "malayalam", "telugu", "kannada", "urdu", "arabic", "french", "german",
  "spanish", "mandarin", "chinese", "cantonese", "japanese", "korean", "russian", "portuguese", "italian", "bengali", "bangla",
  "marathi", "gujarati", "punjabi", "dutch", "thai", "malay", "indonesian", "vietnamese", "turkish", "persian", "farsi",
  "swahili", "polish", "greek", "hebrew", "nepali", "dhivehi", "tagalog", "filipino", "swedish", "norwegian", "danish", "finnish",
]);
const PROGRAMMING = new Set([
  "javascript", "typescript", "python", "java", "c", "c++", "c#", "go", "golang", "rust", "ruby", "php", "swift", "kotlin",
  "scala", "r", "sql", "dart", "matlab", "perl", "bash", "shell", "powershell", "objective-c", "assembly", "solidity",
  "vb.net", "visual basic", "cobol", "fortran", "lua", "haskell", "elixir", "clojure", "groovy", "f#",
]);
const SOFT = new Set([
  "communication", "communication skills", "teamwork", "team work", "leadership", "problem solving", "problem-solving",
  "time management", "adaptability", "critical thinking", "creativity", "collaboration", "interpersonal skills",
  "public speaking", "presentation skills", "attention to detail", "organisation", "organization", "decision making", "customer service", "work ethic", "multitasking",
]);

const list = (value) => (Array.isArray(value) ? value : [])
  .filter((item) => typeof item === "string")
  .flatMap((item) => item.split(/[;\n|•]+/))
  .map((item) => item.replace(/\s+/g, " ").trim())
  .filter(Boolean);

const unique = (items) => {
  const seen = new Set();
  return items.filter((item) => {
    const key = item.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

// "English (fluent)", "Tamil - native", "Spoken: Hindi" -> the language name.
const baseName = (item) => String(item).toLowerCase()
  .replace(/^(spoken|language)s?\s*:\s*/, "")
  .replace(/\(.*?\)/g, "")
  .split(/\s+[-–—:]\s+|:|,/)[0]
  .replace(/\b(native|fluent|fluency|basic|intermediate|advanced|proficient|proficiency|beginner|conversational|spoken|written|language|mother tongue)\b/g, "")
  .replace(/\s+/g, " ")
  .trim();

export const isSpokenLanguage = (item) => SPOKEN.has(baseName(item));
export const isProgrammingLanguage = (item) => PROGRAMMING.has(baseName(item));
const isSoftSkill = (item) => SOFT.has(baseName(item));

export const groupSkills = (skills = {}) => {
  const groups = { programmingLanguages: [], spokenLanguages: [], technical: [], tools: [], soft: [], certifications: list(skills.certifications) };
  const place = (items, home) => {
    for (const item of list(items)) {
      if (isSpokenLanguage(item)) groups.spokenLanguages.push(item);
      else if (isProgrammingLanguage(item)) groups.programmingLanguages.push(item);
      else if (isSoftSkill(item)) groups.soft.push(item);
      // Anything else filed as a "language" is not a language we know: it is a technical item.
      else groups[home === "programmingLanguages" || home === "spokenLanguages" ? "technical" : home].push(item);
    }
  };
  place(skills.spokenLanguages, "spokenLanguages");
  place(skills.programmingLanguages, "programmingLanguages");
  place(skills.languages, "programmingLanguages");
  place(skills.technical, "technical");
  place(skills.tools, "tools");
  place(skills.soft, "soft");
  for (const key of Object.keys(groups)) groups[key] = unique(groups[key]);
  return groups;
};

// Skills the CV itself lists on a "Skills: a, b, c" line. The model sometimes leaves some of them
// out, so they are added back from the CV's own wording; nothing else is added.
const SKILL_LINE = /^[ \t]*(?:(?:key|technical|core|professional)[ \t]+)?skills?[ \t]*:[ \t]*(\S.*)$/gim;
const skillKey = (item) => String(item).toLowerCase().replace(/\(.*?\)/g, "").replace(/[^\p{L}\p{N}+#]/gu, "");
export const listedSkills = (cvText) => [...String(cvText).matchAll(SKILL_LINE)]
  .flatMap((match) => match[1].split(/[,;|•]+(?![^()]*\))/))
  .map((item) => item.replace(/\.\s*$/, "").replace(/^and\s+/i, "").replace(/\s+/g, " ").trim())
  .filter((item) => item && item.length <= 40 && item.split(" ").length <= 4);

export const completeSkills = (groups, cvText) => {
  const present = Object.values(groups).flat().map(skillKey);
  const missing = listedSkills(cvText).filter((item) => !present.some((key) => key === skillKey(item) || (skillKey(item).length > 3 && key.includes(skillKey(item)))));
  if (!missing.length) return groups;
  const added = groupSkills({ technical: missing });
  return Object.fromEntries(Object.entries(groups).map(([name, items]) => [name, unique([...items, ...(added[name] || [])])]));
};

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The CV's own wording for an item, or null when the CV does not contain it. Spacing and
 * punctuation may differ ("NodeJS" / "Node.js", "ComputerScience" / "Computer Science"), but
 * the match must start and end on word boundaries.
 */
export const findInCv = (item, cvText) => {
  const characters = [...String(item).toLowerCase()].filter((character) => /[\p{L}\p{N}+#]/u.test(character));
  if (!characters.length) return null;
  const gap = characters.length <= 2 ? "" : "[\\s.\\-/&,()']*";
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}+#])${characters.map(escape).join(gap)}(?![\\p{L}\\p{N}+#])`, "iu");
  const match = pattern.exec(cvText);
  return match ? match[0].replace(/\s+/g, " ").trim() : null;
};

const ground = (items, cvText, section, inferred) => unique(list(items).flatMap((item) => {
  const found = findInCv(item, cvText);
  if (!found) {
    inferred.push({ section, value: item });
    return [];
  }
  // Restore spacing the model lost; otherwise keep its (tidier) wording.
  return [found.split(" ").length > item.split(" ").length ? found : item];
}));

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20 };
const NUMBER = `(\\d{1,2}(?:\\.\\d)?|${Object.keys(WORDS).join("|")})`;
const toNumber = (text) => WORDS[String(text).toLowerCase()] ?? Number(text);

/** Years of experience the CV states in words, e.g. "5 years of experience". Null otherwise. */
export const statedYears = (cvText) => {
  const patterns = [
    new RegExp(`\\b${NUMBER}\\s*\\+?\\s*(?:years?|yrs?)(?:['’]s?)?[^.\\n]{0,60}?\\b(?:experience|building|working|developing|worked)\\b`, "i"),
    new RegExp(`\\bexperience\\s*(?:of|:|-)?\\s*(?:over\\s+|more than\\s+)?${NUMBER}\\s*\\+?\\s*(?:years?|yrs?)\\b`, "i"),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(cvText);
    if (match && !/\b(degree|diploma|course|programme|program|old)\b/i.test(match[0])) return toNumber(match[1]);
  }
  return null;
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// A month and a year, as a month index; "present" is the analysis date. Anything vaguer is null.
const monthIndex = (value, now) => {
  const text = String(value || "").trim().toLowerCase();
  if (/^(present|current|currently|now|to date|till date|ongoing)$/.test(text)) return now.getUTCFullYear() * 12 + now.getUTCMonth();
  let match = /^([a-z]{3,9})\.?,?\s+((?:19|20)\d\d)$/.exec(text);
  if (match && MONTHS.includes(match[1].slice(0, 3))) return Number(match[2]) * 12 + MONTHS.indexOf(match[1].slice(0, 3));
  match = /^(\d{1,2})[/.-]((?:19|20)\d\d)$/.exec(text);
  if (match && match[1] >= 1 && match[1] <= 12) return Number(match[2]) * 12 + Number(match[1]) - 1;
  match = /^((?:19|20)\d\d)[/.-](\d{1,2})(?:[/.-]\d{1,2})?$/.exec(text);
  if (match && match[2] >= 1 && match[2] <= 12) return Number(match[1]) * 12 + Number(match[2]) - 1;
  return null;
};

const dateInCv = (value, cvText) => {
  const text = String(value || "").trim();
  if (!text) return false;
  return /^(present|current|currently|now|to date|till date|ongoing)$/i.test(text)
    ? /\b(present|current|currently|now|to date|till date|ongoing)\b/i.test(cvText)
    : cvText.toLowerCase().replace(/\s+/g, " ").includes(text.toLowerCase().replace(/\s+/g, " "));
};

/** { totalYears, yearsBasis: "stated" | "calculated" | "not_determinable", yearsNote } */
export const experienceYears = (positions, cvText, now = new Date()) => {
  const stated = statedYears(cvText);
  if (stated !== null) return { totalYears: stated, yearsBasis: "stated", yearsNote: "Stated in the CV." };
  const jobs = Array.isArray(positions) ? positions.filter((job) => job && typeof job === "object") : [];
  const spans = jobs.map((job) => (dateInCv(job.start, cvText) && dateInCv(job.end, cvText) ? [monthIndex(job.start, now), monthIndex(job.end, now)] : null));
  if (jobs.length && spans.every((span) => span && span[0] !== null && span[1] !== null && span[1] >= span[0])) {
    // Overlapping jobs are counted once.
    const months = new Set();
    for (const [from, to] of spans) for (let month = from; month < to; month += 1) months.add(month);
    return { totalYears: Math.round((months.size / 12) * 10) / 10, yearsBasis: "calculated", yearsNote: "Calculated from the month-and-year employment dates in the CV." };
  }
  return { totalYears: null, yearsBasis: "not_determinable", yearsNote: "Not determined: the CV does not state it, and its employment dates are missing or incomplete." };
};

// A number of years that is about the job's requirement, or about what cannot be established, is
// not a claim about the candidate: "The role requires 3+ years, which the CV does not show."
const NOT_A_CLAIM = /\b(cannot|can not|can't|unable to|unclear|unknown|unconfirmed|undetermined|incomplete|does not|doesn't|not (?:stated|confirmed|determined|clear|specified|provided|shown|verified|possible|met)|(?:role|job|position|vacancy) (?:requires|asks|calls)|requirement of|requires (?:at least |a minimum of )?(?=\d))/i;

/** Removes sentences that claim a number of years the CV does not support. */
export const withoutUnsupportedYears = (text, cvText, totalYears) => {
  const source = String(text || "");
  const claim = new RegExp(`\\b${NUMBER}\\s*\\+?[\\s-]*(?:years?|yrs?)\\b`, "gi");
  const cv = cvText.toLowerCase().replace(/[\s-]+/g, " ");
  const supported = (match) => (totalYears !== null && Math.abs(toNumber(match[1]) - totalYears) < 0.05) ||
    cv.includes(match[0].toLowerCase().replace(/[\s-]+/g, " "));
  const sentences = source.split(/(?<=[.!?])\s+/).filter(Boolean);
  const kept = sentences.filter((sentence) => NOT_A_CLAIM.test(sentence) || [...sentence.matchAll(claim)].every(supported));
  return { text: kept.join(" "), removed: sentences.length - kept.length };
};

const REMOVED_TEXT = "Not shown: the AI text stated a length of experience that the CV does not support.";

// "3+ years" listed as a missing requirement, checked against the years established from the CV.
const YEARS_REQUIREMENT = /^\D{0,20}?(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/i;
const yearRequirements = (missing, totalYears) => {
  const kept = [];
  let note = "";
  for (const item of missing) {
    const wanted = YEARS_REQUIREMENT.exec(item);
    if (!wanted) kept.push(item);
    else if (totalYears === null) kept.push(`${item} (cannot be confirmed from the CV)`);
    else if (totalYears < Number(wanted[1])) kept.push(`${item} (the CV shows ${totalYears} in total)`);
    else note = `Total experience of ${totalYears} years meets "${item}". Whether it is relevant experience is for HR to judge.`;
  }
  return { kept, note };
};

/** Applies every rule to a parsed analysis (a new object; scores are left as the AI gave them). */
export const refineAnalysis = (analysis, cvText, { now = new Date() } = {}) => {
  const text = String(cvText || "");
  const inferred = [];
  let removed = 0;
  const education = analysis.education || {};
  const experience = analysis.experience || {};
  const years = experienceYears(experience.positions, text, now);
  const prose = (value) => {
    const result = withoutUnsupportedYears(value, text, years.totalYears);
    removed += result.removed;
    return result.text || (value ? REMOVED_TEXT : "");
  };
  const items = (value) => list(value).filter((item) => {
    const result = withoutUnsupportedYears(item, text, years.totalYears);
    removed += result.removed;
    return result.removed === 0;
  });

  const grouped = groupSkills(analysis.skills);
  const skills = completeSkills(Object.fromEntries(Object.entries(grouped).map(([key, value]) => [key, ground(value, text, key, inferred)])), text);

  const jobMatches = (analysis.jobMatches || []).map((match) => {
    const unverified = [];
    const matchingSkills = ground(match.matchingSkills, text, "matching", unverified);
    // A requirement the CV does contain is not "missing".
    const requirements = yearRequirements(unique(list(match.missingSkills).filter((skill) => !findInCv(skill, text))), years.totalYears);
    return {
      ...match,
      matchingSkills,
      // Judged relevant by the AI, but not written in the CV.
      inferredSkills: unverified.map((entry) => entry.value),
      missingSkills: requirements.kept,
      experienceNote: requirements.note,
      summary: prose(match.summary),
    };
  });

  return {
    ...analysis,
    education: {
      degrees: ground(education.degrees, text, "degrees", inferred),
      institutions: ground(education.institutions, text, "institutions", inferred),
      fields: ground(education.fields, text, "fields of study", inferred),
    },
    experience: {
      ...years,
      roles: ground(experience.roles, text, "roles", inferred),
      companies: ground(experience.companies, text, "companies", inferred),
      summary: prose(experience.summary),
    },
    skills,
    jobMatches,
    overallSummary: prose(analysis.overallSummary),
    strengths: items(analysis.strengths),
    developmentAreas: items(analysis.developmentAreas),
    inferred,
    quality: { checked: true, removedClaims: removed },
  };
};
