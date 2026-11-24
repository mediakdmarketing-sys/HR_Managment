// Which open job an incoming email applies for. A job matches when its title appears as a
// whole phrase in the subject (preferred) or body, or when an "Application for <title>"
// phrase names it. The longest matching title wins, so "Senior Developer" beats "Developer".
// Returns null when no job, or more than one equally good job, matches.

const normalize = (text) => String(text || "")
  .toLowerCase()
  .normalize("NFKD")
  .replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9+#]+/g, " ")
  .trim();

const containsPhrase = (haystack, phrase) =>
  Boolean(phrase) && ` ${haystack} `.includes(` ${phrase} `);

const APPLIED_FOR_PATTERNS = [
  /application\s+for\s+(?:the\s+)?(?:position\s+of\s+|role\s+of\s+|post\s+of\s+)?(.+?)(?:\s+(?:position|role|post|vacancy|job))?\s*(?:[-–—|:(]|$)/i,
  /applying\s+for\s+(?:the\s+)?(?:position\s+of\s+|role\s+of\s+)?(.+?)(?:\s+(?:position|role|post|vacancy|job))?\s*(?:[-–—|:(.]|$)/i,
  /(?:position|role|job|vacancy)\s*:\s*(.+?)\s*(?:[-–—|(]|$)/i,
];

const appliedForPhrase = (subject) => {
  for (const pattern of APPLIED_FOR_PATTERNS) {
    const match = String(subject || "").match(pattern);
    if (match?.[1]) return normalize(match[1]).slice(0, 200);
  }
  return "";
};

export const matchJobForEmail = ({ subject = "", text = "", jobs = [] }) => {
  const open = jobs.filter((job) => job?.status === "Open" && normalize(job.title));
  if (!open.length) return null;
  const normalizedSubject = normalize(subject);
  const normalizedBody = normalize(String(text || "").slice(0, 20_000));
  const named = appliedForPhrase(subject);

  const scored = open.map((job) => {
    const title = normalize(job.title);
    let score = 0;
    if (named && named === title) score = 4;
    else if (containsPhrase(normalizedSubject, title)) score = 3;
    else if (named && (containsPhrase(named, title) || containsPhrase(title, named))) score = 2;
    else if (containsPhrase(normalizedBody, title)) score = 1;
    return { job, score, length: title.length };
  }).filter((item) => item.score > 0);
  if (!scored.length) return null;

  scored.sort((a, b) => b.score - a.score || b.length - a.length);
  const [best, second] = scored;
  if (second && second.score === best.score && second.length === best.length) return null; // ambiguous
  return best.job;
};
