import { test, expect } from "@playwright/test";

// Refresh, Back buttons, loading and error states, Settings navigation and notification sounds,
// against a fake API. All data is made up; nothing is sent.

const settings = {
  mode: "automatic", workDays: [1, 2, 3, 4, 5, 6], windowStart: "19:00", windowEnd: "21:00", timeZone: "Asia/Colombo", durationMinutes: 15, gapMinutes: 10, dailyCapacity: 5, blockedDates: [],
  instructions: "", testEmails: false, meetingLinks: ["", "", "", "", ""], linkProblems: [], configured: true, testMode: true, automationRunsHere: false,
  limits: { earliestStart: "19:00", latestEnd: "21:00", durations: [15, 20], capacities: [3, 4, 5], maxGap: 60 },
};
const overview = (state) => ({
  settings,
  candidates: state.reviewed ? [{ candidateId: "ann", applicationId: "a", name: "Ann Fictional", jobTitle: "Developer", state: "ready", stateLabel: "Ready to schedule", reasons: [] }]
    : [{ candidateId: "ann", applicationId: "a", name: "Ann Fictional", jobTitle: "Developer", state: "waiting_hr", stateLabel: "HR review pending", reasons: [{ code: "waiting_hr", label: "HR review pending", detail: "Open Review CV and press Save details." }] }],
  proposals: state.reviewed ? [{ candidateId: "ann", name: "Ann Fictional", jobTitle: "Developer", date: "2030-01-14", time: "19:00", timeLabel: "7:00 PM", durationMinutes: 15, meetingLinkNumber: 1, meetingLink: "https://meet.example.test/1", scheduledAt: "2030-01-14T13:30:00.000Z" }] : [],
  upcoming: [], failures: [], availability: [{ date: "2030-01-14", times: ["7:00 PM"] }], blockedDates: [],
  counts: { eligible: state.reviewed ? 1 : 0, shortlisted: 1, waiting: state.reviewed ? 0 : 1, scheduled: 0, failed: 0 },
});
const fresh = () => ({ errors: [], writes: [], overviews: 0, reviewed: false, fail: false, delay: 0, notifications: [{ id: "n1", title: "Old alert", message: "Seen before", isRead: false, type: "interview_scheduled", source: "recruitment", createdAt: "2026-12-01T00:00:00.000Z" }] });

const install = async (page, state) => {
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
    // Counts the tones actually started by the page.
    window.__tones = 0;
    const Audio = window.AudioContext;
    const create = Audio.prototype.createOscillator;
    Audio.prototype.createOscillator = function () { window.__tones += 1; return create.call(this); };
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const method = request.method();
    const at = url.pathname.replace(/^\/api/, "");
    if (method !== "GET") state.writes.push(`${method} ${at}`);
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    if (at === "/notifications") return json(state.notifications);
    if (at === "/recruitment/status") return json({ firebase: true, database: "Firestore", collections: [] });
    if (at === "/recruitment/interviews/auto-schedule/overview") {
      state.overviews += 1;
      if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay));
      return state.fail ? json("The server is busy.", 500) : json(overview(state));
    }
    if (at === "/users/all") {
      if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay));
      return state.fail ? json("Employees could not be read.", 500) : json({ users: Array.from({ length: 14 }, (_, i) => ({ id: `EMP${i}`, name: `Employee ${String(i).padStart(2, "0")}`, email: `e${i}@example.test`, role: "Employee", department: "Ops", status: "Active" })), total: 14 });
    }
    if (at === "/users/options") return json({ roles: ["Employee"], departments: ["Ops"], statuses: ["Active"], countries: [], banksByCountry: {}, assignedTeamLeads: [] });
    if (at === "/leaves" || at === "/leaves/policies" || at === "/leaves/employees") return json([]);
    if (at === "/payroll") return json({ employees: [] });
    if (at === "/templates/settings") return json({ company: { name: "Fictional Co" }, logo: null, signature: null, appearance: {} });
    return json([]);
  });
};
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("Refresh reads fresh data with feedback, once at a time, and never writes", async ({ page }) => {
  test.setTimeout(90000);
  const state = fresh();
  await install(page, state);
  await page.goto("/recruitment/schedule-manage/schedule-interview");
  await expect(page.getByTestId("waiting-reason")).toContainText("HR review pending", { timeout: 20000 });
  await expect(page.getByTestId("proposed-slot")).toHaveCount(0);
  await expect(page.getByText("No one can be booked yet. 1 shortlisted application is waiting")).toBeVisible();

  // HR saved the review elsewhere; Refresh shows it.
  state.reviewed = true;
  state.delay = 1200;
  const before = state.overviews;
  const button = page.getByRole("button", { name: /Refresh/ });
  await button.click();
  await expect(page.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
  await button.click({ force: true });
  await expect(page.getByTestId("proposed-slot")).toHaveCount(1);
  await expect(page.getByTestId("waiting-reason")).toHaveCount(0);
  expect(state.overviews).toBe(before + 1);
  await expect(page.getByTestId("updated-at")).toContainText("Updated");

  state.delay = 0;
  state.fail = true;
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.locator(".alert-error")).toContainText("The server is busy.");
  await expect(page.getByTestId("proposed-slot")).toHaveCount(1);
  state.fail = false;
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.locator(".alert-error")).toHaveCount(0);
  expect(state.writes).toEqual([]);
  expect(state.errors).toEqual([]);
});

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["tablet", { width: 820, height: 1180 }], ["phone", { width: 390, height: 844 }]]) {
  test(`every employee-management page has one Back button, and the list keeps its place (${label})`, async ({ page }) => {
    test.setTimeout(150000);
    const state = fresh();
    await page.setViewportSize(viewport);
    await install(page, state);
    await page.goto("/employees");
    await expect(page.getByTestId("back-button")).toHaveText("Back to Dashboard", { timeout: 25000 });
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByTestId("page-range")).toContainText("Showing 11–14 of 14");
    for (const path of ["/attendance", "/leave", "/payslip", "/templates", "/expenses", "/performance"]) {
      await page.goto(path);
      await expect(page.getByTestId("back-button"), path).toHaveCount(1);
      expect(await overflow(page), path).toBeLessThanOrEqual(0);
    }
    // Inside the app, Back returns to the page just left.
    await page.goto("/employees");
    await page.getByRole("link", { name: "Employee 11", exact: true }).click();
    await page.getByTestId("back-button").click();
    await expect(page.getByTestId("page-range")).toContainText("Showing 11–14 of 14");
    expect(state.errors).toEqual([]);
  });
}

test("a slow page shows the loading animation, and a failed load says what happened", async ({ page }) => {
  const state = fresh();
  state.delay = 1500;
  await install(page, state);
  await page.goto("/employees");
  await expect(page.getByRole("status").filter({ hasText: "Loading employees..." })).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("link", { name: "Employee 00", exact: true })).toBeVisible();
  await expect(page.getByText("Loading employees...")).toHaveCount(0);
  state.delay = 0;
  state.fail = true;
  await page.reload();
  await expect(page.getByText("Employees could not be read.")).toBeVisible({ timeout: 20000 });
  const html = await (await page.request.get("/index.html")).text();
  expect(html).toContain("Loading HRMS…");
});

test("Settings no longer lists API & Integrations; its address still works", async ({ page }) => {
  const state = fresh();
  await install(page, state);
  await page.goto("/settings");
  await expect(page.getByRole("main").getByRole("link", { name: /^AI CV Review/ })).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("main")).not.toContainText("API & Integrations");
  await page.goto("/settings/integrations");
  await expect(page.getByRole("heading", { name: "API & Integrations" })).toBeVisible();
});

const alertAt = (id, type, minute) => ({ id, type, source: "recruitment", title: `New ${id}`, message: "Fictional", isRead: false, createdAt: `2026-12-04T10:${minute}:00.000Z` });

test("a quiet chime once for every unread notification, old or new, never repeated or when switched off", async ({ page }) => {
  test.setTimeout(120000);
  const state = fresh();
  await install(page, state);
  await page.clock.install();
  await page.goto("/settings/general");
  await expect(page.getByRole("switch", { name: "Notification sound" })).toBeChecked({ timeout: 20000 });
  const tones = () => page.evaluate(() => window.__tones);
  const poll = async () => { await page.clock.runFor(10500); await page.waitForTimeout(250); };
  await page.getByRole("heading", { name: "General" }).click(); // the first action unlocks audio
  await poll();
  await expect.poll(tones, { message: "an unread notification from before the app was opened" }).toBe(2); // one chime is two notes
  state.notifications = [alertAt("n2", "interview_rescheduled", "01"), ...state.notifications];
  await poll();
  await expect.poll(tones).toBe(4);
  await poll();
  await poll();
  expect(await tones(), "background refreshes do not repeat it").toBe(4);

  for (const [index, type] of ["interview_cancelled", "interview_invitation_failed", "interview_scheduled", "interview_reminder"].entries()) {
    state.notifications = [alertAt(`n${index + 3}`, type, `1${index}`), ...state.notifications];
    await poll();
    await expect.poll(tones, { message: type }).toBe(2 * (index + 3));
  }

  // Several arriving together give one chime; a read one gives none.
  state.notifications = [alertAt("n7", "new_cv", "20"), alertAt("n8", "leave_approved", "21"), { ...alertAt("n8read", "new_cv", "22"), isRead: true }, ...state.notifications];
  await poll();
  await expect.poll(tones, { message: "a batch" }).toBe(14);
  await page.reload();
  await expect(page.getByRole("switch", { name: "Notification sound" })).toBeChecked({ timeout: 20000 });
  await page.getByRole("heading", { name: "General" }).click();
  await poll();
  await poll();
  expect(await tones(), "nothing is replayed after a reload").toBe(0);

  await page.getByText("Off", { exact: true }).or(page.getByRole("switch", { name: "Notification sound" })).first().click({ force: true });
  await expect(page.getByRole("switch", { name: "Notification sound" })).not.toBeChecked();
  state.notifications = [alertAt("n9", "interview_cancelled", "30"), ...state.notifications];
  await poll();
  expect(await tones(), "switched off").toBe(0);
  await page.reload();
  await expect(page.getByRole("switch", { name: "Notification sound" })).not.toBeChecked({ timeout: 20000 });
  expect(state.errors).toEqual([]);
});
