import { test, expect } from "@playwright/test";

// The user's own time zone across screens, at midnight, month end, year end and the New York
// daylight-saving changes. A fake API stands in for the server and the browser's clock is fixed.
// All data is fictional.
const LK = "Asia/Colombo";
const NY = "America/New_York";

const install = async (page, { zone, now, attendance = [], leaves = [] }) => {
  const state = { writes: [], errors: [] };
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.clock.setFixedTime(new Date(now));
  await page.addInitScript((timeZone) => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR", timeZone }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  }, zone);
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.resourceType() === "eventsource") return route.abort();
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (request.method() !== "GET") state.writes.push(`${request.method()} ${url.pathname}`);
    if (url.pathname === "/api/auth/me") return json({ user: { id: "pw-hr", name: "Test HR", role: "HR", timeZone: zone } });
    if (url.pathname === "/api/users/all") return json({ users: [], total: 0 });
    if (url.pathname === "/api/leaves") return json(leaves);
    if (url.pathname === "/api/attendance" || url.pathname === "/api/attendance/") return json(attendance);
    if (url.pathname === "/api/recruitment/status") return json({ firebase: false });
    return json([]);
  });
  return state;
};

test.use({ viewport: { width: 1366, height: 900 }, timezoneId: "Europe/London" });

// [moment, date and greeting in New York, date and greeting in Sri Lanka]
const BOUNDARIES = [
  ["11:30 PM in New York", "2026-07-01T03:30:00Z", ["Jun 30, 2026", "Good evening"], ["Jul 1, 2026", "Good morning"]],
  ["12:30 AM in Sri Lanka", "2026-06-30T19:00:00Z", ["Jun 30, 2026", "Good afternoon"], ["Jul 1, 2026", "Good morning"]],
  ["a month end", "2026-08-31T20:00:00Z", ["Aug 31, 2026", "Good afternoon"], ["Sep 1, 2026", "Good morning"]],
  ["the year end", "2026-12-31T19:00:00Z", ["Dec 31, 2026", "Good afternoon"], ["Jan 1, 2027", "Good morning"]],
  ["the start of New York daylight saving", "2026-03-08T07:00:00Z", ["Mar 8, 2026", "Good morning"], ["Mar 8, 2026", "Good afternoon"]],
  ["the end of New York daylight saving", "2026-11-01T06:00:00Z", ["Nov 1, 2026", "Good morning"], ["Nov 1, 2026", "Good morning"]],
];
for (const [label, now, newYork, sriLanka] of BOUNDARIES) {
  test(`at ${label} each user's Dashboard shows their own day`, async ({ browser }) => {
    for (const [zone, [date, hello], name] of [[NY, newYork, "New York Time"], [LK, sriLanka, "Sri Lanka Time"]]) {
      const context = await browser.newContext({ baseURL: "http://localhost:5173", viewport: { width: 1366, height: 900 }, timezoneId: "Europe/London" });
      const page = await context.newPage();
      const state = await install(page, { zone, now });
      await page.goto("/dashboard");
      await expect(page.getByText(`${date} (${name})`)).toBeVisible({ timeout: 20000 });
      await expect(page.getByRole("heading", { name: new RegExp(hello) })).toBeVisible();
      expect(state.errors).toEqual([]);
      await context.close();
    }
  });
}

// [moment, New York clock, New York zone line, Sri Lanka clock]
const CLOCKS = [
  ["2026-03-08T06:59:30Z", "1:59:30 AM", "EST · UTC-05:00", "12:29:30 PM"],
  ["2026-03-08T07:00:00Z", "3:00:00 AM", "EDT · UTC-04:00", "12:30:00 PM"],
  ["2026-11-01T05:59:30Z", "1:59:30 AM", "EDT · UTC-04:00", "11:29:30 AM"],
  ["2026-11-01T06:00:00Z", "1:00:00 AM", "EST · UTC-05:00", "11:30:00 AM"],
];
test("the two clocks follow New York daylight saving while Sri Lanka stays at UTC+05:30", async ({ page }) => {
  await install(page, { zone: NY, now: CLOCKS[0][0] });
  await page.goto("/dashboard");
  await page.getByTestId("header-clock").click();
  for (const [now, newYork, line, sriLanka] of CLOCKS) {
    await page.clock.setFixedTime(new Date(now));
    await expect(page.getByTestId(`clock-${NY}`).getByTestId("clock-time")).toHaveText(newYork, { timeout: 20000 });
    await expect(page.getByTestId(`clock-${NY}`)).toContainText(line);
    await expect(page.getByTestId(`clock-${LK}`).getByTestId("clock-time")).toHaveText(sriLanka);
    await expect(page.getByTestId(`clock-${LK}`)).toContainText("SLST · UTC+05:30");
  }
});

const ATTENDANCE = [
  { id: "r1", date: "2026-12-31", employeeName: "Ann", attendanceStatus: "Present" },
  { id: "r2", date: "2027-01-01", employeeName: "Ben", attendanceStatus: "Absent" },
];
const LEAVES = [
  { id: "l1", employeeId: "e1", employeeName: "Ann", type: "Annual Leave", status: "Approved", startDate: "2026-12-31", endDate: "2026-12-31", reviewedAt: "2026-12-31T18:45:00Z" },
];

test("choosing the other zone moves today, and saved dates and records stay as they are", async ({ page }) => {
  const state = await install(page, { zone: NY, now: "2026-12-31T19:00:00Z", attendance: ATTENDANCE, leaves: LEAVES });
  await page.goto("/dashboard");
  await expect(page.getByText("Dec 31, 2026 (New York Time)")).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("attendance-today-row")).toContainText("Present");
  await expect(page.getByText("On leave today").locator("..")).toContainText("1");

  await page.getByTestId("header-clock").click();
  await page.getByTestId(`clock-${LK}`).click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("header-clock")).toContainText("Sri Lanka time");
  await expect(page.getByText("Jan 1, 2027 (Sri Lanka Time)")).toBeVisible();
  await expect(page.getByTestId("attendance-today-row")).toContainText("Absent");
  await expect(page.getByText("On leave today").locator("..")).toContainText("0");
  await page.screenshot({ path: "test-results/timezone/dashboard-year-end-sri-lanka.png" });

  await page.getByRole("complementary").getByRole("link", { name: "Leave Management" }).click();
  // The leave day itself does not move; "approved this month" is this user's month (January).
  await expect(page.getByText("Dec 31, 2026").first()).toBeVisible({ timeout: 20000 });
  const card = (label) => page.getByText(label, { exact: true }).locator("xpath=ancestor::*[contains(@class,'rounded')][1]");
  await expect(card("Employees on leave")).toContainText("0");
  await expect(card("Approved this month")).toContainText("1");

  // The only thing written is this user's own choice.
  expect(state.writes.filter((call) => !call.includes("/daily-reminder"))).toEqual(["PUT /api/auth/me/time-zone"]);
  expect(state.errors).toEqual([]);
});

test("the payroll month and a new expense start on the user's own month and day", async ({ page }) => {
  await install(page, { zone: LK, now: "2026-12-31T19:00:00Z" });
  await page.goto("/payslip");
  await expect(page.locator('input[type="month"]').first()).toHaveValue("2027-01", { timeout: 20000 });
  await page.goto("/expenses");
  await page.getByRole("button", { name: "Add expense" }).first().click();
  await expect(page.locator('input[type="date"]').first()).toHaveValue("2027-01-01", { timeout: 20000 });
});
