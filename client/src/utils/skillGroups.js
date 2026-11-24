// Display grouping of the skills in an AI analysis. New analyses are already grouped by the
// server (utils/cvResultQuality.js); this also keeps older ones from listing a spoken language
// under programming languages.
const SPOKEN = /^(english|sinhala|sinhalese|tamil|hindi|malayalam|telugu|kannada|urdu|arabic|french|german|spanish|mandarin|chinese|japanese|korean|russian|portuguese|italian|bengali|marathi|gujarati|punjabi|dutch|thai|malay|indonesian|nepali)\b/i;

const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim()) : []);
const unique = (items) => [...new Map(items.map((item) => [item.toLowerCase(), item])).values()];

export const displaySkillGroups = (skills = {}) => {
  const programming = [...list(skills.programmingLanguages), ...list(skills.languages)];
  const spoken = [...list(skills.spokenLanguages), ...[...programming, ...list(skills.technical)].filter((item) => SPOKEN.test(item.trim()))];
  const notSpoken = (items) => unique(items.filter((item) => !SPOKEN.test(item.trim())));
  return {
    programming: notSpoken(programming),
    spoken: unique(spoken),
    technical: notSpoken(list(skills.technical)),
    tools: unique(list(skills.tools)),
    soft: unique(list(skills.soft)),
    certifications: unique(list(skills.certifications)),
  };
};

/** The experience line: how the number was established, or that it could not be. */
export const experienceLine = (experience = {}) => {
  const years = typeof experience.totalYears === "number" ? `${experience.totalYears} year${experience.totalYears === 1 ? "" : "s"}` : null;
  if (!experience.yearsBasis) return years ? { value: years, note: "AI estimate from an earlier analysis: not checked against the CV." } : null;
  return { value: years || "Not determined", note: experience.yearsNote || "" };
};
