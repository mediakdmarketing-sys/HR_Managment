import { test, expect } from "@playwright/test";

// The four official screening questionnaires end to end: HR adds them, candidates answer through
// their private links (including a CSR voice note), HR reads the answers, follows the links and
// plays the recording. Real screens, routes and Firestore/Storage on the local Firebase EMULATORS.
// Fictional people only; no email can leave this computer.
//
// Run with: npm run test:e2e:emulator
const API = "http://localhost:5055";
const PASSWORD = "Test-pass-12345";

const QUESTIONS = {
  "Developer screening questionnaire": [
    ["short", "How many years of experience do you have in software or web development?"],
    ["long", "Which programming languages and technologies are you familiar with?"],
    ["yesno", "Do you have experience with HTML, CSS, JavaScript, React, or other frontend frameworks?"],
    ["yesno", "Do you have experience with backend development, APIs, and databases?"],
    ["yesno", "Are you familiar with Git and GitHub for version control?"],
    ["url", "Please share your GitHub profile link and links to your previous projects or portfolio for review."],
    ["long", "Have you worked on any real-world software development projects? If yes, briefly describe them."],
    ["yesno", "Are you comfortable debugging technical issues and working independently?"],
    ["yesno", "Are you comfortable working the required company shift?"],
    ["yesno", "Do you have a reliable laptop and stable internet connection?"],
  ],
  "SEO Executive screening questionnaire": [
    ["short", "How many years of experience do you have in SEO?"],
    ["yesno", "Are you experienced in On-Page SEO, Off-Page SEO, and Technical SEO?"],
    ["long", "Which SEO tools have you used (e.g., Ahrefs, SEMrush, Google Search Console, Google Analytics)?"],
    ["yesno", "Do you have experience with keyword research and competitor analysis?"],
    ["yesno", "Have you worked with WordPress or other CMS platforms?"],
    ["yesno", "Do you have experience with link building and backlink analysis?"],
    ["url", "Please share your SEO portfolio, previous projects, and website links you have worked on for review."],
    ["long", "Have you achieved any improvements in website rankings, organic traffic, or search visibility? If yes, briefly explain."],
    ["yesno", "Are you comfortable working the required company shift?"],
    ["yesno", "Do you have a reliable laptop and stable internet connection?"],
  ],
  "Video Editor screening questionnaire": [
    ["short", "How many years of experience do you have in video editing?"],
    ["long", "Which video editing software are you familiar with (e.g., Adobe Premiere Pro, After Effects, DaVinci Resolve, CapCut)?"],
    ["yesno", "Do you have experience editing promotional videos, social media content, and marketing videos?"],
    ["yesno", "Are you familiar with transitions, color grading, sound editing, and motion graphics?"],
    ["yesno", "Do you have experience creating videos for YouTube, Instagram, TikTok, or Facebook?"],
    ["url", "Please share your video editing portfolio and links to your previous projects for review."],
    ["yesno", "Are you comfortable handling multiple projects and meeting deadlines?"],
    ["yesno", "Are you comfortable working the required company shift?"],
    ["yesno", "Do you have a reliable laptop and stable internet connection?"],
  ],
  "Customer Service Representative (CSR) screening questionnaire": [
    ["yesno", "Working Hours: Are you comfortable working from 5:30 PM to 3:30 AM SLT (10 hours, including a 1-hour break)?"],
    ["yesno", "Camera Requirements: Are you comfortable keeping your Zoom camera turned on throughout your entire working shift?"],
    ["long", "International Customer Experience: Do you have experience handling international or foreign customers? If yes, please mention how many years of experience you have."],
    ["long", "Customer Service/Sales Experience: Have you previously worked in customer service, sales, or a call center? If yes, kindly share your previous work experience through a 1–2 minute voice note."],
    ["yesno", "Communication Skills: Are you comfortable communicating with USA-based customers over the phone?"],
    ["yesno", "Equipment and Internet: Do you have a desktop or laptop, a stable internet connection, and a headset?"],
    ["date", "Availability: If selected, when would you be available to start?"],
  ],
};

const guard = async (page) => {
  await page.route("**/*", (route) => (["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort()));
};
const signIn = async (page) => {
  await page.goto("/login");
  await page.getByPlaceholder("Email Address").fill("hana@example.test");
  await page.getByPlaceholder("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/, { timeout: 30000 });
};

// A real WAV file of silence.
const wav = (seconds, rate = 8000) => {
  const data = Buffer.alloc(Math.round(seconds * rate * 2));
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8);
  head.write("fmt ", 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
};

// HR adds the four questionnaires from Recruitment -> Assessments -> Questionnaires.
const addOfficial = async (page) => {
  await page.goto("/recruitment/assessments?tab=questionnaires");
  const panel = page.getByTestId("official-questionnaires");
  await expect(panel).toBeVisible({ timeout: 30000 });
  // The positions follow the real job titles; HR confirms them.
  await page.getByLabel("Job title for Developer screening questionnaire").fill("Developer");
  await page.getByLabel("Job title for SEO Executive screening questionnaire").fill("SEO Executive");
  await expect(page.getByLabel("Job title for Video Editor screening questionnaire")).toHaveValue("Video Editor");
  await expect(page.getByLabel("Job title for Customer Service Representative (CSR) screening questionnaire")).toHaveValue("Customer Service Representative (CSR)");
  await page.getByRole("button", { name: "Add the four questionnaires" }).click();
  await page.getByRole("button", { name: "Add them" }).click();
  await expect(page.getByTestId("questionnaire-row")).toHaveCount(4, { timeout: 30000 });
  await expect(page.getByTestId("questionnaire-row").filter({ hasText: "Published v1" })).toHaveCount(4);
};

// HR gives a candidate the questionnaire of the position applied for and copies the link.
const linkFor = async (page, candidateName, questionnaire) => {
  await page.goto("/recruitment/assessments");
  await page.getByRole("button", { name: new RegExp(`Open ${candidateName}`) }).click();
  await page.getByRole("button", { name: "Assign questionnaire" }).click();
  await expect(page.getByText(questionnaire).first()).toBeVisible({ timeout: 30000 });
  await page.getByRole("button", { name: "Copy a link" }).click();
  return (await page.getByTestId("assessment-link").textContent()).trim().split("#t=")[1];
};

const fill = async (candidate, kind, number, value) => {
  const question = candidate.getByTestId(`question-${number}`);
  if (kind === "yesno") await question.getByLabel("Yes", { exact: true }).check();
  else if (kind === "date") await question.getByLabel(`Answer to question ${number}`).fill(value);
  else await question.getByLabel(`Answer to question ${number}`).fill(value);
};
const TEXT = { short: "4 years", long: "A clear, honest answer.", date: "2027-01-10", url: "https://github.com/dana-fictional\nportfolio.example.test/work" };

for (const [name, person, count] of [
  ["Developer screening questionnaire", "Dana Developer", 10],
  ["SEO Executive screening questionnaire", "Sam Searcher", 10],
  ["Video Editor screening questionnaire", "Vera Video", 9],
]) {
  test(`${name}: the right questions reach the right candidate, answers persist, HR reads them and follows the links`, async ({ page, browser }) => {
    test.setTimeout(240000);
    await guard(page);
    expect((await fetch(`${API}/__test/reset`, { method: "POST" })).ok).toBe(true);
    await signIn(page);
    await addOfficial(page);
    const token = await linkFor(page, person, name);

    const guest = await browser.newContext({ baseURL: "http://localhost:5199" });
    const candidate = await guest.newPage();
    await guard(candidate);
    await candidate.goto(`/assessment#t=${token}`);
    await expect(candidate.getByText(`${count} questions`)).toBeVisible({ timeout: 30000 });
    await candidate.getByRole("button", { name: "Start assessment" }).click();
    const questions = QUESTIONS[name];
    // Exactly the supplied wording, in order, and nothing else.
    for (const [index, [, text]] of questions.entries()) await expect(candidate.getByTestId(`question-${index + 1}`)).toContainText(text);
    await expect(candidate.getByTestId(`question-${count + 1}`)).toHaveCount(0);

    // Answers are saved as they are given and survive a refresh.
    await fill(candidate, questions[0][0], 1, TEXT[questions[0][0]]);
    await fill(candidate, questions[1][0], 2, TEXT[questions[1][0]] || "");
    await expect(candidate.getByText("Saved", { exact: true })).toBeVisible({ timeout: 15000 });
    await candidate.reload();
    await expect(candidate.getByTestId("question-1").getByLabel("Answer to question 1")).toHaveValue("4 years");

    // A link answer must be a web address.
    for (const [index, [kind]] of questions.entries()) {
      const number = index + 1;
      if (kind === "url") await fill(candidate, kind, number, "javascript:alert(1)");
      else if (number > 2) await fill(candidate, kind, number, TEXT[kind] || "");
    }
    if (questions[1][0] === "yesno") await fill(candidate, "yesno", 2, "");
    await candidate.getByRole("button", { name: "Submit assessment" }).click();
    await candidate.getByRole("button", { name: "Submit", exact: true }).click();
    await expect(candidate.getByText(/Please enter a web address/)).toBeVisible();
    const urlNumber = questions.findIndex(([kind]) => kind === "url") + 1;
    await fill(candidate, "url", urlNumber, TEXT.url);
    await candidate.getByRole("button", { name: "Submit assessment" }).click();
    await candidate.getByRole("button", { name: "Submit", exact: true }).click();
    await expect(candidate.getByTestId("assessment-submitted")).toBeVisible({ timeout: 30000 });
    await guest.close();

    // HR reads every answer and the links work; nothing was decided by the answers.
    await page.goto("/recruitment/assessments");
    await page.getByRole("button", { name: new RegExp(`Open ${person}`) }).click();
    await expect(page.getByTestId("stage")).toHaveText("HR Review Pending");
    for (const [index, [, text]] of questions.entries()) await expect(page.getByTestId(`answer-${index + 1}`)).toContainText(text);
    await expect(page.getByTestId("answer-1")).toContainText("4 years");
    const link = page.getByTestId(`answer-${urlNumber}`).getByRole("link", { name: "https://github.com/dana-fictional" });
    await expect(link).toHaveAttribute("href", "https://github.com/dana-fictional");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
    await expect(page.getByTestId(`answer-${urlNumber}`).getByRole("link", { name: "https://portfolio.example.test/work" })).toBeVisible();
    await expect(page.getByLabel("Application decision")).toHaveValue("Pending");

    await page.getByLabel("HR comments").fill("Reviewed by HR");
    await page.getByLabel("Assessment result").selectOption("Passed");
    await page.getByRole("button", { name: "Save review" }).click();
    await expect(page.getByTestId("stage")).toHaveText("Assessment Reviewed", { timeout: 30000 });
    await expect(page.getByLabel("Application decision")).toHaveValue("Pending");
  });
}

test("CSR questionnaire: voice note upload is checked, kept through a refresh, and HR can play it", async ({ page, browser }) => {
  test.setTimeout(240000);
  const name = "Customer Service Representative (CSR) screening questionnaire";
  await guard(page);
  expect((await fetch(`${API}/__test/reset`, { method: "POST" })).ok).toBe(true);
  await signIn(page);
  await addOfficial(page);
  const token = await linkFor(page, "Cora Caller", name);

  const guest = await browser.newContext({ baseURL: "http://localhost:5199" });
  const candidate = await guest.newPage();
  await guard(candidate);
  await candidate.goto(`/assessment#t=${token}`);
  await expect(candidate.getByText("Candidates may also submit a voice note answering the questions, if that is more convenient for them. Ensure responses are clear and audible.")).toBeVisible({ timeout: 30000 });
  await candidate.getByRole("button", { name: "Start assessment" }).click();
  const questions = QUESTIONS[name];
  for (const [index, [, text]] of questions.entries()) await expect(candidate.getByTestId(`question-${index + 1}`)).toContainText(text);
  await expect(candidate.getByTestId("question-8")).toHaveCount(0);
  await expect(candidate.locator('[data-testid^="voice-note-"]')).toHaveCount(7);

  // Wrong kinds of file are refused with a clear message.
  const input = candidate.getByLabel("Voice note for question 4");
  await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("this is not a recording at all, just some text ".repeat(40)) });
  await expect(candidate.getByTestId("voice-note-4").getByRole("alert")).toContainText("could not be read");
  await input.setInputFiles({ name: "short.wav", mimeType: "audio/wav", buffer: wav(1) });
  await expect(candidate.getByTestId("voice-note-4").getByRole("alert")).toContainText("too short");
  await input.setInputFiles({ name: "long.wav", mimeType: "audio/wav", buffer: wav(200) });
  await expect(candidate.getByTestId("voice-note-4").getByRole("alert")).toContainText("longer than 3 minutes");

  // The required experience question is answered by a voice note alone.
  for (const [index, [kind]] of questions.entries()) {
    const number = index + 1;
    if (number === 4) continue;
    await fill(candidate, kind, number, TEXT[kind] || "");
  }
  await candidate.getByRole("button", { name: "Submit assessment" }).click();
  await candidate.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(candidate.getByText("Please answer the required question: 4")).toBeVisible();
  await input.setInputFiles({ name: "my experience.wav", mimeType: "audio/wav", buffer: wav(6) });
  await expect(candidate.getByTestId("voice-note-4")).toContainText("Voice note saved: my experience.wav (0:06)", { timeout: 30000 });
  await expect(candidate.getByLabel("Your voice note for question 4")).toBeVisible();

  // A refresh keeps the typed answers and the recording.
  await candidate.reload();
  await expect(candidate.getByTestId("voice-note-4")).toContainText("Voice note saved: my experience.wav (0:06)");
  await expect(candidate.getByTestId("question-7").getByLabel("Answer to question 7")).toHaveValue("2027-01-10");
  await candidate.getByRole("button", { name: "Submit assessment" }).click();
  await candidate.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(candidate.getByTestId("assessment-submitted")).toBeVisible({ timeout: 30000 });
  await guest.close();

  // HR plays the recording; the answer sits beside the question, and the rest reads normally.
  await page.goto("/recruitment/assessments");
  await page.getByRole("button", { name: /Open Cora Caller/ }).click();
  await expect(page.getByTestId("stage")).toHaveText("HR Review Pending");
  await expect(page.getByTestId("answer-7")).toContainText("January 10, 2027");
  await expect(page.getByTestId("answer-1")).toContainText("Yes");
  await expect(page.getByTestId("answer-4").getByTestId("voice-note")).toContainText("my experience.wav (0:06)");
  await expect(page.getByTestId("answer-1").getByTestId("voice-note")).toHaveCount(0);
  await page.getByTestId("answer-4").getByRole("button", { name: "Load the voice note to play it" }).click();
  const audio = page.getByLabel("Candidate voice note");
  await expect(audio).toBeVisible({ timeout: 30000 });
  await expect.poll(() => audio.evaluate((element) => element.duration), { timeout: 15000 }).toBeGreaterThan(5);
  await expect(page.getByLabel("Application decision")).toHaveValue("Pending");
});
