import { test, expect } from "@playwright/test";
import { fakePasswordCheck, confirmWithPassword } from "./support.payroll";
import { answer } from "./support/answer.js";

// The remaining paginated lists, unsaved-change warnings on every popup and drawer, and a
// desktop / tablet / phone pass over the main screens. Fake API, made-up data, nothing sent.

const many = (count, build) => Array.from({ length: count }, (_, index) => build(index, String(index + 1).padStart(2, "0")));
const LONG = "Senior Software Engineer for Platform, Integrations and Developer Experience";
const fresh = () => ({
  errors: [], writes: [],
  jobs: [{ id: "j01", title: LONG, status: "Open", createdAt: "2026-10-01" }],
  candidates: many(23, (i, n) => ({ id: `c${n}`, name: `Candidate ${n}`, email: `c${n}@example.test`, phone: "+94 11 000 0000", status: "New", createdAt: `2026-11-${n}` })),
  applications: many(13, (i, n) => ({ id: `a${n}`, candidateId: `c${n}`, jobId: "j01", status: "Pending", appliedAt: `2026-11-${n}` })),
  interviews: many(2, (i, n) => ({ id: `i${n}`, title: `Interview ${n}`, candidateId: `c${n}`, jobId: "j01", scheduledAt: `2030-01-${n}T13:30:00.000Z`, durationMinutes: 20, status: "Scheduled", mode: "Online", location: "https://meet.example.test/a" })),
  alerts: many(12, (i, n) => ({ id: `n${n}`, type: "new_application", title: `Alert ${n}`, message: "Fictional", isRead: i > 0, createdAt: `2026-11-${n}` })),
  results: many(12, (i, n) => ({ id: `r${n}`, jobRole: `Role ${n}`, score: 50 + i, status: "Completed", candidateId: `c${n}` })),
  messages: many(12, (i, n) => ({ id: `m${n}`, candidateId: `c${n}`, message: `Note ${n}`, sender: "HR", createdAt: `2026-11-${n}` })),
  employees: [{ id: "EMP900", name: "Nila Fictional", email: "nila@example.test", role: "Employee", designation: "Web Developer", department: "Software", status: "Active", countryCode: "LK" }],
  documents: many(12, (i, n) => ({ id: `d${n}`, category: "Contract", title: `Document ${n}`, uploadedAt: "2026-11-01" })),
  reports: many(12, (i, n) => ({ id: `w${n}`, month: (i % 12) + 1, year: 2026, status: "Draft", tasksCompleted: "x" })),
  leaves: [],
  mail: many(12, (i, n) => ({ kind: "received", id: `e${n}`, threadId: `t${n}`, fromName: `Sender ${n}`, fromEmail: `s${n}@example.test`, subject: `Application ${n}`, preview: "Hello", date: `2026-11-${n}T05:00:00Z`, isRead: true, candidateId: `c${n}`, candidateName: `Candidate ${n}`, attachments: [] })),
});

const install = async (page, state) => {
  page.on("pageerror", (error) => state.errors.push(`${page.url()} ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(message.text())) state.errors.push(`${page.url()} ${message.text().slice(0, 200)}`); });
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.protocol === "blob:" || url.protocol === "data:") return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const method = request.method();
    const at = url.pathname.replace(/^\/api/, "");
    if (method !== "GET") state.writes.push(`${method} ${at}`);
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (at === "/recruitment/status") return json({ firebase: true, database: "Firestore", email: false, collections: [] });
    const collections = { recruitmentJobs: state.jobs, recruitmentCandidates: state.candidates, recruitmentApplications: state.applications, recruitmentInterviews: state.interviews, recruitmentNotifications: state.alerts, recruitmentAiResults: state.results, recruitmentMessages: state.messages };
    const data = at.match(/^\/recruitment\/data\/(\w+)$/);
    if (data) return json(collections[data[1]] || []);
    if (at === "/recruitment/mail") return json(state.mail);
    if (at === "/recruitment/applicant-ranking" || /ranking/.test(at)) return json({ job: state.jobs[0], applicants: many(3, (i, n) => ({ candidateId: `c${n}`, name: `Candidate ${n}`, email: `c${n}@example.test`, hasValidEmail: true, rank: i + 1, score: 90 - i, analysisStatus: "Completed", applicationStatus: "Pending" })) });
    if (at === "/recruitment/interviews/eligible-candidates") return json([]);
    const scheduling = { mode: "automatic", workDays: [1, 2, 3, 4, 5, 6], windowStart: "19:00", windowEnd: "21:00", timeZone: "Asia/Colombo", durationMinutes: 15, gapMinutes: 10, dailyCapacity: 5, blockedDates: [], instructions: "", testEmails: false, meetingLinks: ["", "", "", "", ""], linkProblems: ["missing", "missing", "missing", "missing", "missing"], configured: false, testMode: true, automationRunsHere: false, limits: { earliestStart: "19:00", latestEnd: "21:00", durations: [15, 20], capacities: [3, 4, 5], maxGap: 60 } };
    if (at === "/recruitment/interviews/auto-schedule/settings") return json(scheduling);
    if (at === "/recruitment/interviews/auto-schedule/overview") return json({ settings: scheduling, candidates: [], proposals: [], upcoming: [], failures: [], availability: [], blockedDates: [], counts: { eligible: 0, waiting: 0, scheduled: 0, failed: 0 } });
    if (at === "/recruitment/email/settings") return json({ imap: {}, smtp: {}, sync: {}, storage: {} });
    if (at === "/recruitment/reminders/settings") return json({ offsetsMinutes: [1440], hrInApp: true });
    if (at === "/recruitment/automation/settings") return json({ sampleValues: {}, hrContact: "" });
    if (at === "/recruitment/communications/status") return json({});
    if (at === "/users/all") return json({ users: state.employees, total: 1 });
    if (at === "/users/options") return json({ roles: ["Employee"], departments: ["Software"], statuses: ["Active"], countries: [{ code: "LK", name: "Sri Lanka" }], banksByCountry: {}, assignedTeamLeads: [] });
    if (at === "/users/EMP900") return json(state.employees[0]);
    if (at === "/users/EMP900/documents") return json(state.documents);
    if (at === "/users/EMP900/identity") return json([]);
    if (at === "/work-reports") return json(state.reports);
    if (at === "/leaves") return json(state.leaves);
    if (at === "/leaves/employees") return json(state.employees);
    if (at === "/leaves/policies") return json([{ id: "personal", name: "Personal Leave" }]);
    if (at === "/payroll") return json({ employees: state.employees.map((employee) => ({ ...employee, suggested: { fullDayRate: null, increment: 0, rateFrom: "" } })) });
    if (at === "/templates/settings") return json({ company: { name: "Fictional Co", signatoryTitle: "HR" }, logo: null, signature: null, appearance: {} });
    if (at === "/templates/letterhead") return json({ company: { name: "Fictional Co" }, logo: null, appearance: {} });
    return json([]);
  });
};

const range = (page, noun) => page.getByRole("navigation", { name: `Pages of ${noun}` }).getByTestId("page-range");
const next = (page, noun) => page.getByRole("navigation", { name: `Pages of ${noun}` }).getByRole("button", { name: "Next", exact: true });
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("the remaining long lists are paged: alerts, chats, AI results, applicants, documents, reports", async ({ page }) => {
  test.setTimeout(150000);
  const state = fresh();
  await install(page, state);
  for (const [path, noun, total] of [
    ["/recruitment/alerts", "alerts", 12], ["/recruitment/conversations/chats", "conversations", 23], ["/recruitment/conversations/chats", "messages", 12],
    ["/recruitment/ai-analysis/ai-results", "results", 12], ["/recruitment/jobs/j01", "applicants", 13], ["/employees/EMP900", "documents", 12], ["/employees/EMP900", "reports", 12],
  ]) {
    await page.goto(path);
    await expect(range(page, noun), `${path} ${noun}`).toHaveText(`Showing 1–10 of ${total} ${noun}`, { timeout: 25000 });
    await next(page, noun).click();
    await expect(range(page, noun)).toHaveText(`Showing 11–${Math.min(20, total)} of ${total} ${noun}`);
  }
  expect(state.errors).toEqual([]);
});

test("inbox search and sort, and notification filters, are still there after leaving and returning", async ({ page }) => {
  test.setTimeout(90000);
  const state = fresh();
  await install(page, state);
  await page.goto("/recruitment/conversations/mail-inbox");
  await page.getByPlaceholder("Search name, email, subject, candidate or job").fill("Application", { timeout: 25000 });
  await page.getByLabel("Sort").selectOption("oldest");
  // The search is applied a moment after typing stops.
  await page.waitForTimeout(800);
  await expect(range(page, "emails")).toHaveText("Showing 1–10 of 12 emails");
  await next(page, "emails").click();
  await page.goto("/profile");
  await page.goBack();
  await expect(page.getByPlaceholder("Search name, email, subject, candidate or job")).toHaveValue("Application");
  await expect(page.getByLabel("Sort")).toHaveValue("oldest");
  await expect(range(page, "emails")).toHaveText("Showing 11–12 of 12 emails");
  await page.goto("/notifications");
  await page.getByLabel("Status").selectOption("unread");
  await page.goto("/profile");
  await page.goBack();
  await expect(page.getByLabel("Status")).toHaveValue("unread");
  expect(state.errors).toEqual([]);
});

// Each popup: type something, try to close, keep editing, then discard. Nothing is written.
const answers = async (page, popup, close, field, value) => {
  await close();
  await answer(page, "dismiss");
  await expect(popup).toBeVisible();
  if (field) await expect(field).toHaveValue(value);
  await close();
  const question = await answer(page, "accept");
  await expect(popup).toHaveCount(0);
  expect(question).toContain("Discard your unsaved changes?");
};

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
  test(`every popup and drawer warns before throwing typed changes away (${label})`, async ({ page }) => {
    test.setTimeout(240000);
    const state = fresh();
    await page.setViewportSize(viewport);
    await install(page, state);
    await fakePasswordCheck(page);
    const fits = async (popup) => {
      const box = await popup.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(-1);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
    };

    // Candidate edit popup.
    await page.goto("/recruitment/candidates");
    await page.getByRole("button", { name: "Edit Candidate 01" }).or(page.getByRole("button", { name: /^Edit Candidate/ }).first()).first().click({ timeout: 25000 });
    let popup = page.getByRole("dialog");
    await popup.getByLabel("Email").fill("changed@example.test");
    await fits(popup);
    await answers(page, popup, () => popup.getByRole("button", { name: "Cancel" }).click(), popup.getByLabel("Email"), "changed@example.test");

    // Add candidate drawer.
    await page.getByRole("button", { name: "Add candidate" }).click();
    popup = page.getByRole("dialog", { name: "Add candidate" });
    await popup.locator("input").first().fill("Half Typed");
    await fits(popup);
    await answers(page, popup, () => popup.getByRole("button", { name: "Close" }).click(), popup.locator("input").first(), "Half Typed");

    // Create application drawer.
    await page.getByRole("button", { name: "Create application" }).first().click();
    popup = page.getByRole("dialog", { name: "Create application" });
    await popup.getByLabel("Job").selectOption("j01");
    await answers(page, popup, () => page.keyboard.press("Escape"), popup.getByLabel("Job"), "j01");

    // Interview edit popup.
    await page.goto("/recruitment/schedule-manage/all-interviews");
    await page.getByRole("button", { name: "More actions" }).first().click({ timeout: 25000 });
    await page.getByRole("button", { name: "Edit / Reschedule" }).first().click();
    popup = page.getByRole("dialog", { name: "Edit or reschedule interview" });
    await popup.getByLabel("Interview title").fill("Changed title");
    await fits(popup);
    await answers(page, popup, () => popup.getByRole("button", { name: "Cancel editing" }).click(), popup.getByLabel("Interview title"), "Changed title");

    // Interview email composer.
    await page.goto("/recruitment/applicant-ranking?jobId=j01");
    await page.getByRole("button", { name: "Top 5", exact: true }).click({ timeout: 25000 });
    await page.getByRole("button", { name: "Send Interview Email" }).click();
    popup = page.getByRole("dialog");
    await popup.getByLabel("Subject").fill("Edited subject");
    await fits(popup);
    await answers(page, popup, () => popup.getByRole("button", { name: "Close" }).click(), popup.getByLabel("Subject"), "Edited subject");

    // Payroll entry.
    await page.goto("/payslip");
    await page.getByRole("button", { name: /Add payroll|Add$/ }).first().click({ timeout: 25000 });
    await confirmWithPassword(page);
    const payroll = page.getByRole("dialog", { name: /payroll ·/ });
    await payroll.locator('input[name="bonus"]').fill("21");
    await answers(page, payroll, () => payroll.getByRole("button", { name: "Cancel" }).click(), payroll.locator('input[name="bonus"]'), "21");

    // Leave request.
    await page.goto("/leave");
    await page.getByRole("button", { name: "Add Leave Request" }).click({ timeout: 25000 });
    const leave = page.locator("form").filter({ hasText: "New requests are saved as Pending" });
    await leave.locator("textarea").fill("Fictional reason");
    await answers(page, leave, () => leave.getByRole("button", { name: "Cancel" }).click(), leave.locator("textarea"), "Fictional reason");

    // Employee documents: upload and identity document.
    await page.goto("/employees/EMP900");
    await page.getByRole("button", { name: "Upload Document" }).click({ timeout: 25000 });
    const upload = page.locator("form").filter({ hasText: "Document Title" });
    await upload.getByPlaceholder("e.g. Signed Employment Contract 2026").fill("Typed title");
    await answers(page, upload, () => upload.getByRole("button", { name: "Cancel" }).click(), upload.getByPlaceholder("e.g. Signed Employment Contract 2026"), "Typed title");
    await page.getByRole("button", { name: "Add Identity Doc" }).click();
    popup = page.getByRole("dialog", { name: "Add identity document" });
    await popup.locator('input[type="text"]').fill("000000000V");
    await fits(popup);
    await answers(page, popup, () => popup.getByRole("button", { name: "Cancel" }).click(), popup.locator('input[type="text"]'), "000000000V");

    // Letter editor.
    await page.goto("/templates");
    await page.getByRole("button", { name: "Offer letter" }).click({ timeout: 25000 });
    popup = page.getByRole("dialog", { name: "Offer letter" });
    await popup.getByLabel(/^Monthly salary/).fill("123");
    await fits(popup);
    await answers(page, popup, () => popup.getByRole("button", { name: "Close letter editor" }).click(), popup.getByLabel(/^Monthly salary/), "123");

    expect(state.writes).toEqual([]);
    expect(state.errors).toEqual([]);
  });
}

const SCREENS = [
  "/dashboard", "/profile", "/notifications", "/employees", "/employees/EMP900", "/employees/EMP900/edit", "/attendance", "/leave", "/payslip", "/templates", "/expenses", "/performance",
  "/settings", "/settings/general", "/settings/security", "/settings/employees", "/settings/leave", "/settings/email", "/settings/automation", "/settings/interview-scheduling", "/settings/reminders", "/settings/ai", "/settings/integrations",
  "/recruitment/overview", "/recruitment/jobs", "/recruitment/jobs/j01", "/recruitment/candidates", "/recruitment/candidates/c01", "/recruitment/candidates/c01/profile", "/recruitment/candidates/c01/ai-analysis", "/recruitment/candidates/c01/chat",
  "/recruitment/applications", "/recruitment/applicant-ranking?jobId=j01", "/recruitment/unassigned", "/recruitment/schedule-manage/schedule-interview", "/recruitment/schedule-manage/all-interviews",
  "/recruitment/conversations/mail-inbox", "/recruitment/conversations/mail-sent", "/recruitment/conversations/bulk-send", "/recruitment/conversations/send-history", "/recruitment/conversations/email-templates", "/recruitment/conversations/chats", "/recruitment/alerts",
];

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["tablet", { width: 820, height: 1180 }], ["phone", { width: 390, height: 844 }]]) {
  test(`every main screen fits the ${label} width without console errors`, async ({ page }, testInfo) => {
    test.setTimeout(400000);
    const state = fresh();
    await page.setViewportSize(viewport);
    await install(page, state);
    const problems = [];
    for (const path of SCREENS) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(350);
      const wide = await overflow(page);
      if (wide > 0) problems.push(`${path}: page is ${wide}px too wide`);
      // Content cut off inside the main area (not counting boxes that scroll sideways on purpose).
      const clipped = await page.evaluate(() => {
        const area = document.querySelector('[data-testid="app-content"]');
        if (!area) return "";
        return area.scrollWidth - area.clientWidth > 1 ? `content area is ${area.scrollWidth - area.clientWidth}px too wide` : "";
      });
      if (clipped) problems.push(`${path}: ${clipped}`);
      await page.screenshot({ path: testInfo.outputPath(`${path.replace(/[^a-z0-9]+/gi, "_")}.png`) });
    }
    expect(problems).toEqual([]);
    expect(state.errors).toEqual([]);
  });
}
