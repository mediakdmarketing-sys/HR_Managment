// Rule-based CV details from extracted CV text, used when no AI provider is configured and as
// suggestions for HR review. Only what the text states is returned: a field that cannot be
// found reliably is null or an empty list, never a guess. HR confirms every value.
import { extractNameFromCv, splitName } from "./candidateName.js";

const SECTION_HEADINGS = {
  summary: /^(professional\s+summary|summary|profile|personal\s+profile|career\s+objective|objective|about\s+me)$/i,
  skills: /^(skills|key\s+skills|core\s+skills|skills\s*(?:&|and)\s*abilities|competencies|core\s+competencies)$/i,
  technicalSkills: /^(technical\s+skills|it\s+skills|technologies|tools\s*(?:&|and)\s*technologies|technical\s+expertise)$/i,
  experience: /^(work\s+experience|professional\s+experience|experience|employment\s+history|work\s+history|career\s+history)$/i,
  education: /^(education|academic\s+(?:background|qualifications)|educational\s+qualifications|education\s*(?:&|and)\s*training)$/i,
  qualifications: /^(qualifications|professional\s+qualifications)$/i,
  certifications: /^(certifications?|certificates|licen[cs]es?\s*(?:&|and)\s*certifications?|courses?\s*(?:&|and)\s*certifications?)$/i,
  other: /^(languages|references|hobbies|interests|achievements|awards|projects|volunteer(?:ing)?|personal\s+details|declaration)$/i,
};
const MAX_SECTION_LINES = 40;

const cleanLines = (text) => String(text || "")
  .replace(/\r\n?/g, "\n")
  .split("\n")
  .map((line) => line.replace(/\s+/g, " ").trim())
  .filter(Boolean);

// A heading line: a known section name, optionally followed by ":" and nothing else.
const headingOf = (line) => {
  const bare = line.replace(/[:：]\s*$/, "").replace(/^[#*•\-\s]+/, "").trim();
  if (bare.length > 45) return null;
  for (const [key, pattern] of Object.entries(SECTION_HEADINGS)) if (pattern.test(bare)) return key;
  return null;
};

const sections = (lines) => {
  const found = {};
  let current = null;
  for (const line of lines) {
    const heading = headingOf(line);
    if (heading) { current = heading; found[current] ||= []; continue; }
    if (current && found[current].length < MAX_SECTION_LINES) found[current].push(line);
  }
  return found;
};

const listItems = (sectionLines = []) => [...new Set(sectionLines
  .flatMap((line) => line.replace(/^[•●▪◦*\-–]\s*/, "").split(/\s*[,;|•●▪]\s*/))
  .map((item) => item.replace(/^[A-Za-z ]{2,25}:\s*/, "").trim())
  .filter((item) => item.length >= 2 && item.length <= 60 && !/[.]{2,}/.test(item)))].slice(0, 40);

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
// International or local numbers with at least 9 digits.
const PHONE = /(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{3,4}/g;
const DEGREE = /\b(ph\.?d|doctorate|master'?s?|m\.?sc|mba|m\.?a\b|bachelor'?s?|b\.?sc|b\.?a\b|b\.?eng|beng|hnd|higher\s+national\s+diploma|diploma|degree|associate\s+degree|a\/l|g\.?c\.?e)\b/i;
const CERTIFICATION = /\b(certified|certificate|certification|aws\s+certified|pmp|ccna|cisa|cpa|acca|cima)\b/i;

const firstPhone = (text) => {
  for (const match of String(text || "").slice(0, 3000).matchAll(PHONE)) {
    const digits = match[0].replace(/\D/g, "");
    if (digits.length >= 9 && digits.length <= 15 && !/^(19|20)\d{2}(19|20)\d{2}$/.test(digits)) return match[0].trim();
  }
  return null;
};

const labelled = (lines, labels) => {
  for (const line of lines.slice(0, 40)) {
    const match = line.match(new RegExp(`^(?:${labels})\\s*[:\\-–]\\s*(.{2,120})$`, "i"));
    if (match) return match[1].trim();
  }
  return null;
};

// Only an explicit statement such as "5+ years of experience" counts.
const statedYears = (text) => {
  const match = String(text || "").match(/\b(\d{1,2})\s*\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:professional\s+|work\s+|industry\s+|relevant\s+|hands-on\s+)?experience\b/i);
  const years = match ? Number(match[1]) : null;
  return years && years <= 50 ? years : null;
};

/**
 * Details stated in a CV. Returns { fields, found } where `found` lists the fields with a
 * value. Every field is null or [] when the CV does not state it clearly.
 */
export const extractCvProfile = (text) => {
  const lines = cleanLines(text);
  const blocks = sections(lines);
  const name = extractNameFromCv(text)?.name || null;
  const { firstName, lastName } = name ? splitName(name) : { firstName: "", lastName: "" };
  const education = (blocks.education || []).slice(0, 15);
  const qualifications = [...new Set([...(blocks.qualifications || []), ...education].filter((line) => DEGREE.test(line)))].slice(0, 10);
  const certifications = [...new Set([
    ...listItems(blocks.certifications),
    ...lines.filter((line) => CERTIFICATION.test(line) && line.length <= 100 && !headingOf(line)),
  ])].slice(0, 15);
  const jobTitles = [...new Set(lines
    .map((line) => line.match(/^(?:job\s+title|position|designation|current\s+role|role)\s*[:\-–]\s*(.{2,80})$/i)?.[1]?.trim())
    .filter(Boolean))].slice(0, 10);
  const fields = {
    fullName: name,
    firstName: firstName || null,
    lastName: lastName || null,
    email: (String(text || "").slice(0, 3000).match(EMAIL)?.[0] || "").toLowerCase() || null,
    phone: firstPhone(text),
    location: labelled(lines, "address|location|city|based\\s+in|current\\s+location"),
    summary: blocks.summary?.length ? blocks.summary.join(" ").slice(0, 1200) : null,
    skills: listItems(blocks.skills),
    technicalSkills: listItems(blocks.technicalSkills),
    experience: blocks.experience?.length ? blocks.experience.join("\n").slice(0, 3000) : null,
    jobTitles,
    education: education.length ? education.join("\n").slice(0, 2000) : null,
    qualifications,
    certifications,
    yearsOfExperience: statedYears(text),
  };
  const found = Object.entries(fields)
    .filter(([, value]) => (Array.isArray(value) ? value.length > 0 : value !== null && value !== ""))
    .map(([key]) => key);
  return { fields, found };
};
