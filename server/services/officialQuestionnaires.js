// The official pre-interview screening questionnaires from the HR Department of KD Associates
// Buffalo Inc. The wording of every question is exactly as HR supplied it: nothing is shortened,
// combined, reworded or added. Only the way each question is answered is chosen here (a line of
// text, a longer text, web addresses, yes/no with room for details, a date, a voice note).
//
// They carry no marks and no pass mark: a candidate's answers are read by HR and decide nothing
// by themselves.
//
// Nothing is written until HR presses the button on Recruitment -> Assessments -> Questionnaires.

const ask = (type, text, extra = {}) => ({ type, text, required: true, ...extra });
// Links to a portfolio or to GitHub may not exist yet for every candidate, so they are optional.
const links = (text) => ask("url", text, { required: false });

export const OFFICIAL_QUESTIONNAIRES = [
  {
    key: "developer",
    name: "Developer screening questionnaire",
    instructions: "",
    suggest: { match: /developer/i, department: "Web Development", position: "Developer" },
    questions: [
      ask("short", "How many years of experience do you have in software or web development?"),
      ask("long", "Which programming languages and technologies are you familiar with?"),
      ask("yesno", "Do you have experience with HTML, CSS, JavaScript, React, or other frontend frameworks?"),
      ask("yesno", "Do you have experience with backend development, APIs, and databases?"),
      ask("yesno", "Are you familiar with Git and GitHub for version control?"),
      links("Please share your GitHub profile link and links to your previous projects or portfolio for review."),
      ask("long", "Have you worked on any real-world software development projects? If yes, briefly describe them."),
      ask("yesno", "Are you comfortable debugging technical issues and working independently?"),
      ask("yesno", "Are you comfortable working the required company shift?"),
      ask("yesno", "Do you have a reliable laptop and stable internet connection?"),
    ],
  },
  {
    key: "seo",
    name: "SEO Executive screening questionnaire",
    instructions: "",
    suggest: { match: /\bseo\b/i, department: "SEO", position: "SEO Executive" },
    questions: [
      ask("short", "How many years of experience do you have in SEO?"),
      ask("yesno", "Are you experienced in On-Page SEO, Off-Page SEO, and Technical SEO?"),
      ask("long", "Which SEO tools have you used (e.g., Ahrefs, SEMrush, Google Search Console, Google Analytics)?"),
      ask("yesno", "Do you have experience with keyword research and competitor analysis?"),
      ask("yesno", "Have you worked with WordPress or other CMS platforms?"),
      ask("yesno", "Do you have experience with link building and backlink analysis?"),
      links("Please share your SEO portfolio, previous projects, and website links you have worked on for review."),
      ask("long", "Have you achieved any improvements in website rankings, organic traffic, or search visibility? If yes, briefly explain."),
      ask("yesno", "Are you comfortable working the required company shift?"),
      ask("yesno", "Do you have a reliable laptop and stable internet connection?"),
    ],
  },
  {
    key: "video",
    name: "Video Editor screening questionnaire",
    instructions: "",
    // HR has not said which department a Video Editor belongs to: HR confirms it before adding.
    suggest: { match: /video\s*edit/i, department: "Social Media", position: "Video Editor" },
    questions: [
      ask("short", "How many years of experience do you have in video editing?"),
      ask("long", "Which video editing software are you familiar with (e.g., Adobe Premiere Pro, After Effects, DaVinci Resolve, CapCut)?"),
      ask("yesno", "Do you have experience editing promotional videos, social media content, and marketing videos?"),
      ask("yesno", "Are you familiar with transitions, color grading, sound editing, and motion graphics?"),
      ask("yesno", "Do you have experience creating videos for YouTube, Instagram, TikTok, or Facebook?"),
      links("Please share your video editing portfolio and links to your previous projects for review."),
      ask("yesno", "Are you comfortable handling multiple projects and meeting deadlines?"),
      ask("yesno", "Are you comfortable working the required company shift?"),
      ask("yesno", "Do you have a reliable laptop and stable internet connection?"),
    ],
  },
  {
    key: "csr",
    name: "Customer Service Representative (CSR) screening questionnaire",
    instructions: "Candidates may also submit a voice note answering the questions, if that is more convenient for them. Ensure responses are clear and audible.",
    suggest: { match: /customer\s*service|\bcsr\b/i, prefer: /executive|representative|agent|\bcsr\b/i, department: "CSR", position: "Customer Service Representative (CSR)" },
    // Every CSR question may be answered by voice note as well as in writing.
    questions: [
      ask("yesno", "Working Hours: Are you comfortable working from 5:30 PM to 3:30 AM SLT (10 hours, including a 1-hour break)?", { audio: true }),
      ask("yesno", "Camera Requirements: Are you comfortable keeping your Zoom camera turned on throughout your entire working shift?", { audio: true }),
      ask("long", "International Customer Experience: Do you have experience handling international or foreign customers? If yes, please mention how many years of experience you have.", { audio: true }),
      ask("long", "Customer Service/Sales Experience: Have you previously worked in customer service, sales, or a call center? If yes, kindly share your previous work experience through a 1–2 minute voice note.", { audio: true }),
      ask("yesno", "Communication Skills: Are you comfortable communicating with USA-based customers over the phone?", { audio: true }),
      ask("yesno", "Equipment and Internet: Do you have a desktop or laptop, a stable internet connection, and a headset?", { audio: true }),
      ask("date", "Availability: If selected, when would you be available to start?", { audio: true }),
    ],
  },
];

export const officialByKey = (key) => OFFICIAL_QUESTIONNAIRES.find((item) => item.key === key) || null;

const payloadOf = (item, { department, position }) => ({
  name: item.name,
  department,
  position,
  instructions: item.instructions,
  timeLimitMinutes: null,
  maxAttempts: 1,
  passRule: { type: "none", value: null },
  questions: item.questions.map((question) => ({ ...question, marks: 0 })),
});

// Supervisory titles are the last guess for a screening questionnaire meant for the people they lead.
const SUPERVISORY = /\b(lead|leader|manager|head|director|senior|lead)\b/i;
const rankJobs = (item, jobs) => jobs
  .filter((candidate) => candidate.title && item.suggest.match.test(candidate.title))
  .map((candidate) => ({
    candidate,
    score: (candidate.title.trim().toLowerCase() === item.suggest.position.toLowerCase() ? 100 : 0)
      + (item.suggest.prefer?.test(candidate.title) ? 10 : 0) - (SUPERVISORY.test(candidate.title) ? 50 : 0),
  }))
  .sort((a, b) => b.score - a.score)
  .map(({ candidate }) => candidate);

/** For the screen: each questionnaire, whether it is already added, and the position it most likely belongs to. */
export const describeOfficial = (existing, jobs) => OFFICIAL_QUESTIONNAIRES.map((item) => {
  const ranked = rankJobs(item, jobs);
  const job = ranked[0];
  const found = existing.find((row) => row.name === item.name);
  return {
    key: item.key,
    name: item.name,
    questionCount: item.questions.length,
    installed: found ? { id: found.id, state: found.state, department: found.department, position: found.position } : null,
    suggested: job ? { department: job.department || item.suggest.department, position: job.title, fromJob: true, alternatives: ranked.slice(1).map((other) => other.title), jobsWithoutDepartment: !job.department } : { department: item.suggest.department, position: item.suggest.position, fromJob: false },
  };
});

/**
 * Adds the chosen questionnaires, each published for the department and position HR confirmed.
 * One that already exists is left alone. Publishing only makes a questionnaire available: no link
 * goes to anyone until HR switches assessments on.
 * Resolves to [{ key, status: "Added" | "Already added" | "Saved as a draft" | "Not added", id?, reason? }].
 */
export const installOfficial = async (store, items, user) => {
  const results = [];
  const existing = await store.listQuestionnaires();
  for (const chosen of Array.isArray(items) ? items : []) {
    const item = officialByKey(chosen?.key);
    if (!item) { results.push({ key: String(chosen?.key || ""), status: "Not added", reason: "That is not one of the official questionnaires" }); continue; }
    if (existing.some((row) => row.name === item.name)) { results.push({ key: item.key, status: "Already added" }); continue; }
    let saved = null;
    try {
      saved = await store.saveQuestionnaire(null, payloadOf(item, { department: chosen.department, position: chosen.position }), user);
      await store.publishQuestionnaire(saved.id, user);
      results.push({ key: item.key, status: "Added", id: saved.id });
    } catch (error) {
      results.push(saved
        ? { key: item.key, status: "Saved as a draft", id: saved.id, reason: error.message }
        : { key: item.key, status: "Not added", reason: error.message });
    }
  }
  return results;
};
