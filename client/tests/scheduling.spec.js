import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

// The automatic scheduling dashboard and its settings against a fake API. All data is made up;
// nothing is sent. The scheduling rules themselves are tested on the server.

const LINKS = [1, 2, 3, 4, 5].map((n) => `https://meet.example.test/a-rather-long-meeting-room-address-${n}`);
const settingsOf = (extra = {}) => ({
  mode: "automatic", workDays: [1, 2, 3, 4, 5, 6], windowStart: "19:00", windowEnd: "21:00", timeZone: "Asia/Colombo",
  durationMinutes: 15, gapMinutes: 10, dailyCapacity: 5, blockedDates: [{ date: "2030-01-16", reason: "Holiday" }], instructions: "", testEmails: false,
  links: LINKS.map((url, index) => ({ id: `link-${index + 1}`, platform: "Custom Call Link", label: index ? "" : "Front desk room", url, enabled: true, problem: "" })),
  autoPlatform: "Custom Call Link", configured: true, testMode: true, automationRunsHere: false,
  limits: { earliestStart: "19:00", latestEnd: "21:00", durations: [15, 20], capacities: [3, 4, 5], maxGap: 60 }, ...extra,
});
const proposal = (id, name, time, link) => ({ candidateId: id, applicationId: `app-${id}`, name, jobTitle: "Software Developer", state: "ready", stateLabel: "Ready to schedule", date: "2030-01-14", time, timeLabel: time, scheduledAt: `2030-01-14T${time === "19:00" ? "13:30" : "13:55"}:00.000Z`, durationMinutes: 15, meetingLinkNumber: link, meetingLink: LINKS[link - 1] });
const overviewOf = (settings) => ({
  settings,
  candidates: [
    { candidateId: "ann", applicationId: "app-ann", name: "Ann Fictional", jobTitle: "Software Developer", state: "ready", stateLabel: "Ready to schedule" },
    { candidateId: "ben", applicationId: "app-ben", name: "Ben Fictional", jobTitle: "Software Developer", state: "ready", stateLabel: "Ready to schedule" },
    { candidateId: "cal", applicationId: "app-cal", name: "Cal Fictional", jobTitle: "Software Developer", state: "waiting_ai", stateLabel: "AI review pending", reasons: [{ code: "waiting_ai", label: "AI review pending", detail: "No AI review yet. Open AI review to run it." }, { code: "waiting_hr", label: "HR review pending", detail: "Set the application to Shortlisted in HR Review." }] },
    { candidateId: "dee", applicationId: "app-dee", name: "Dee Fictional", jobTitle: "Software Developer", state: "needs_hr", stateLabel: "Earlier interview was cancelled or missed", reasons: [{ code: "needs_hr", label: "Earlier interview was cancelled or missed", detail: "Choose Schedule again if this candidate should get a new interview." }] },
  ],
  proposals: [proposal("ann", "Ann Fictional", "19:00", 1), proposal("ben", "Ben Fictional", "19:25", 2)],
  upcoming: [{ id: "i1", candidateId: "eve", name: "Eve Fictional", jobTitle: "Software Developer", date: "2030-01-15", timeLabel: "7:00 PM", status: "Rescheduled", durationMinutes: 15, meetingLinkNumber: 5, invitationStatus: "Failed", scheduledAt: "2030-01-15T13:30:00.000Z", history: [{ at: "2029-12-01T10:00:00.000Z", change: "Rescheduled", scheduledAt: "2030-01-10T13:30:00.000Z" }] }],
  failures: [{ key: "invitation:i1", kind: "invitation", interviewId: "i1", candidateId: "eve", name: "Eve Fictional", reason: "The recipient's mail server rejected the address" }],
  availability: [{ date: "2030-01-14", times: ["7:00 PM", "7:25 PM"] }],
  blockedDates: settings.blockedDates,
  counts: { eligible: 2, shortlisted: 4, waiting: 2, scheduled: 1, failed: 1 },
});

const install = async (page, state, role = "HR") => {
  page.on("pageerror", (error) => state.errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(message.text())) state.errors.push(message.text()); });
  await page.addInitScript((value) => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: value }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  }, role);
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    const at = url.pathname.replace(/^\/api/, "");
    if (method !== "GET") state.writes.push({ method, path: at, body });
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (at === "/recruitment/status") return json({ firebase: true, database: "Firestore", email: false, collections: [] });
    if (at === "/recruitment/interviews/auto-schedule/settings") {
      // Like the server, every saved link comes back with an id of its own.
      if (method === "PUT") state.settings = settingsOf({ ...body, links: body.links.map((link, index) => ({ ...link, id: link.id || `saved-${index}`, problem: "" })), configured: true });
      return json(state.settings);
    }
    if (at === "/recruitment/interviews/auto-schedule/overview") return json(overviewOf(state.settings));
    if (at === "/recruitment/interviews/auto-schedule/run") return json({ created: 2, results: [{ candidateId: "ann", applicationId: "app-ann", name: "Ann Fictional", created: true, scheduledAt: "2030-01-14T13:30:00.000Z", meetingLinkNumber: 1, invitation: { status: "Simulated" } }] });
    if (at === "/recruitment/interviews/auto-schedule/approve") return json(body.slots.map((slot) => ({ ...slot, name: slot.applicationId, created: true, scheduledAt: "2030-01-14T14:30:00.000Z", meetingLinkNumber: 1, invitation: { status: "Simulated" } })));
    if (at === "/recruitment/interviews/auto-schedule/release") return json({});
    if (/auto-reschedule$/.test(at)) return json({ invitation: { status: "Simulated" } });
    if (/auto-invitation$/.test(at)) return json({ status: "Simulated" });
    if (at === "/recruitment/data/recruitmentInterviews/i1") return json({});
    return json([]);
  });
};
const fresh = (settings) => ({ errors: [], writes: [], settings: settingsOf(settings) });
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const VIEWPORTS = [["desktop", { width: 1366, height: 900 }], ["tablet", { width: 820, height: 1180 }], ["phone", { width: 390, height: 844 }]];
const SCHEDULE = "/recruitment/schedule-manage/schedule-interview";

for (const [label, viewport] of VIEWPORTS) {
  test(`dashboard: automatic mode needs no selection; the settings button opens the settings (${label})`, async ({ page }, testInfo) => {
    test.setTimeout(120000);
    const state = fresh();
    await page.setViewportSize(viewport);
    await install(page, state);
    await page.goto(SCHEDULE);
    await expect(page.getByTestId("schedule-mode")).toContainText("Automatic mode", { timeout: 20000 });
    await expect(page.getByTestId("schedule-mode")).toContainText("7:00 PM – 9:00 PM, Sri Lanka time · 15 minute interviews, 10 minutes apart");
    await expect(page.getByTestId("eligibility-row")).toHaveCount(2);
    await expect(page.getByTestId("waiting-reason")).toHaveCount(3);
    await expect(page.getByTestId("eligibility-row").first()).toContainText("HR review pending");
    await expect(page.getByRole("link", { name: "HR Review", exact: true }).first()).toHaveAttribute("href", "/recruitment/candidates/cal#hr-review");
    await expect(page.getByTestId("proposed-slot")).toHaveCount(2);
    await expect(page.getByTestId("proposed-slot").getByRole("checkbox")).toHaveCount(0);
    await expect(page.getByTestId("proposed-slot").nth(1)).toContainText("Link 2");
    await expect(page.getByTestId("availability")).toContainText("7:25 PM");
    await expect(page.getByTestId("blocked-dates")).toContainText("Holiday");
    await expect(page.getByTestId("failure-row")).toContainText("rejected the address");
    await expect(page.getByTestId("upcoming-interview")).toContainText("Invitation: Failed");
    await page.screenshot({ path: testInfo.outputPath("dashboard.png") });
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    await page.getByRole("button", { name: "Run scheduling now" }).click();
    await answer(page, "dismiss");
    expect(state.writes).toEqual([]);
    await page.getByRole("button", { name: "Run scheduling now" }).click();
    const question = await answer(page, "accept");
    await expect(page.getByTestId("auto-results")).toContainText("Link 1");
    expect(question).toContain("no email is sent");

    const button = page.getByTestId("scheduling-settings-button");
    await expect(button).toHaveText("Interview Scheduling Settings");
    const look = await button.evaluate((node) => ({ background: getComputedStyle(node).backgroundColor, height: node.getBoundingClientRect().height, right: node.getBoundingClientRect().right }));
    expect(look.background).not.toBe("rgba(0, 0, 0, 0)");
    expect(look.height).toBeGreaterThanOrEqual(32);
    expect(look.right).toBeLessThanOrEqual(viewport.width);
    await button.click();
    await expect(page).toHaveURL(/\/settings\/interview-scheduling$/);
    await expect(page.getByLabel("Meeting link 5")).toHaveValue(LINKS[4]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    expect(state.errors).toEqual([]);
  });

  test(`settings: every rule and each call link can be added, edited, disabled and deleted (${label})`, async ({ page }) => {
    test.setTimeout(120000);
    const state = fresh({ links: [], autoPlatform: "", configured: false, blockedDates: [] });
    await page.setViewportSize(viewport);
    await install(page, state);
    await page.goto("/settings/interview-scheduling");
    await expect(page.getByRole("radio", { name: "Automatic mode" })).toBeChecked({ timeout: 20000 });
    await expect(page.getByLabel("Start time")).toHaveValue("19:00");
    await expect(page.getByLabel("End time")).toHaveValue("21:00");
    await expect(page.getByLabel("Time zone")).toHaveValue("Asia/Colombo");
    await expect(page.getByLabel("Interview duration")).toHaveValue("15");
    await expect(page.getByLabel("Gap between interviews")).toHaveValue("10");
    await expect(page.getByLabel("Maximum candidates per day")).toHaveValue("5");
    for (const day of ["Monday", "Saturday"]) await expect(page.getByLabel(day)).toBeChecked();
    await expect(page.getByLabel("Platform for automatic bookings")).toHaveValue("Zoom");
    await expect(page.getByTestId("meeting-link")).toHaveCount(0);

    const add = async (name, url) => {
      await page.getByRole("button", { name }).click();
      const number = await page.getByTestId("meeting-link").count();
      await page.getByLabel(`Meeting link ${number}`).fill(url);
    };
    await add("Add Zoom link", "https://zoom.us/j/1111111111");
    await add("Add Zoom link", "https://zoom.us/j/2222222222");
    await add("Add WhatsApp link", "https://call.whatsapp.com/voice/fictional-one");
    await add("Add custom link", LINKS[0]);
    await page.getByLabel("Link 1 label").fill("Panel room A");
    await expect(page.getByLabel("Link 3 platform")).toHaveValue("WhatsApp Call");
    await page.getByLabel("Link 2 enabled").uncheck();
    await page.getByLabel("Gap between interviews").fill("15");
    await page.getByLabel("End time").fill("20:30");
    await page.getByLabel("Date", { exact: true }).fill("2030-01-14");
    await page.getByLabel("Reason (optional)").fill("Holiday");
    await page.getByRole("button", { name: "Add date" }).click();

    const save = page.getByRole("button", { name: "Save scheduling settings" });
    // A link must fit its platform and be a complete https address.
    await page.getByLabel("Meeting link 3").fill("https://zoom.us/j/3333333333");
    await save.click();
    await expect(page.getByRole("alert")).toContainText("Link 3:");
    await page.getByLabel("Meeting link 3").fill("http://not-secure.example.test");
    await save.click();
    await expect(page.getByRole("alert")).toContainText("start with https://");
    await page.getByLabel("Meeting link 3").fill("https://call.whatsapp.com/voice/fictional-one");
    // The platform used for automatic bookings needs an enabled link.
    await page.getByLabel("Link 1 enabled").uncheck();
    await save.click();
    await expect(page.getByRole("alert")).toContainText("at least one Zoom link");
    await page.getByLabel("Link 1 enabled").check();
    expect(state.writes).toEqual([]);

    // Deleting a filled link asks first.
    await page.getByRole("button", { name: "Delete link 4" }).click();
    await answer(page, "dismiss");
    await expect(page.getByTestId("meeting-link")).toHaveCount(4);
    await page.getByRole("button", { name: "Delete link 4" }).click();
    await answer(page, "accept");
    await expect(page.getByTestId("meeting-link")).toHaveCount(3);

    // Automatic mode with real email asks once more.
    await save.click();
    await answer(page, "dismiss");
    expect(state.writes).toEqual([]);
    await page.getByRole("radio", { name: "Review mode" }).check();
    await save.click();
    await expect.poll(() => state.writes[0]?.body).toMatchObject({
      mode: "review", gapMinutes: 15, windowEnd: "20:30", autoPlatform: "Zoom", blockedDates: [{ date: "2030-01-14", reason: "Holiday" }],
      links: [
        { platform: "Zoom", label: "Panel room A", url: "https://zoom.us/j/1111111111", enabled: true },
        { platform: "Zoom", url: "https://zoom.us/j/2222222222", enabled: false },
        { platform: "WhatsApp Call", url: "https://call.whatsapp.com/voice/fictional-one", enabled: true },
      ],
    });
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    expect(state.errors).toEqual([]);
  });
}

test("review mode: adjust and approve proposals; reschedule, cancel, retry and schedule again", async ({ page }) => {
  test.setTimeout(120000);
  const state = fresh({ mode: "review" });
  await install(page, state);
  await page.goto(SCHEDULE);
  await expect(page.getByTestId("schedule-mode")).toContainText("Review mode", { timeout: 20000 });
  await expect(page.getByRole("button", { name: "Run scheduling now" })).toHaveCount(0);
  await page.getByLabel("Include Ben Fictional").uncheck();
  await page.getByLabel("Time for Ann Fictional").fill("20:00");
  await page.getByRole("button", { name: "Approve 1 interview" }).click();
  await answer(page, "accept");
  await expect.poll(() => state.writes[0]?.body).toEqual({ slots: [{ applicationId: "app-ann", date: "2030-01-14", time: "20:00" }] });

  const yes = async (name, path) => {
    await page.getByRole("button", { name }).click();
    await answer(page, "accept");
    await expect.poll(() => state.writes.some((write) => write.path === path), { message: String(name) }).toBe(true);
    await expect(page.getByRole("button", { name })).toBeEnabled();
  };
  await yes("Reschedule Eve Fictional", "/recruitment/interviews/i1/auto-reschedule");
  await yes("Retry invitation for Eve Fictional", "/recruitment/interviews/i1/auto-invitation");
  await yes("Cancel interview of Eve Fictional", "/recruitment/data/recruitmentInterviews/i1");
  await yes("Schedule Dee Fictional again", "/recruitment/interviews/auto-schedule/release");
  await page.getByText("Earlier schedule (1)").click();
  await expect(page.getByTestId("upcoming-interview")).toContainText("Rescheduled");
  expect(state.writes.find((write) => write.path.endsWith("/i1") && write.method === "PATCH").body).toEqual({ status: "Cancelled" });
  expect(state.errors).toEqual([]);
});

test("someone without the HR role cannot reach scheduling or its settings", async ({ page }) => {
  const state = fresh();
  await install(page, state, "Employee");
  for (const path of [SCHEDULE, "/settings/interview-scheduling"]) {
    await page.goto(path);
    await expect(page.getByTestId("scheduling-settings-button")).toHaveCount(0);
    await expect(page).not.toHaveURL(new RegExp(`${path}$`), { timeout: 20000 });
  }
  expect(state.writes).toEqual([]);
});
