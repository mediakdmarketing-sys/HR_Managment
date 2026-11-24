import { test, expect } from "@playwright/test";

// Department-wise acknowledgement: the HR settings and the candidate's answers, against a
// stateful fake API. Nothing is emailed; server behaviour is covered by
// server/test/acknowledgementQuestions.test.js. All people are made up.


const fresh = () => ({
  errors: [],
  calls: [],
  common: { enabled: false, intro: "Hi,\n\nThank you for applying for the {{job_title}} position.", closing: "Please reply.", signature: "HR Department", questions: [] },
  sets: [],
  applications: [{ id: "app-1", candidateId: "cand-1", jobId: "job-csr", status: "Pending", acknowledgement: { status: "Sent", at: "2026-11-25T10:00:00.000Z", mode: "department_questions", department: "CSR" } }],
  response: {
    applicationId: "app-1", candidateId: "cand-1", jobId: "job-csr", department: "CSR", status: "Pending", requestedAt: "2026-11-25T10:00:00.000Z", answers: {},
    questions: [
      { id: "intl", number: 1, label: "International Experience", text: "Have you handled international customers?", kind: "text", required: true },
      { id: "voice", number: 2, label: "Voice", text: "Send a short voice recording.", kind: "voice", required: true },
      { id: "repo", number: 3, label: "", text: "Portfolio link", kind: "url", required: false },
    ],
  },
});

const departmentsOf = (state) => ["CSR", "Web Development", "SEO"].map((department) => {
  const own = state.sets.find((set) => set.department === department && !set.position);
  return { department, configured: Boolean(own), ready: own?.ready === true, questionCount: own?.questions.length || 0, positions: [], updatedAt: null };
});

const install = async (page, state) => {
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(message.text())) state.errors.push(message.text()); });
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const path = url.pathname.replace(/^\/api\/recruitment/, "");
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    state.calls.push({ method, path, body });
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });

    if (path === "/ack-questions" && method === "GET") {
      return json({
        common: state.common, sets: state.sets, departments: departmentsOf(state),
        positions: [{ department: "CSR", title: "Customer Service Representative" }],
        options: { placeholders: ["candidate_name", "job_title", "company_name"], kinds: ["text", "voice", "url"] },
      });
    }
    if (path === "/ack-questions/common") { state.common = body; return json(state.common); }
    if (path === "/ack-questions/sets" && method === "PUT") {
      const set = { id: `${body.department}-${body.position || ""}`, department: body.department, position: body.position, ready: body.ready, questions: body.questions };
      state.sets = [...state.sets.filter((item) => item.id !== set.id), set];
      return json(set);
    }
    if (path === "/ack-questions/sets" && method === "DELETE") {
      state.sets = state.sets.filter((set) => set.department !== url.searchParams.get("department"));
      return json({ deleted: true });
    }
    if (path === "/ack-questions/preview") {
      const list = [...body.common.questions, ...(body.departmentSet?.questions || [])];
      return json({ subject: "We received your application", body: list.map((item, index) => `${index + 1}. ${item.text}`).join("\n"), questions: list });
    }
    if (path === "/templates") return json([]);
    if (path === "/automation/settings") return json({ hrContact: "", sampleValues: {}, placeholders: {} });
    if (path === "/automation/deliveries") return json([]);
    if (path === "/reminders/settings") return json({ offsetsMinutes: [1440], hrInApp: true, hrEmail: true, candidateEmail: false, candidateWhatsapp: false });
    if (path === "/status") return json({ firebase: true, email: false, groq: false, collections: [] });
    if (path === "/data/recruitmentCandidates") return json([{ id: "cand-1", name: "Test Candidate", email: "candidate@example.test", status: "New" }]);
    if (path === "/data/recruitmentApplications") return json(state.applications);
    if (path === "/data/recruitmentJobs") return json([{ id: "job-csr", title: "Customer Service Representative", department: "CSR", status: "Open" }]);
    if (path === "/candidates/cand-1/hr-review") {
      return json({ candidate: { id: "cand-1", name: "Test Candidate", email: "candidate@example.test" }, applications: [{ applicationId: "app-1", jobId: "job-csr", jobTitle: "Customer Service Representative", appliedAt: "", source: "Email", status: "Pending", statusHistory: [], cv: null, ai: null, scheduling: { eligible: false, reasons: [] } }] });
    }
    if (path === "/applications/app-1/ack-response" && method === "GET") return json({ response: state.response, acknowledgement: state.applications[0].acknowledgement });
    if (path === "/applications/app-1/ack-response" && method === "PUT") {
      for (const [id, answer] of Object.entries(body.answers)) state.response.answers[id] = answer;
      state.response.status = "Partially answered";
      return json(state.response);
    }
    if (path === "/applications/app-1/ack-response/recordings" && method === "POST") {
      state.response.answers[body.questionId] = { recordingId: "rec-1", fileName: body.fileName, recordedAt: "2026-11-26T10:00:00.000Z" };
      state.response.status = "Completed";
      return json(state.response);
    }
    if (path === "/applications/app-1/ack-response/recordings/voice" && method === "DELETE") {
      delete state.response.answers.voice;
      state.response.status = "Partially answered";
      return json(state.response);
    }
    return json([]);
  });
};

const openSettings = async (page, state) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await install(page, state);
  await page.goto("/recruitment/conversations/email-templates");
  await page.getByRole("button", { name: /Department-wise acknowledgement questions/ }).click({ timeout: 20000 });
  await expect(page.getByRole("heading", { name: "Common message and questions" })).toBeVisible();
};
const section = (page) => page.getByRole("region", { name: "Department-wise acknowledgement questions" });
const addQuestion = async (scope, name, number, text) => {
  await scope.getByRole("button", { name: "Add question" }).click();
  await scope.getByLabel(`Text of ${name} question ${number}`).fill(text);
};

test("HR builds, reorders, previews, saves and reloads a department's questions", async ({ page }) => {
  const state = fresh();
  await openSettings(page, state);
  const panel = section(page);

  await panel.locator("label", { has: page.getByRole("switch", { name: "Use department-wise questions" }) }).click();
  await page.getByRole("button", { name: "Turn on", exact: true }).click();
  await expect.poll(() => state.common.enabled).toBe(true);

  const commonArea = panel.getByRole("region", { name: "Common message and questions" });
  await addQuestion(commonArea, "Common", 1, "When can you start?");
  await commonArea.getByLabel("Position of Common question 1").selectOption("end");
  await commonArea.getByRole("button", { name: "Save common message" }).click();
  await expect.poll(() => state.common.questions.map((item) => [item.text, item.placement])).toEqual([["When can you start?", "end"]]);

  await expect(panel.getByTestId("ack-department").filter({ hasText: "CSR" })).toContainText("Not configured");
  await panel.getByRole("button", { name: "Edit questions for CSR" }).click();
  const editor = panel.getByTestId("ack-set-editor");
  await addQuestion(editor, "CSR", 1, "Have you handled international customers?");
  await addQuestion(editor, "CSR", 2, "Send a short voice recording.");
  await editor.getByLabel("Answer type of CSR question 2").selectOption("voice");
  await editor.getByLabel("Required: CSR question 2").uncheck();
  await editor.getByRole("button", { name: "Move CSR question 2 up" }).click();
  await editor.getByRole("button", { name: "Preview message" }).click();
  await expect(page.getByTestId("ack-preview")).toContainText("1. When can you start?");
  await expect(page.getByTestId("ack-preview")).toContainText("2. Send a short voice recording.");
  expect(state.sets, "preview saves nothing").toEqual([]);
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

  await editor.getByLabel(/This list is ready to use/).check();
  await editor.getByRole("button", { name: "Save question list" }).click();
  await expect(panel.getByTestId("ack-department").filter({ hasText: "CSR" })).toContainText("Ready");
  expect(state.sets[0].questions.map((item) => [item.text, item.kind, item.required])).toEqual([
    ["Send a short voice recording.", "voice", false],
    ["Have you handled international customers?", "text", true],
  ]);

  await page.reload();
  await page.getByRole("button", { name: /Department-wise acknowledgement questions/ }).click();
  await section(page).getByRole("button", { name: "Edit questions for CSR" }).click();
  const reloaded = section(page).getByTestId("ack-set-editor");
  await expect(reloaded.getByLabel("Text of CSR question 1")).toHaveValue("Send a short voice recording.");
  await expect(reloaded.getByTestId("ack-question")).toHaveCount(2);

  await reloaded.getByRole("button", { name: "Delete CSR question 1" }).click();
  await expect(reloaded.getByTestId("ack-question")).toHaveCount(1);
  await reloaded.getByRole("button", { name: "Save question list" }).click();
  await expect.poll(() => state.sets[0].questions.length).toBe(1);
  expect(state.errors).toEqual([]);
});

test("an empty question is not saved, unsaved changes are not lost silently, and the panel fits a phone in dark mode", async ({ page }) => {
  const state = fresh();
  await openSettings(page, state);
  const panel = section(page);
  await panel.getByRole("button", { name: "Edit questions for SEO" }).click();
  const editor = panel.getByTestId("ack-set-editor");
  await editor.getByRole("button", { name: "Add question" }).click();
  await editor.getByRole("button", { name: "Save question list" }).click();
  await expect(page.getByText("Question 1 has no text.")).toBeVisible();
  expect(state.calls.filter((call) => call.method === "PUT")).toEqual([]);

  await panel.getByRole("combobox", { name: "Department", exact: true }).selectOption("CSR");
  await expect(page.getByRole("heading", { name: "Discard changes?" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).last().click();
  await expect(editor.getByTestId("ack-question")).toHaveCount(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  // Polled because the sidebar slides shut after the window narrows; the layout is judged once it has settled.
  await expect.poll(() => page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    wide: [...document.querySelectorAll("body *")].filter((node) => node.getBoundingClientRect().right > window.innerWidth + 1 && !node.closest(".overflow-x-auto")).slice(0, 8).map((node) => `${node.tagName}.${String(node.className).slice(0, 70)} ${Math.round(node.getBoundingClientRect().right)} ${node.textContent.slice(0, 30)}`),
  }))).toEqual({ overflow: 0, wide: [] });
  expect(state.errors).toEqual([]);
});

test("HR records a candidate's answers and voice recording on the application", async ({ page }) => {
  const state = fresh();
  await page.setViewportSize({ width: 1366, height: 900 });
  await install(page, state);
  await page.goto("/recruitment/candidates/cand-1");
  const answers = page.getByTestId("ack-response");
  await expect(answers).toContainText("Pending", { timeout: 20000 });
  await expect(answers.getByTestId("ack-answer")).toHaveCount(3);
  await expect(answers.getByRole("button", { name: "Save answers" })).toBeDisabled();

  await answers.getByLabel("Answer to question 1").fill("Yes, two years.");
  await answers.getByRole("button", { name: "Save answers" }).click();
  await expect(answers).toContainText("Partially answered");
  expect(state.response.answers.intl).toEqual({ text: "Yes, two years." });

  const input = answers.getByLabel("Recording for question 2");
  await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not audio") });
  await expect(page.getByText(/Choose an audio file/)).toBeVisible();
  expect(state.calls.filter((call) => call.path.endsWith("/recordings"))).toEqual([]);

  await input.setInputFiles({ name: "intro.wav", mimeType: "audio/wav", buffer: Buffer.from("RIFF0000WAVEdata") });
  await expect(answers).toContainText("intro.wav");
  await expect(answers).toContainText("Completed");
  await answers.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).last().click();
  await expect(answers).toContainText("No recording yet.");
  expect(state.errors).toEqual([]);
});

test("an acknowledgement waiting for configuration says so and links to the settings", async ({ page }) => {
  const state = fresh();
  state.applications[0].acknowledgement = { status: "Needs configuration", reason: "No finished acknowledgement questions for the CSR department." };
  await install(page, state);
  await page.goto("/recruitment/candidates/cand-1");
  const status = page.getByTestId("acknowledgement-status");
  await expect(status).toContainText("Needs configuration", { timeout: 20000 });
  await expect(status).toContainText("CSR department");
  await expect(page.getByRole("link", { name: "Complete the department questions" })).toHaveAttribute("href", "/recruitment/conversations/email-templates");
  await expect(page.getByTestId("ack-response")).toHaveCount(0);
  expect(state.errors).toEqual([]);
});
