import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

// Applicants page (Recruitment → Applications) against a fake API: nothing is sent and no
// real candidate data is used.

const freshState = () => ({
  calls: [],
  candidates: [
    { id: "ann", name: "Ann Able", email: "ann@example.test", resumeAttachmentId: "att-ann" },
    { id: "ben", name: "", email: "ben@example.test" },
  ],
  jobs: [{ id: "dev", title: "Software Developer", status: "Open" }, { id: "qa", title: "QA Engineer", status: "Open" }],
  applications: [
    { id: "app-ann", candidateId: "ann", jobId: "dev", status: "Shortlisted", appliedAt: "2026-11-20T09:00:00.000Z" },
    { id: "app-ben", candidateId: "ben", jobId: "qa", appliedAt: "2026-11-24T09:00:00.000Z" },
  ],
  analyses: [{ id: "ai1", candidateId: "ann", jobId: "dev", status: "Completed", score: 82, analyzedAt: "2026-11-21T09:00:00.000Z" }],
});

const install = async (page, state) => {
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) {
      return route.continue();
    }
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    const path = url.pathname.replace(/^\/api\/recruitment/, "");
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    state.calls.push({ method, path, body });
    if (path === "/status") return json({ firebase: true, database: "Firestore", email: false, ghl: false, collections: [] });
    if (path === "/data/recruitmentCandidates") return json(state.candidates);
    if (path === "/data/recruitmentJobs") return json(state.jobs);
    if (path === "/data/recruitmentAiResults") return json(state.analyses);
    if (path === "/data/recruitmentApplications") return json(state.applications);
    const decision = path.match(/^\/applications\/([^/]+)\/status$/);
    if (decision && method === "PUT") {
      const row = state.applications.find((item) => item.id === decodeURIComponent(decision[1]));
      row.status = body.status;
      return json(row);
    }
    const patch = path.match(/^\/data\/recruitmentApplications\/([^/]+)$/);
    if (patch && method === "PATCH") {
      const row = state.applications.find((item) => item.id === decodeURIComponent(patch[1]));
      Object.assign(row, body);
      return json(row);
    }
    return json([]);
  });
};

test("lists each application with its job, CV, AI score and HR's status", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/recruitment/applications");

  await expect(page.getByRole("heading", { name: "Applicants" })).toBeVisible({ timeout: 20000 });
  const rows = page.getByTestId("applicant-row");
  await expect(rows).toHaveCount(2);
  // Newest first: Ben (no name recorded → shown by email) then Ann.
  await expect(rows.nth(0)).toContainText("ben@example.test");
  await expect(rows.nth(0)).toContainText("QA Engineer");
  await expect(rows.nth(0)).toContainText("Not analysed");
  await expect(rows.nth(0)).toContainText("No CV");
  await expect(rows.nth(0).getByRole("combobox")).toHaveValue("Pending");
  await expect(rows.nth(1)).toContainText("Ann Able");
  await expect(rows.nth(1)).toContainText("82");
  await expect(rows.nth(1).getByRole("link", { name: "CV" })).toHaveAttribute("href", "/recruitment/resumes/att-ann");
  await expect(page.getByText("decision support only")).toBeVisible();
});

test("search, status filter and status change", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/applications");
  await expect(page.getByTestId("applicant-row")).toHaveCount(2, { timeout: 20000 });

  await page.getByPlaceholder("Search by name, email, phone or job").fill("software");
  await expect(page.getByTestId("applicant-row")).toHaveCount(1);
  await expect(page.getByTestId("applicants-count")).toHaveText("1 of 2 applications match");
  await page.getByRole("button", { name: "Clear filters" }).click();

  await page.getByRole("button", { name: /^Shortlisted/ }).click();
  await expect(page.getByTestId("applicant-row")).toHaveCount(1);
  await expect(page.getByTestId("applicant-row")).toContainText("Ann Able");
  await page.getByRole("button", { name: /^All/ }).click();

  await page.getByLabel("Application status for ben@example.test").first().selectOption("Interview");
  expect(await answer(page, "accept")).toContain("Pending → Interview");
  await expect.poll(() => state.calls.find((call) => call.method === "PUT")?.body).toEqual({ status: "Interview", expectedStatus: "Pending" });
  expect(state.calls.find((call) => call.method === "PUT").path).toBe("/applications/app-ben/status");
  expect(state.calls.filter((call) => !["GET", "PUT"].includes(call.method))).toEqual([]);
});

test("phone layout shows cards without horizontal overflow", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/recruitment/applications");
  await expect(page.getByTestId("applicant-card")).toHaveCount(2, { timeout: 20000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
