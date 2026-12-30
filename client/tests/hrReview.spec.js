import { test, expect } from "@playwright/test";

// HR's status for each application (HR Review, Applications and Candidates) and how notifications
// look, against a fake API. All data is made up; nothing is sent.

const STATUSES = ["Pending", "Shortlisted", "Rejected", "Interview"];
const shown = (status) => (STATUSES.includes(status) ? status : "Pending");
const JOBS = [{ id: "ja", title: "Fictional Analyst", status: "Open" }, { id: "jd", title: "Fictional Developer", status: "Open" }];

const fresh = () => ({
  errors: [], writes: [], saves: [], failWith: null,
  candidates: [{ id: "c1", name: "Sam Fictional", email: "sam@example.test", createdAt: "2026-11-01" }],
  applications: [
    { id: "a1", candidateId: "c1", jobId: "ja", status: "Pending", appliedAt: "2026-11-02" },
    { id: "a2", candidateId: "c1", jobId: "jd", status: "To Be Reviewed", appliedAt: "2026-11-03" },
  ],
});

const review = (state) => ({
  candidate: { id: "c1", name: "Sam Fictional", email: "sam@example.test", phone: "" },
  applications: state.applications.map((row) => {
    const status = shown(row.status);
    const reason = status === "Pending"
      ? { code: "waiting_hr", label: "HR review pending", detail: "Choose a status and save it." }
      : { code: "not_shortlisted", label: "Application not shortlisted", detail: `The status is ${status}.` };
    return {
      applicationId: row.id, jobId: row.jobId, jobTitle: JOBS.find((job) => job.id === row.jobId).title, appliedAt: row.appliedAt, source: "Manual",
      status, statusUpdatedAt: row.statusUpdatedAt || "", statusUpdatedBy: row.statusUpdatedBy || "", statusHistory: [...(row.statusHistory || [])].reverse(),
      cv: null,
      // The AI deliberately disagrees with every status: it must never change one.
      ai: { status: "Completed", score: 31, recommendation: "Reject", summary: "Fictional summary." },
      scheduling: { eligible: status === "Shortlisted", reasons: status === "Shortlisted" ? [] : [reason] },
    };
  }),
});

const install = async (page, state) => {
  page.on("pageerror", (error) => state.errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(message.text())) state.errors.push(message.text()); });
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
    const method = request.method();
    const at = url.pathname.replace(/^\/api/, "");
    if (method !== "GET") state.writes.push(`${method} ${at}`);
    const reply = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const json = (data) => reply(200, { success: true, data });
    if (at === "/recruitment/status") return json({ firebase: true, database: "Firestore", collections: [] });
    const data = at.match(/^\/recruitment\/data\/(\w+)$/);
    if (data) return json({ recruitmentJobs: JOBS, recruitmentCandidates: state.candidates, recruitmentApplications: state.applications }[data[1]] || []);
    if (at === "/recruitment/candidates/c1/hr-review") return json(review(state));
    const save = at.match(/^\/recruitment\/applications\/(\w+)\/status$/);
    if (save && method === "PUT") {
      const body = request.postDataJSON();
      state.saves.push({ id: save[1], ...body });
      if (state.failWith) return reply(state.failWith.status, { success: false, message: state.failWith.message });
      const row = state.applications.find((item) => item.id === save[1]);
      row.statusHistory = [...(row.statusHistory || []), { from: shown(row.status), to: body.status, at: new Date(Date.now() + state.saves.length).toISOString(), byName: "Test HR" }];
      Object.assign(row, { status: body.status, statusUpdatedAt: "2026-12-04T09:30:00.000Z", statusUpdatedBy: "Test HR", updatedAt: new Date(Date.now() + state.saves.length).toISOString() });
      return json(row);
    }
    return json([]);
  });
};

const applicant = (page, job) => page.getByTestId("applicant-row").filter({ hasText: job }).filter({ visible: true });
const applicantStatus = (page, job) => applicant(page, job).getByRole("combobox", { name: "Application status for Sam Fictional" });
const candidateStatus = (page, job) => page.getByRole("combobox", { name: `Status of Sam Fictional for ${job}` }).filter({ visible: true });
const reviewOf = (page, job) => page.getByRole("article", { name: `HR review for ${job}` });
const accept = (page) => page.getByTestId("confirm-accept").click();

test.use({ viewport: { width: 1440, height: 900 } });

test("Applications, Candidates and HR Review show one status per application, also after a reload", async ({ page }) => {
  test.setTimeout(120000);
  const state = fresh();
  await install(page, state);
  await page.goto("/recruitment/applications");
  await expect(applicantStatus(page, "Fictional Analyst")).toHaveValue("Pending", { timeout: 25000 });
  await expect(applicantStatus(page, "Fictional Developer")).toHaveValue("Pending");
  await expect(applicantStatus(page, "Fictional Analyst").getByRole("option")).toHaveText(STATUSES);
  expect(state.writes, "opening a page changes nothing").toEqual([]);

  // Asking first: "Keep" changes nothing.
  await applicantStatus(page, "Fictional Analyst").selectOption("Shortlisted");
  await expect(page.getByRole("alertdialog")).toContainText("Pending → Shortlisted");
  await page.getByTestId("confirm-cancel").click();
  await expect(applicantStatus(page, "Fictional Analyst")).toHaveValue("Pending");
  expect(state.saves).toEqual([]);

  await applicantStatus(page, "Fictional Analyst").selectOption("Shortlisted");
  await accept(page);
  await expect(page.getByText("Sam Fictional: status saved as Shortlisted.")).toBeVisible();
  await expect(applicantStatus(page, "Fictional Analyst")).toHaveValue("Shortlisted");
  await expect(applicantStatus(page, "Fictional Developer")).toHaveValue("Pending");
  expect(state.saves).toEqual([{ id: "a1", status: "Shortlisted", expectedStatus: "Pending" }]);

  await page.goto("/recruitment/candidates");
  await expect(candidateStatus(page, "Fictional Analyst")).toHaveValue("Shortlisted", { timeout: 25000 });
  await expect(candidateStatus(page, "Fictional Developer")).toHaveValue("Pending");

  for (const status of ["Rejected", "Interview", "Pending"]) {
    await candidateStatus(page, "Fictional Developer").selectOption(status);
    if (status !== "Pending" || state.applications[1].status !== "Pending") await accept(page);
    await expect(candidateStatus(page, "Fictional Developer")).toHaveValue(status);
    await page.goto("/recruitment/applications");
    await expect(applicantStatus(page, "Fictional Developer")).toHaveValue(status, { timeout: 25000 });
    await expect(applicantStatus(page, "Fictional Analyst")).toHaveValue("Shortlisted");
    await page.goto("/recruitment/candidates");
  }
  await page.reload();
  await expect(candidateStatus(page, "Fictional Analyst")).toHaveValue("Shortlisted", { timeout: 25000 });
  expect(state.errors).toEqual([]);
});

test("HR Review: reached from the candidate, saved with a button, with reasons and history", async ({ page }) => {
  test.setTimeout(90000);
  const state = fresh();
  await install(page, state);
  await page.goto("/recruitment/candidates");
  await page.getByRole("link", { name: "HR Review" }).filter({ visible: true }).first().click({ timeout: 25000 });
  await expect(page).toHaveURL(/\/recruitment\/candidates\/c1#hr-review$/);
  const analyst = reviewOf(page, "Fictional Analyst");
  await expect(analyst).toBeInViewport({ timeout: 20000 });
  await expect(analyst.getByTestId("hr-ai-status")).toContainText("AI suggests: Reject");
  await expect(analyst.getByTestId("hr-status")).toHaveText("Pending");
  await expect(analyst.getByTestId("hr-updated")).toHaveText("Not decided yet");
  await expect(analyst.getByTestId("hr-scheduling")).toContainText("This candidate is not eligible for automatic interview scheduling because the HR review is incomplete.");
  await expect(analyst.getByTestId("hr-reason")).toContainText("HR review pending");
  await expect(analyst.getByRole("button", { name: "Save HR review" })).toBeDisabled();

  await analyst.getByLabel("Application status").selectOption("Shortlisted");
  await expect(analyst.getByRole("status")).toContainText("Not saved yet.");
  expect(state.saves, "choosing alone saves nothing").toEqual([]);
  await analyst.getByRole("button", { name: "Save HR review" }).click();
  await expect(page.getByText("Sam Fictional: status saved as Shortlisted.")).toBeVisible();
  await expect(analyst.getByTestId("hr-status")).toHaveText("Shortlisted");
  await expect(analyst.getByTestId("hr-updated")).toContainText("by Test HR");
  await expect(analyst.getByTestId("hr-scheduling")).toContainText("Eligible: this application can be booked.");
  await analyst.getByText("Status history (1)").click();
  await expect(analyst.getByText("Pending → Shortlisted by Test HR")).toBeVisible();
  await expect(reviewOf(page, "Fictional Developer").getByTestId("hr-status")).toHaveText("Pending");

  await page.reload();
  await expect(analyst.getByTestId("hr-status")).toHaveText("Shortlisted", { timeout: 25000 });
  expect(state.writes).toEqual(["PUT /recruitment/applications/a1/status"]);
  expect(state.errors).toEqual([]);
});

test("a failed or conflicting save says so in plain words and keeps the stored status", async ({ page }) => {
  test.setTimeout(90000);
  const state = fresh();
  await install(page, state);
  await page.goto("/recruitment/candidates/c1");
  const analyst = reviewOf(page, "Fictional Analyst");
  state.failWith = { status: 500, message: "9 FAILED_PRECONDITION: The query requires an index" };
  await analyst.getByLabel("Application status").selectOption("Rejected", { timeout: 25000 });
  await analyst.getByRole("button", { name: "Save HR review" }).click();
  await expect(page.getByText("We couldn't save the HR review. Please check your information and try again.")).toBeVisible();
  await expect(page.getByText("FAILED_PRECONDITION")).toHaveCount(0);
  await expect(analyst.getByTestId("hr-status")).toHaveText("Pending");

  state.failWith = { status: 409, message: "This application's status was changed to Interview by Other HR in the meantime. Refresh and choose again." };
  state.applications[0].status = "Interview";
  state.applications[0].updatedAt = "2026-12-04T10:00:00.000Z";
  await analyst.getByLabel("Application status").selectOption("Shortlisted");
  await analyst.getByRole("button", { name: "Save HR review" }).click();
  await expect(page.getByText("changed to Interview by Other HR")).toBeVisible();
  await expect(analyst.getByTestId("hr-status")).toHaveText("Interview");
  expect(state.errors).toEqual([]);
});

for (const [label, viewport] of [["desktop", { width: 1440, height: 900 }], ["tablet", { width: 768, height: 1024 }], ["phone", { width: 375, height: 740 }]]) {
  test(`${label}: a notification is readable, on screen, dismissible and clear of the page buttons`, async ({ page }, testInfo) => {
    test.setTimeout(90000);
    await page.setViewportSize(viewport);
    const state = fresh();
    await install(page, state);
    await page.goto("/recruitment/candidates/c1");
    const analyst = reviewOf(page, "Fictional Analyst");
    await analyst.getByLabel("Application status").selectOption("Shortlisted", { timeout: 25000 });
    await analyst.getByRole("button", { name: "Save HR review" }).click();
    const note = page.locator(".hr-toasts .Toastify__toast");
    await expect(note).toHaveCount(1);
    await expect(note).toContainText("status saved as Shortlisted.");
    await expect(note).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(900); // finished sliding in
    const box = await note.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    for (const name of ["Switch to dark theme", "Open notification center"]) {
      const control = await page.getByRole("button", { name }).boundingBox();
      const apart = control.x + control.width <= box.x || box.x + box.width <= control.x || control.y + control.height <= box.y || box.y + box.height <= control.y;
      expect(apart, `${name} is not covered`).toBe(true);
    }
    await expect(note.locator("svg").first()).toBeVisible();
    await page.screenshot({ path: process.env.HR_OUT ? `${process.env.HR_OUT}/toast-${label}.png` : testInfo.outputPath(`toast-${label}.png`) });
    await note.getByRole("button", { name: /close/i }).click();
    await expect(note).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: process.env.HR_OUT ? `${process.env.HR_OUT}/review-${label}.png` : testInfo.outputPath(`review-${label}.png`), fullPage: true });
    expect(state.errors).toEqual([]);
  });
}
