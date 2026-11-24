import { test, expect } from "@playwright/test";

// The once-a-day reminder to prepare the interview call links, against a fake API that keeps one
// "already shown" mark per Sri Lanka date, like the server does.

const TEXT = "Please check your Interview Scheduling Settings and add or verify today's Zoom and WhatsApp interview call links before starting automatic interview scheduling.";
const colomboDate = (time) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(time);

const install = async (page, state) => {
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
    const at = url.pathname.replace(/^\/api/, "");
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (at === "/recruitment/interviews/auto-schedule/daily-reminder") {
      const today = colomboDate(state.now);
      state.calls.push(`${request.method()} ${today}`);
      if (request.method() === "POST") {
        const first = !state.shown.has(today);
        state.shown.add(today);
        return json({ first });
      }
      return json({ show: !state.shown.has(today), ...state.links });
    }
    if (at === "/recruitment/status") return json({ firebase: true, database: "Firestore", email: false, collections: [] });
    return json([]);
  });
};
const NO_LINKS = { ready: false, autoPlatform: "", counts: { Zoom: 0, "WhatsApp Call": 0, "Custom Call Link": 0 } };
const SOME_LINKS = { ready: true, autoPlatform: "Zoom", counts: { Zoom: 2, "WhatsApp Call": 1, "Custom Call Link": 0 } };
const fresh = (links, now) => ({ errors: [], calls: [], shown: new Set(), links, now: new Date(now) });

// 23:30 in Sri Lanka on 1 March 2027, which is 18:00 UTC.
const EVENING = "2027-03-01T18:00:00.000Z";

test("shown on the first visit of the day only, and again the next Sri Lanka day", async ({ page }) => {
  const state = fresh(NO_LINKS, EVENING);
  await page.clock.setFixedTime(state.now);
  await install(page, state);
  await page.goto("/dashboard");
  const card = page.getByTestId("daily-link-reminder");
  await expect(card).toContainText(TEXT, { timeout: 20000 });
  await expect(card).toContainText("No links are saved yet.");

  // Moving between pages keeps the card and asks the server nothing more.
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await expect(card).toHaveCount(1);
  await card.getByRole("button", { name: "Dismiss reminder" }).click();
  await expect(card).toHaveCount(0);
  expect(state.calls).toEqual(["GET 2027-03-01", "POST 2027-03-01"]);

  // Opening the app again the same day shows nothing.
  await page.reload();
  await expect.poll(() => state.calls.length).toBe(3);
  await expect(card).toHaveCount(0);

  // Half an hour later it is 2 March in Sri Lanka (still 1 March in UTC).
  state.now = new Date("2027-03-01T18:40:00.000Z");
  await page.clock.setFixedTime(state.now);
  await page.reload();
  await expect(card).toContainText(TEXT, { timeout: 20000 });
  expect(state.calls.slice(3)).toEqual(["GET 2027-03-02", "POST 2027-03-02"]);
  expect(state.errors).toEqual([]);
});

test("says how many links there are and opens Interview Scheduling Settings", async ({ page }) => {
  const state = fresh(SOME_LINKS, EVENING);
  await page.clock.setFixedTime(state.now);
  await install(page, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard");
  const card = page.getByTestId("daily-link-reminder");
  await expect(card).toContainText("Zoom: 2 · WhatsApp Call: 1 · Custom Call Link: none", { timeout: 20000 });
  await expect(card).not.toContainText("No links are saved yet.");
  const box = await card.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await card.getByRole("link", { name: "Open Interview Scheduling Settings" }).click();
  await expect(page).toHaveURL(/\/settings\/interview-scheduling$/);
  await expect(card).toHaveCount(0);
});

test("someone without access to settings is not shown it, and nothing is marked", async ({ page }) => {
  const state = fresh(NO_LINKS, EVENING);
  await page.clock.setFixedTime(state.now);
  await install(page, state);
  await page.route("**/api/recruitment/interviews/auto-schedule/daily-reminder", (route) => {
    state.calls.push(`${route.request().method()} refused`);
    return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ success: false, code: "PERMISSION_REQUIRED" }) });
  });
  await page.goto("/dashboard");
  await expect.poll(() => state.calls).toEqual(["GET refused"]);
  await expect(page.getByTestId("daily-link-reminder")).toHaveCount(0);
  expect(state.errors).toEqual([]);
});
