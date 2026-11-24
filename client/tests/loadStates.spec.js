import { test, expect } from "@playwright/test";

// Slow, failing and empty loads on the HRMS screens, against a fake API. All data is fictional.
// A screen never shows 0 or "nothing here" for data it has not loaded, and a failed load can be
// asked for again from the page.
const ME = { id: "pw-hr", name: "Test HR", role: "HR" };
const EMPLOYEE = { id: "e1", name: "Ann Fictional", email: "ann@example.test", role: "Employee", department: "SEO", status: "Active", createdAt: "2020-01-01T00:00:00Z" };
const OPTIONS = { departments: ["SEO"], roles: ["HR", "Employee"], statuses: ["Active"], countries: [], banksByCountry: {} };
const SCHEDULING = { mode: "review", workDays: [1, 2, 3, 4, 5], windowStart: "09:00", windowEnd: "17:00", timeZone: "Asia/Colombo", durationMinutes: 30, gapMinutes: 10, dailyCapacity: 8, blockedDates: [], instructions: "", testEmails: true, autoPlatform: "Zoom", links: [] };

// What the server answers once it works; `empty` answers with nothing in the right shape.
const answer = (at, empty) => {
  if (at === "/users/all") return { users: empty ? [] : [EMPLOYEE], total: empty ? 0 : 1 };
  if (at === "/users/options") return OPTIONS;
  if (at === "/users/e1") return EMPLOYEE;
  if (at === "/recruitment/status") return { firebase: true, database: "Firestore", email: false, collections: [] };
  if (at === "/recruitment/interviews/auto-schedule/settings") return SCHEDULING;
  if (at === "/recruitment/automation/settings") return { hrContact: "", recruiterPhone: "" };
  if (at === "/recruitment/communication/status") return {};
  if (at === "/templates/settings") return { company: { name: "Example Company" } };
  if (at === "/departments") return { departments: [], jobs: [], totalJobs: 0, unassignedJobs: [], unlisted: [] };
  if (at === "/recruitment/assessments") return { rows: [], questionnaires: [], departments: [], positions: [], official: [], proposed: [], options: { results: [], stages: [] }, settings: { enabled: false, linkValidDays: 7, emailSection: "" } };
  return [];
};

const install = async (page, state) => {
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.addInitScript((me) => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify(me));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  }, ME);
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.resourceType() === "eventsource") return route.abort();
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const at = url.pathname.replace(/^\/api/, "").replace(/\/$/, "");
    const send = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    if (at === "/auth/me") return send({ user: ME });
    if (at.endsWith("daily-reminder")) return send({ show: false });
    if (state.mode === "slow") return undefined; // never answers
    if (state.mode === "fail") return send("The test server is down.", 500);
    return send(answer(at, state.mode === "empty"));
  });
};
const fresh = (mode) => ({ mode, errors: [] });

test.use({ viewport: { width: 1366, height: 900 } });

const RETRY_PAGES = ["/dashboard", "/employees", "/employees/e1", "/employees/e1/edit", "/attendance", "/leave", "/salary", "/expenses", "/notifications", "/templates", "/profile",
  "/settings/automation", "/settings/interview-scheduling", "/settings/integrations"];

for (const path of RETRY_PAGES) {
  test(`${path}: a failed load can be tried again from the page`, async ({ page }) => {
    const state = fresh("fail");
    if (path === "/profile") await page.route("**/api/users/pw-hr", (route) => (state.mode === "fail"
      ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ success: false, message: "The test server is down." }) })
      : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: { ...EMPLOYEE, ...ME } }) })));
    await install(page, state);
    await page.goto(path);
    const errors = page.getByTestId("load-error");
    await expect(errors.first()).toBeVisible({ timeout: 30000 });
    await page.screenshot({ path: `test-results/load-states/failed${path.replaceAll("/", "_")}.png` });
    state.mode = "ok";
    // A page with separate parts (Templates) has one button for each; one click may clear several.
    for (let left = await errors.count(); left > 0; left = await errors.count()) {
      await errors.first().getByRole("button", { name: "Try again" }).click();
      await expect.poll(() => errors.count()).toBeLessThan(left);
    }
  });
}

const dashboardTile = (page, label) => page.locator("a", { hasText: label });

test("the Dashboard shows no zeros for figures that did not load, then shows them", async ({ page }) => {
  const state = fresh("fail");
  await install(page, state);
  await page.goto("/dashboard");
  await expect(page.getByTestId("load-error").first()).toBeVisible({ timeout: 30000 });
  await expect(dashboardTile(page, "Total headcount")).toContainText("—");
  await expect(page.getByText("No employees yet")).toHaveCount(0);
  await expect(page.getByText("No leave requests yet")).toHaveCount(0);
  await expect(page.getByText("Recruitment figures could not be loaded.")).toBeVisible();
  await expect(page.getByText("until the authenticated Firebase recruitment service is configured")).toHaveCount(0);
  state.mode = "ok";
  await page.getByTestId("load-error").first().getByRole("button", { name: "Try again" }).click();
  await expect(dashboardTile(page, "Total headcount")).toContainText("1");
  await expect(page.getByTestId("load-error")).toHaveCount(0);
});

test("Leave says it is loading, not that there is nothing, and admits a failed load", async ({ page }) => {
  const state = fresh("slow");
  await install(page, state);
  await page.goto("/leave");
  await expect(page.getByText("Loading leave requests...")).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("No leave requests to review.")).toHaveCount(0);
  await expect(page.getByText("Pending requests").locator("..")).toContainText("…");
  await page.screenshot({ path: "test-results/load-states/loading_leave.png" });
  state.mode = "fail";
  await page.reload();
  await expect(page.getByText("Leave requests could not be loaded.")).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("Pending requests").locator("..")).toContainText("—");
  await page.getByRole("button", { name: "Team calendar" }).click();
  await expect(page.getByText("The calendar could not be loaded.")).toBeVisible();
  await expect(page.getByText("No scheduling conflicts detected.")).toHaveCount(0);
});

test("Expenses shows no LKR 0.00 before or without the data", async ({ page }) => {
  const state = fresh("slow");
  await install(page, state);
  await page.goto("/expenses");
  await expect(page.getByText("Net balance", { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("0 income entries")).toHaveCount(0);
  state.mode = "fail";
  await page.reload();
  await expect(page.getByText("Income could not be loaded.")).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("No income yet")).toHaveCount(0);
});

test("Salary Terms shows that the employee list is loading", async ({ page }) => {
  await install(page, fresh("slow"));
  await page.goto("/salary");
  await expect(page.getByText("Loading employees...")).toBeVisible({ timeout: 30000 });
});

test("the monthly attendance view does not count Leave Days from records that did not load", async ({ page }) => {
  const state = fresh("ok");
  await install(page, state);
  await page.route("**/api/attendance/", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ success: false, message: "The test server is down." }) }));
  await page.addInitScript(() => {
    sessionStorage.setItem("view:attendance.section", JSON.stringify("monthly"));
    sessionStorage.setItem("view:attendance.employee", JSON.stringify("e1"));
  });
  await page.goto("/attendance");
  await expect(page.getByTestId("load-error")).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole("tab", { name: /Monthly/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Leave Days")).toHaveCount(0);
});

// A successful load with nothing in it shows the empty message, with no error.
const EMPTY_PAGES = [
  ["/dashboard", "No leave requests yet"],
  ["/leave", "No leave requests to review."],
  ["/expenses", "No income yet"],
  ["/notifications", "No notifications match these filters."],
  ["/templates", "No employees match your search."],
  ["/employees", "No employees match your search or filters."],
  ["/settings/departments", "0 departments"],
  ["/recruitment/assessments", "Assessments"],
];
for (const [path, text] of EMPTY_PAGES) {
  test(`${path}: nothing to show is said plainly, without an error`, async ({ page }) => {
    const state = fresh("empty");
    await install(page, state);
    await page.goto(path);
    await expect(page.getByText(text).first()).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId("load-error")).toHaveCount(0);
    expect(state.errors).toEqual([]);
  });
}

// The Recruitment pages have their own "Retry loading"; this is the list inside one of them.
test("Assessments: its own list can be tried again", async ({ page }) => {
  let working = false;
  await install(page, fresh("empty"));
  await page.route(/\/api\/recruitment\/assessments\/?$/, (route) => route.fulfill(working
    ? { status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: answer("/recruitment/assessments", true) }) }
    : { status: 500, contentType: "application/json", body: JSON.stringify({ success: false, message: "The test server is down." }) }));
  await page.goto("/recruitment/assessments");
  await expect(page.getByTestId("load-error")).toBeVisible({ timeout: 30000 });
  working = true;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("load-error")).toHaveCount(0);
});
