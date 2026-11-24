import { test, expect } from "@playwright/test";

// The Dashboard against a fake API inside this test (QA B-2, B-3, B-7). Every person is made up.
// "Today" on these screens is today in the user's chosen time zone (New York unless they choose
// otherwise), whatever the computer's time zone is.
const newYorkDate = (instant = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(instant);
const TODAY = newYorkDate();

const fresh = () => ({
  calls: [],
  leave,
  attendance: [
    { id: "r1", date: TODAY, employeeName: "Ann", attendanceStatus: "Present" },
    { id: "r2", date: TODAY, employeeName: "Ben", attendanceStatus: "Present" },
    { id: "r3", date: TODAY, employeeName: "Cal", attendanceStatus: "Absent" },
  ],
  attendanceFails: false,
});
const employees = [
  { id: "e1", name: "Ann", role: "Employee", department: "SEO", status: "Active", createdAt: "2020-01-01T00:00:00Z" },
  { id: "e2", name: "Ben", role: "Employee", department: "seo ", status: "Active", createdAt: "2020-01-01T00:00:00Z" },
  { id: "e3", name: "Cal", role: "Employee", department: "Admin", status: "Inactive", createdAt: "2020-01-01T00:00:00Z" },
  { id: "e4", name: "Old", role: "Employee", department: "Admin", status: "Archived", createdAt: "2020-01-01T00:00:00Z" },
];
const leave = [
  { id: "l1", employeeId: "e1", status: "Approved", startDate: TODAY, endDate: TODAY },
  { id: "l2", employeeId: "e2", status: "Approved", startDate: TODAY, endDate: TODAY },
  { id: "l3", employeeId: "pw-hr", status: "Approved", startDate: TODAY, endDate: TODAY },
  { id: "l4", employeeId: "e3", status: "Pending", startDate: TODAY, endDate: TODAY },
];

const install = async (page, state) => {
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.resourceType() === "eventsource") return route.abort();
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    state.calls.push(`${request.method()} ${url.pathname}`);
    if (url.pathname === "/api/users/all") return json({ users: employees, total: employees.length });
    if (url.pathname === "/api/leaves") return json(state.leave);
    if (url.pathname === "/api/attendance" || url.pathname === "/api/attendance/") return state.attendanceFails ? json("down", 500) : json(state.attendance);
    if (url.pathname === "/api/recruitment/status") return json({ firebase: false });
    return json([]);
  });
};

test.describe("dashboard numbers (desktop)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("headcount leaves out archived staff, on-leave counts everyone away, attendance shows real figures", async ({ page }) => {
    const state = fresh();
    await install(page, state);
    await page.goto("/dashboard");
    const headcount = page.locator("a", { hasText: "Total headcount" });
    await expect(headcount).toContainText("3", { timeout: 20000 });
    await expect(page.getByText("On leave today").locator("..")).toContainText("3");
    await expect(page.getByTestId("attendance-today-row")).toHaveCount(2);
    await expect(page.getByTestId("attendance-today-row").first()).toContainText("Present");
    await expect(page.getByTestId("attendance-today-row").first()).toContainText("2");
    await expect(page.getByText("Attendance tracking will be connected later.")).toHaveCount(0);
  });

  test("when attendance cannot be loaded the tile says so instead of showing zeros", async ({ page }) => {
    const state = fresh();
    state.attendanceFails = true;
    await install(page, state);
    await page.goto("/dashboard");
    await expect(page.getByText("Attendance could not be loaded.")).toBeVisible({ timeout: 20000 });
  });
});

// 8:30 AM on 1 July in Sri Lanka is still 11:00 PM on 30 June in New York.
test.describe("a computer in Sri Lanka, early in the morning", () => {
  test.use({ viewport: { width: 1366, height: 900 }, timezoneId: "Asia/Colombo" });
  const NOW = new Date("2026-07-01T03:00:00Z");
  const sriLankaState = () => {
    const state = fresh();
    state.attendance = [
      { id: "r1", date: "2026-06-30", employeeName: "Ann", attendanceStatus: "Present" },
      { id: "r2", date: "2026-07-01", employeeName: "Ben", attendanceStatus: "Absent" },
    ];
    state.leave = [
      { id: "l1", employeeId: "e1", employeeName: "Ann", type: "Annual Leave", status: "Approved", startDate: "2026-06-30", endDate: "2026-06-30", reviewedAt: "2026-07-01T02:00:00Z" },
      { id: "l2", employeeId: "e2", employeeName: "Ben", type: "Annual Leave", status: "Approved", startDate: "2026-07-01", endDate: "2026-07-01", reviewedAt: "2026-05-31T12:00:00Z" },
      { id: "l3", employeeId: "e3", employeeName: "Cal", type: "Annual Leave", status: "Approved", startDate: "2026-07-01", endDate: "2026-07-02", reviewedAt: "2026-05-31T12:00:00Z" },
    ];
    return state;
  };

  test("the Dashboard counts the New York day for a user on New York time", async ({ page }) => {
    await page.clock.setFixedTime(NOW);
    await install(page, sriLankaState());
    await page.goto("/dashboard");
    await expect(page.getByText("Jun 30, 2026 (New York Time)")).toBeVisible({ timeout: 20000 });
    await expect(page.getByText("On leave today").locator("..")).toContainText("1");
    await expect(page.getByTestId("attendance-today-row")).toHaveCount(1);
    await expect(page.getByTestId("attendance-today-row")).toContainText("Present");
    await page.screenshot({ path: "test-results/timezone/dashboard-sri-lanka.png" });
  });

  test("the Leave page counts the New York day and month for a user on New York time", async ({ page }) => {
    await page.clock.setFixedTime(NOW);
    await install(page, sriLankaState());
    await page.goto("/leave");
    const card = (label) => page.getByText(label, { exact: true }).locator("xpath=ancestor::*[contains(@class,'rounded')][1]");
    await expect(card("Employees on leave")).toContainText("1", { timeout: 20000 });
    await expect(card("Approved this month")).toContainText("1");
    await page.screenshot({ path: "test-results/timezone/leave-sri-lanka.png" });
  });
});
