import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

// Pagination, Back and unsaved-changes behaviour against a fake API. All data is made up.

const LONG_JOB = "Senior Software Engineer for Platform, Integrations and Developer Experience (Colombo and Remote)";
const many = (count, build) => Array.from({ length: count }, (_, index) => build(index, String(index + 1).padStart(2, "0")));
const fresh = () => ({
  errors: [],
  jobs: many(13, (i, n) => ({ id: `j${n}`, title: i ? `Fictional Role ${n}` : LONG_JOB, status: "Open", createdAt: `2026-10-${n}` })),
  candidates: many(23, (i, n) => ({ id: `c${n}`, name: `Candidate ${n}`, email: `c${n}@example.test`, status: "New", createdAt: `2026-11-${n}` })),
  applications: many(23, (i, n) => ({ id: `a${n}`, candidateId: `c${n}`, jobId: "j01", status: i % 2 ? "Shortlisted" : "Pending", appliedAt: `2026-11-${n}` })),
  interviews: many(14, (i, n) => ({ id: `i${n}`, title: `Interview ${n}`, candidateId: `c${n}`, jobId: "j01", scheduledAt: `2030-01-${n}T05:00:00.000Z`, status: "Scheduled", mode: "Online", location: "x" })),
  employees: many(25, (i, n) => ({ id: `EMP0${n}`, name: `Employee ${n}`, email: `e${n}@example.test`, role: "Employee", department: "Operations", status: "Active", countryCode: "LK" })),
  mail: many(24, (i, n) => ({ kind: "received", id: `m${n}`, threadId: `t${n}`, fromName: `Sender ${n}`, fromEmail: `s${n}@example.test`, toEmail: "recruiting@example.test", subject: `Application ${n}`, preview: "Hello, I would like to apply. ".repeat(8), date: `2026-11-${n}T05:00:00.000Z`, isRead: i > 2, candidateId: `c${n}`, candidateName: `Candidate ${n}`, applicationId: "a01", jobTitle: LONG_JOB, applicationStatus: "Pending", attachments: [] })),
  leaves: many(12, (i, n) => ({ id: `l${n}`, employeeId: `EMP0${n}`, employeeName: `Employee ${n}`, type: "Annual", startDate: `2026-12-${n}`, endDate: `2026-12-${n}`, days: 1, status: "Pending", createdAt: "2026-11-01" })),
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
    const path = url.pathname;
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (path === "/api/recruitment/status") return json({ firebase: true, database: "Firestore", collections: [] });
    const collections = { recruitmentJobs: state.jobs, recruitmentCandidates: state.candidates, recruitmentApplications: state.applications, recruitmentInterviews: state.interviews };
    const data = path.match(/^\/api\/recruitment\/data\/(\w+)$/);
    if (data) return json(collections[data[1]] || []);
    if (path === "/api/recruitment/mail") return json(state.mail);
    const mail = path.match(/^\/api\/recruitment\/mail\/received\/(m\d+)$/);
    if (mail) {
      const row = state.mail.find((item) => item.id === mail[1]);
      const full = { ...row, body: "Full text", processingStatus: "Processed", processingNote: `Linked to ${LONG_JOB} by Test HR` };
      return json({ message: full, thread: [full], related: null });
    }
    if (path === "/api/users/options") return json({ roles: ["Employee"], departments: ["Operations"], statuses: ["Active", "Not Active"], countries: [{ code: "LK", name: "Sri Lanka" }], banksByCountry: {}, assignedTeamLeads: [] });
    if (path === "/api/users/all") return json({ users: state.employees, total: state.employees.length });
    const user = path.match(/^\/api\/users\/(EMP\d+)$/);
    if (user) return json(state.employees.find((item) => item.id === user[1]));
    if (path.endsWith("/documents")) return json([]);
    if (path === "/api/leaves") return json(state.leaves);
    if (path === "/api/payroll") return json({ employees: state.employees });
    return json([]);
  });
};

const range = (page) => page.getByTestId("page-range").first();
const next = (page) => page.getByRole("button", { name: "Next", exact: true }).first();
const previous = (page) => page.getByRole("button", { name: "Previous", exact: true }).first();
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.use({ viewport: { width: 1366, height: 900 } });

test("employees: pages, page size, filter reset, and Back returns to the same page", async ({ page }) => {
  test.setTimeout(90000);
  const state = fresh();
  await install(page, state);
  await page.goto("/employees");
  await expect(range(page)).toHaveText("Showing 1–10 of 25 employees", { timeout: 20000 });
  await expect(previous(page)).toBeDisabled();
  // Scrolled to the very end, the assistant button does not sit on top of the page controls.
  await page.getByTestId("app-content").evaluate((node) => { node.scrollTop = node.scrollHeight; });
  expect(await next(page).evaluate((button) => {
    const box = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(box.right - 4, box.top + box.height / 2));
  })).toBe(true);
  await next(page).click();
  await expect(range(page)).toHaveText("Showing 11–20 of 25 employees");
  await expect(page.getByRole("link", { name: "Employee 11", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Employee 12", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Employee details" })).toBeVisible();
  await page.getByTestId("back-button").click();
  await expect(range(page)).toHaveText("Showing 11–20 of 25 employees");
  await next(page).click();
  await expect(range(page)).toHaveText("Showing 21–25 of 25 employees");
  await expect(next(page)).toBeDisabled();
  await previous(page).click();
  await expect(range(page)).toHaveText("Showing 11–20 of 25 employees");
  await page.getByPlaceholder(/Search/).first().fill("Employee 2");
  await expect(range(page)).toHaveText("Showing 1–6 of 6 employees");
  await page.getByPlaceholder(/Search/).first().fill("");
  await page.getByLabel("Per page").selectOption("25");
  await expect(range(page)).toHaveText("Showing 1–25 of 25 employees");
  await page.getByPlaceholder(/Search/).first().fill("nobody at all");
  await expect(page.getByText("No employees match your search or filters.")).toBeVisible();
  await expect(page.getByTestId("page-range")).toHaveCount(0);
  expect(state.errors).toEqual([]);
});

test("recruitment lists page through every record and keep their place", async ({ page }) => {
  test.setTimeout(150000);
  const state = fresh();
  await install(page, state);
  await page.goto("/recruitment/applications");
  await expect(range(page)).toHaveText("Showing 1–10 of 23 applications", { timeout: 20000 });
  const seen = new Set();
  for (let number = 1; number <= 3; number += 1) {
    await expect(range(page)).toContainText(`Showing ${number * 10 - 9}–`);
    for (const text of await page.getByTestId("applicant-row").allInnerTexts()) seen.add(/c\d\d@example\.test/.exec(text)[0]);
    if (number < 3) await next(page).click();
  }
  expect(seen.size).toBe(23);
  await previous(page).click();
  await page.getByTestId("applicant-row").first().getByRole("link", { name: "Profile" }).click();
  await expect(page).toHaveURL(/\/recruitment\/candidates\/c\d\d/);
  await page.goBack();
  await expect(range(page)).toHaveText("Showing 11–20 of 23 applications");
  await page.getByRole("group", { name: "Filter by status" }).getByRole("button", { name: /^Shortlisted/ }).click();
  await expect(range(page)).toHaveText("Showing 1–10 of 11 applications");
  await page.getByTestId("applicant-row").first().getByRole("link", { name: "Profile" }).click();
  await expect(page).toHaveURL(/\/recruitment\/candidates\/c\d\d/);
  await page.goBack();
  await expect(range(page)).toHaveText("Showing 1–10 of 11 applications");

  await page.goto("/recruitment/candidates");
  await expect(range(page)).toHaveText("Showing 1–10 of 23 candidates", { timeout: 20000 });
  await next(page).click();
  await expect(page.getByTestId("candidate-card")).toHaveCount(10);
  await page.getByLabel("Per page").selectOption("50");
  await expect(page.getByTestId("candidate-card")).toHaveCount(23);

  await page.goto("/recruitment/jobs");
  await expect(range(page)).toHaveText("Showing 1–10 of 13 jobs", { timeout: 20000 });
  await next(page).click();
  await expect(range(page)).toHaveText("Showing 11–13 of 13 jobs");

  await page.goto("/recruitment/schedule-manage/all-interviews");
  await expect(range(page)).toHaveText("Showing 1–10 of 14 interviews", { timeout: 20000 });
  await next(page).click();
  await expect(page.getByTestId("interview-card")).toHaveCount(4);
  await page.getByLabel("Sort").selectOption("newest");
  await expect(range(page)).toHaveText("Showing 1–10 of 14 interviews");
  await expect(page.getByTestId("interview-card").first()).toContainText("Candidate 14");
  expect(state.errors).toEqual([]);
});

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
  test(`inbox rows cut long job names, show state and keep the page (${label})`, async ({ page }) => {
    test.setTimeout(90000);
    const state = fresh();
    await page.setViewportSize(viewport);
    await install(page, state);
    await page.goto("/recruitment/conversations/mail-inbox");
    await expect(range(page)).toHaveText("Showing 1–10 of 24 emails", { timeout: 20000 });
    const first = page.getByTestId("mail-row").first();
    await expect(first).toHaveAttribute("data-state", "unread");
    const chip = first.getByTitle(`Linked to job: ${LONG_JOB}`);
    expect(await chip.evaluate((node) => node.scrollWidth > node.clientWidth && node.clientWidth <= 280)).toBe(true);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await next(page).click();
    await page.getByTestId("mail-row").nth(1).click();
    await expect(page.getByText(`Linked to ${LONG_JOB} by Test HR`)).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole("button", { name: "Back to Inbox" }).click();
    await expect(range(page)).toHaveText("Showing 11–20 of 24 emails");
    await expect(page.getByTestId("mail-row").nth(1)).toHaveAttribute("aria-current", "true");
    expect(state.errors).toEqual([]);
  });
}

test("leave and payroll tables page; a page opened directly can go back to its parent", async ({ page }) => {
  test.setTimeout(90000);
  const state = fresh();
  await install(page, state);
  await page.goto("/leave");
  await expect(range(page)).toHaveText("Showing 1–10 of 12 requests", { timeout: 20000 });
  await next(page).click();
  await expect(range(page)).toHaveText("Showing 11–12 of 12 requests");
  await page.goto("/payslip");
  await expect(range(page)).toHaveText("Showing 1–10 of 25 employees", { timeout: 20000 });
  await next(page).click();
  await expect(range(page)).toHaveText("Showing 11–20 of 25 employees");
  await page.goto("/profile");
  await expect(page.getByTestId("back-button")).toBeVisible({ timeout: 20000 });
  await page.goto("/employees/EMP001");
  await page.getByTestId("back-button").click();
  await expect(page).toHaveURL(/\/employees$/);
});

test("a half-filled new employee is not thrown away without asking", async ({ page }) => {
  const state = fresh();
  await install(page, state);
  await page.goto("/employees");
  await page.getByRole("button", { name: "Add employee" }).click({ timeout: 20000 });
  const dialog = page.getByRole("dialog", { name: "Add employee" });
  await dialog.locator('input[name="employeeId"]').fill("EMP999");
  await dialog.getByRole("button", { name: "Close add employee dialog" }).click();
  await answer(page, "dismiss");
  await expect(dialog.locator('input[name="employeeId"]')).toHaveValue("EMP999");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await answer(page, "accept");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
