import { test, expect } from "@playwright/test";

// A browser that blocks sound until the page is clicked, against a fake API. All data is made up; nothing is sent.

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

const alertAt = (id, type, minute) => ({ id, type, source: "recruitment", title: `New ${id}`, message: "Fictional", isRead: false, createdAt: `2026-12-04T10:${minute}:00.000Z` });

test.use({ launchOptions: { args: ["--autoplay-policy=document-user-activation-required"] } });

test("nothing plays before a click; HR is told how to allow it; the waiting chime plays on the first click", async ({ page }) => {
  test.setTimeout(90000);
  const state = fresh();
  await install(page, state);
  // The test tool's own page scripts count as a click to the browser, so say that nobody has clicked yet.
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "userActivation", { configurable: true, get: () => ({ hasBeenActive: false, isActive: false }) }));
  await page.clock.install();
  await page.goto("/settings/general");
  await expect(page.getByRole("switch", { name: "Notification sound" })).toBeVisible({ timeout: 20000 });
  await page.clock.runFor(500);
  // Said as soon as there is something to hear: here an unread notification from before the app opened.
  await expect(page.getByText("Click anywhere on the page to allow notification sounds.")).toBeVisible();
  state.notifications = [alertAt("b1", "interview_scheduled", "01"), ...state.notifications];
  await page.clock.runFor(10500);
  expect(await page.evaluate(() => window.__tones)).toBe(0);
  await page.getByRole("heading", { name: "General" }).click();
  await expect.poll(() => page.evaluate(() => window.__tones)).toBe(2); // one chime for the waiting ones
  await page.getByRole("button", { name: "Play test sound" }).click();
  await expect(page.getByText("A short chime was played.")).toBeVisible();
  expect(await page.evaluate(() => window.__tones)).toBe(4);
  await page.clock.runFor(10500);
  expect(await page.evaluate(() => window.__tones)).toBe(4);
});
