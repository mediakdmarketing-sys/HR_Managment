import { test, expect } from "@playwright/test";

// Interview platform (Zoom, WhatsApp Call, Custom Call Link) in the scheduler and in All Interviews.
// Every API call is answered by a fake inside this test; nothing is sent.

const freshState = () => ({
  calls: [],
  eligible: [{ candidateId: "ann", name: "Ann Able", email: "ann@example.test", status: "New", upcomingInterviews: 0, applications: [{ applicationId: "app-ann", jobId: "dev", jobTitle: "Software Developer", status: "New" }] }],
  interviews: [
    { id: "i1", title: "Interview: Ann", candidateId: "ann", jobId: "dev", scheduledAt: "2030-01-15T05:00:00.000Z", durationMinutes: 45, status: "Scheduled", mode: "Online", platform: "WhatsApp Call", location: "https://call.whatsapp.com/video/AbC123" },
    { id: "i2", title: "Interview: Ben", candidateId: "ben", jobId: "dev", scheduledAt: "2030-01-16T05:00:00.000Z", durationMinutes: 30, status: "Scheduled", mode: "Online", location: "https://us02web.zoom.us/j/555" },
    { id: "i3", title: "Interview: Cal", candidateId: "cal", jobId: "dev", scheduledAt: "2030-01-17T05:00:00.000Z", durationMinutes: 30, status: "Scheduled", mode: "Online", location: "https://meet.example.test/old" },
  ],
  candidates: ["ann", "ben", "cal"].map((id) => ({ id, name: `${id[0].toUpperCase()}${id.slice(1)} Person`, email: `${id}@example.test` })),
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
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    const path = url.pathname.replace(/^\/api\/recruitment/, "");
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    state.calls.push({ method, path, body });
    if (path === "/status") return json({ firebase: true, database: "Firestore", groq: false, email: true, ghl: false, collections: [], timezone: "Asia/Colombo" });
    if (path === "/interviews/eligible-candidates") return json(state.eligible);
    if (path === "/interviews" && method === "POST") return json(body.candidates.map((entry) => ({ candidateId: entry.candidateId, applicationId: entry.applicationId, created: true, interviewId: `new-${entry.candidateId}` })));
    if (path === "/data/recruitmentInterviews" && method === "GET") return json(state.interviews);
    const patch = path.match(/^\/data\/recruitmentInterviews\/([^/]+)$/);
    if (patch && method === "PATCH") {
      const index = state.interviews.findIndex((row) => row.id === patch[1]);
      state.interviews[index] = { ...state.interviews[index], ...body };
      return json(state.interviews[index]);
    }
    if (path === "/data/recruitmentCandidates") return json(state.candidates);
    if (path === "/data/recruitmentJobs") return json([{ id: "dev", title: "Software Developer", status: "Open" }]);
    if (path === "/templates" && method === "GET") return json([]);
    if (path === "/reminders") return json([]);
    if (url.pathname.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    return json([]);
  });
};

const open = async (page, state) => {
  await install(page, state);
  await page.goto("/recruitment/schedule-manage/schedule-interview");
  await page.getByRole("button", { name: "Choose a time" }).click({ timeout: 20000 });
  await expect(page.getByTestId("eligible-candidate")).toHaveCount(1, { timeout: 20000 });
  await page.getByLabel("Select Ann Able").check();
  await page.getByLabel("Email an invitation to each candidate").uncheck();
  await page.getByLabel("Date", { exact: true }).fill("2030-01-15");
  await page.getByLabel("Time", { exact: true }).fill("10:30");
};
const submit = (page) => page.getByRole("button", { name: "Schedule 1 interview" }).click();
const scheduled = (state) => state.calls.filter((call) => call.path === "/interviews" && call.method === "POST");

test.describe("scheduler", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("Online interviews default to Zoom and offer all three platforms; the link label follows the choice", async ({ page }) => {
    const state = freshState();
    await open(page, state);
    const platform = page.getByLabel("Interview platform");
    await expect(platform).toHaveValue("Zoom");
    await expect(platform.locator("option")).toHaveText(["Zoom", "WhatsApp Call", "Custom Call Link"]);
    await expect(page.getByLabel("Zoom meeting link", { exact: true })).toBeVisible();
    await platform.selectOption("WhatsApp Call");
    await expect(page.getByLabel("WhatsApp call link", { exact: true })).toBeVisible();
    await platform.selectOption("Custom Call Link");
    await expect(page.getByLabel("Call link", { exact: true })).toBeVisible();
  });

  test("Zoom: a Zoom link is saved with the platform; a link from another service is refused with a message", async ({ page }) => {
    const state = freshState();
    await open(page, state);
    await page.getByLabel("Zoom meeting link", { exact: true }).fill("https://meet.example.test/not-zoom");
    await submit(page);
    await expect(page.getByRole("alert")).toContainText("A Zoom link must be on zoom.us");
    expect(scheduled(state)).toHaveLength(0);
    await page.getByLabel("Zoom meeting link", { exact: true }).fill("https://us02web.zoom.us/j/123456789");
    await submit(page);
    await expect(page.getByTestId("schedule-results")).toBeVisible();
    expect(scheduled(state)[0].body).toMatchObject({ mode: "Online", platform: "Zoom", location: "https://us02web.zoom.us/j/123456789" });
  });

  test("WhatsApp Call: only WhatsApp links are accepted and the platform is sent with the link", async ({ page }) => {
    const state = freshState();
    await open(page, state);
    await page.getByLabel("Interview platform").selectOption("WhatsApp Call");
    await page.getByLabel("WhatsApp call link", { exact: true }).fill("https://zoom.us/j/1");
    await submit(page);
    await expect(page.getByRole("alert")).toContainText("A WhatsApp Call link must be on call.whatsapp.com or wa.me");
    await page.getByLabel("WhatsApp call link", { exact: true }).fill("https://call.whatsapp.com/video/AbCdEf");
    await submit(page);
    await expect(page.getByTestId("schedule-results")).toBeVisible();
    expect(scheduled(state)[0].body).toMatchObject({ platform: "WhatsApp Call", location: "https://call.whatsapp.com/video/AbCdEf" });
  });

  test("Custom Call Link: any https address works; plain http and other schemes are refused", async ({ page }) => {
    const state = freshState();
    await open(page, state);
    await page.getByLabel("Interview platform").selectOption("Custom Call Link");
    for (const bad of ["http://meet.example.test/x", "javascript:alert(1)", "meet.example.test/x", "https://127.0.0.1/x"]) {
      await page.getByLabel("Call link", { exact: true }).fill(bad);
      await submit(page);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    expect(scheduled(state)).toHaveLength(0);
    await page.getByLabel("Call link", { exact: true }).fill("https://meet.example.test/room/abc");
    await submit(page);
    await expect(page.getByTestId("schedule-results")).toBeVisible();
    expect(scheduled(state)[0].body).toMatchObject({ platform: "Custom Call Link", location: "https://meet.example.test/room/abc" });
  });

  test("a saved link of the chosen platform can be picked, and is not carried to another platform", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.route("**/api/recruitment/interviews/auto-schedule/settings", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: { links: [
      { id: "1", platform: "Zoom", label: "Panel room", url: "https://zoom.us/j/111", enabled: true, problem: "" },
      { id: "2", platform: "Zoom", label: "Switched off", url: "https://zoom.us/j/222", enabled: false, problem: "" },
      { id: "3", platform: "WhatsApp Call", label: "HR phone", url: "https://call.whatsapp.com/video/Abc", enabled: true, problem: "" },
    ] } }) }));
    await page.goto("/recruitment/schedule-manage/schedule-interview");
    await page.getByRole("button", { name: "Choose a time" }).click({ timeout: 20000 });
    const saved = page.getByLabel("Use a saved link");
    await expect(saved.locator("option")).toHaveText(["Type a link", "Panel room"]);
    await saved.selectOption("https://zoom.us/j/111");
    await expect(page.getByLabel("Zoom meeting link", { exact: true })).toHaveValue("https://zoom.us/j/111");
    await page.getByLabel("Interview platform").selectOption("WhatsApp Call");
    await expect(page.getByLabel("WhatsApp call link", { exact: true })).toHaveValue("");
    await expect(saved.locator("option")).toHaveText(["Type a link", "HR phone"]);
  });

  test("In person and Phone interviews have no platform", async ({ page }) => {
    const state = freshState();
    await open(page, state);
    await page.getByLabel("Interview platform").waitFor();
    await page.locator("select").filter({ has: page.locator("option", { hasText: "In person" }) }).first().selectOption("In person");
    await expect(page.getByLabel("Interview platform")).toHaveCount(0);
    await page.getByLabel("Address", { exact: true }).fill("12 Main Street, Colombo");
    await submit(page);
    await expect(page.getByTestId("schedule-results")).toBeVisible();
    expect(scheduled(state)[0].body).toMatchObject({ mode: "In person", platform: null, location: "12 Main Street, Colombo" });
  });
});

test.describe("all interviews", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("details show the platform and the link as a safe, working link; older interviews show their link", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/schedule-manage/all-interviews");
    const rows = page.getByTestId("interview-card");
    await expect(rows).toHaveCount(3, { timeout: 20000 });
    await expect(page.getByText("Online · WhatsApp Call")).toBeVisible();
    await expect(page.getByText("Online · Zoom")).toBeVisible();
    const ann = rows.filter({ hasText: "Ann Person" });
    await ann.getByRole("button", { name: "View", exact: true }).click();
    const link = ann.getByTestId("interview-details").getByRole("link", { name: "https://call.whatsapp.com/video/AbC123" });
    await expect(link).toHaveAttribute("href", "https://call.whatsapp.com/video/AbC123");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
    await expect(ann.getByTestId("interview-details")).toContainText("Platform: WhatsApp Call");
    await expect(ann.getByTestId("interview-details")).toContainText("WhatsApp call link:");
  });

  test("editing an interview can change the platform and link; a wrong link is refused before saving", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/schedule-manage/all-interviews");
    const rows = page.getByTestId("interview-card");
    await expect(rows).toHaveCount(3, { timeout: 20000 });
    const ann = rows.filter({ hasText: "Ann Person" });
    await ann.getByRole("button", { name: "More actions" }).click();
    await ann.getByRole("button", { name: "Edit / Reschedule", exact: true }).click();
    const dialog = ann.getByTestId("interview-edit");
    await expect(dialog.getByLabel("Interview platform")).toHaveValue("WhatsApp Call");
    await dialog.getByLabel("Interview platform").selectOption("Zoom");
    await dialog.getByLabel("Zoom meeting link").fill("https://call.whatsapp.com/video/xyz");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog.getByRole("alert")).toContainText("A Zoom link must be on zoom.us");
    expect(state.calls.some((call) => call.method === "PATCH")).toBe(false);
    await dialog.getByLabel("Zoom meeting link").fill("https://zoom.us/j/777");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect.poll(() => state.calls.find((call) => call.method === "PATCH")?.body).toMatchObject({ platform: "Zoom", location: "https://zoom.us/j/777", mode: "Online" });
  });
});
