import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

const hourInNewYork = (iso) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" }).format(new Date(iso)));

// All Interviews against a stateful fake API inside this test (nothing is sent). Reminder
// behaviour itself is covered by reminders.spec.js and the server tests.

const freshState = () => ({
  calls: [],
  interviews: [
    { id: "i1", title: "Interview: Ann", candidateId: "ann", jobId: "dev", scheduledAt: "2030-01-15T05:00:00.000Z", durationMinutes: 45, status: "Scheduled", mode: "Online", location: "https://meet.example.test/a", invitation: { status: "Sent", at: "2029-12-01T05:00:00.000Z", scheduledAtSent: "2030-01-15T05:00:00.000Z" } },
    { id: "i2", title: "Interview: Ben", candidateId: "ben", jobId: "dev", scheduledAt: "2030-01-16T05:00:00.000Z", durationMinutes: 30, status: "Rescheduled", mode: "Phone", location: "+94 11 000 0000", invitation: { status: "Sent", at: "2029-12-01T05:00:00.000Z", scheduledAtSent: "2030-01-10T05:00:00.000Z" } },
    { id: "i3", title: "Interview: Cal", candidateId: "cal", jobId: "design", scheduledAt: "2030-01-12T05:00:00.000Z", status: "Scheduled", mode: "In person", location: "12 Main St", invitation: { status: "Failed", reason: "The recipient's mail server rejected the address; it may not exist or may be mistyped (SMTP 550 5.1.1)" } },
    { id: "i4", title: "Interview: Dee", candidateId: "dee", jobId: "dev", scheduledAt: "2026-01-10T05:00:00.000Z", status: "Completed", mode: "Online", location: "https://meet.example.test/d" },
    { id: "i5", title: "Interview: Eve", candidateId: "eve", jobId: "dev", scheduledAt: "2030-02-01T05:00:00.000Z", status: "Cancelled", mode: "Online", location: "x" },
  ],
  candidates: ["ann", "ben", "cal", "dee", "eve"].map((id) => ({ id, name: `${id[0].toUpperCase()}${id.slice(1)} Person`, email: `${id}@example.test` })),
  jobs: [{ id: "dev", title: "Software Developer", status: "Open" }, { id: "design", title: "Graphic Designer", status: "Open" }],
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
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ success: status < 400, data }) });
    const path = url.pathname.replace(/^\/api\/recruitment/, "");
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    state.calls.push({ method, path, body });
    if (path === "/status") return json({ firebase: true, database: "Firestore", groq: false, email: true, ghl: false, collections: [] });
    if (path === "/data/recruitmentInterviews" && method === "GET") return json(state.interviews);
    const patch = path.match(/^\/data\/recruitmentInterviews\/([^/]+)$/);
    if (patch && method === "PATCH") {
      const index = state.interviews.findIndex((row) => row.id === patch[1]);
      state.interviews[index] = { ...state.interviews[index], ...body };
      return json(state.interviews[index]);
    }
    if (path === "/data/recruitmentCandidates") return json(state.candidates);
    if (path === "/data/recruitmentJobs") return json(state.jobs);
    if (/^\/interviews\/[^/]+\/invitation$/.test(path)) return json({ status: "Sent" });
    if (path === "/reminders") return json([]);
    if (url.pathname.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    return json([]);
  });
};

test.describe("all interviews (desktop)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("rows show candidate, job, date, time, duration, mode and both statuses; filters use real data", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/schedule-manage/all-interviews");
    const rows = page.getByTestId("interview-card");
    await expect(rows).toHaveCount(5, { timeout: 20000 });
    await expect(rows.first()).toContainText("Cal Person");
    await expect(rows.first()).toContainText("Graphic Designer");
    await expect(rows.first()).toContainText("Invitation failed");
    await expect(rows.first().getByTestId("interview-warning")).toContainText("SMTP 550 5.1.1");
    const ann = rows.filter({ hasText: "Ann Person" });
    await expect(ann).toContainText("45 min · Online");
    await expect(ann).toContainText("Scheduled");

    const show = page.getByLabel("Show");
    await expect(show.locator("option")).toHaveText(["All interviews (5)", "Upcoming (3)", "Scheduled (3)", "Completed (1)", "Cancelled (1)", "No-show (0)", "Needs an outcome (0)", "Invitation failed or not sent (1)", "Outdated invitation (1)"]);
    await show.selectOption("invitation-outdated");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Ben Person");
    await expect(rows.first().getByTestId("interview-warning")).toContainText("the candidate has the old details");
    await rows.first().getByRole("button", { name: "More actions" }).click();
    await expect(rows.first().getByRole("button", { name: "Resend updated invitation" })).toBeVisible();
    await expect(page).toHaveURL(/filter=invitation-outdated/);

    await show.selectOption("invitation-failed");
    await expect(rows).toHaveCount(1);
    await show.selectOption("no-show");
    await expect(page.getByTestId("interviews-empty")).toContainText("No interviews match");
    await show.selectOption("completed");
    await expect(rows).toHaveCount(1);
    await rows.first().getByRole("button", { name: "More actions" }).click(); // the menu keeps only Reminders
    await expect(rows.first().getByRole("button", { name: "Reminders" })).toBeVisible();
    await expect(rows.first().getByRole("button", { name: "Edit / Reschedule" })).toHaveCount(0);
    await expect(rows.first().getByRole("button", { name: "Cancel interview" })).toHaveCount(0);
    await expect(rows.first().getByRole("button", { name: /invitation/i })).toHaveCount(0);

    await show.selectOption("all");
    await expect(rows).toHaveCount(5);
    await page.getByLabel("Sort").selectOption("newest");
    await expect(rows.first()).toContainText("Eve Person");
    await expect(page).toHaveURL(/sort=newest/);
    await page.getByLabel("Sort").selectOption("upcoming");
    await expect(page).not.toHaveURL(/sort=/);
    await page.getByPlaceholder("Search candidate, job or title").fill("designer");
    await page.getByPlaceholder("Search candidate, job or title").press("Enter");
    await expect(rows).toHaveCount(1);
    await expect(page).toHaveURL(/q=designer/);
    await page.getByPlaceholder("Search candidate, job or title").fill("nobody");
    await page.getByPlaceholder("Search candidate, job or title").press("Enter");
    await expect(page.getByTestId("interviews-empty")).toContainText("No interviews match");
  });

  test("cancel, reschedule and view, each with the right confirmation", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/schedule-manage/all-interviews");
    const ann = page.getByTestId("interview-card").filter({ hasText: "Ann Person" });
    await ann.getByRole("button", { name: "View", exact: true }).click({ timeout: 20000 });
    await expect(ann.getByTestId("interview-details")).toContainText("https://meet.example.test/a");

    // Actions other than View live in each card's More menu.
    const choose = async (name) => { await ann.getByRole("button", { name: "More actions" }).click(); await ann.getByRole("button", { name, exact: true }).click(); };
    let prompt = "";
    await choose("Cancel interview");
    prompt = await answer(page, "dismiss");
    await expect.poll(() => prompt).toContain("Its pending reminders will be cancelled");
    expect(prompt).toContain("The candidate is not emailed automatically");
    expect(state.calls.some((call) => call.method === "PATCH")).toBe(false);

    await choose("Edit / Reschedule");
    await ann.getByLabel("Interview date and time").fill("2030-01-20T11:00");
    await ann.getByLabel("Duration in minutes").fill("60");
    await ann.getByRole("button", { name: "Save changes" }).click();
    prompt = await answer(page, "accept");
    await expect.poll(() => prompt).toContain("A sent invitation becomes outdated");
    await expect.poll(() => state.calls.find((call) => call.method === "PATCH")?.body).toMatchObject({ durationMinutes: 60, mode: "Online", location: "https://meet.example.test/a" });
    const body = state.calls.find((call) => call.method === "PATCH").body;
    expect(hourInNewYork(body.scheduledAt)).toBe(11); // the user's default zone

    await choose("Edit / Reschedule");
    await ann.getByLabel("Interview date and time").fill("2020-01-20T11:00");
    await ann.getByRole("button", { name: "Save changes" }).click();
    await expect(ann.getByRole("alert")).toContainText("The new interview time is in the past.");
  });
});

test.describe("all interviews (mobile)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the list fits a phone screen", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/schedule-manage/all-interviews");
    await expect(page.getByTestId("interview-card")).toHaveCount(5, { timeout: 20000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
