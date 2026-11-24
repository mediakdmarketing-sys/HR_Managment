import { test, expect } from "@playwright/test";

// Holiday names in the Monthly view, the leave form's day count and the pending-rules list.
// The API is a fake and every person is fictional.
const person = (id, name, joiningDate) => ({ id, name, email: `${id}@example.test`, department: "SEO", role: "Employee", status: "Active", joiningDate });
const PEOPLE = [person("E1", "Ann Current", "2025-01-06"), person("E2", "Ben Newjoiner", "2026-11-05")];
const record = (employeeId, date) => ({ id: `${employeeId}_${date}`, employeeId, employeeName: "x", department: "SEO", date, attendanceStatus: "Present", clockIn: "08:00", clockOut: "18:00", version: 0 });
const RECORDS = [record("E1", "2026-12-24"), record("E1", "2026-12-25"), record("E1", "2026-12-27"), record("E2", "2026-12-25")];

const open = async (page, path) => {
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.resourceType() === "eventsource") return route.abort();
    if (!["xhr", "fetch"].includes(request.resourceType())) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const at = url.pathname.replace(/\/$/, "");
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (at === "/api/auth/me") return json({ user: { id: "pw-hr", name: "Test HR", role: "HR" } });
    if (at.endsWith("daily-reminder")) return json({ show: false });
    if (at === "/api/users/all") return json({ users: PEOPLE, total: PEOPLE.length });
    if (at === "/api/attendance") return json(RECORDS);
    if (at === "/api/leaves/employees") return json(PEOPLE);
    return json([]);
  });
  await page.goto(path);
};
const monthly = async (page, employee, month) => {
  await page.getByRole("tab", { name: "Monthly Attendance" }).click();
  await page.getByLabel("Employee", { exact: true }).selectOption(employee, { timeout: 30000 });
  await page.getByLabel("Month").fill(month);
};

test.use({ viewport: { width: 1366, height: 900 } });
test.describe.configure({ timeout: 90000 });

test("Monthly view names the holidays and says what each one pays", async ({ page }) => {
  await open(page, "/attendance");
  await monthly(page, "E1", "2026-12");
  const line = page.getByTestId("month-holidays");
  await expect(line).toHaveText("Public holidays: 25: Christmas Day (paid holiday)");
  await expect(page.getByTestId("month-day-2026-12-25")).toContainText("Friday (Christmas Day)");
  await expect(page.getByTestId("month-day-2026-12-27")).toContainText("Sunday (holiday)");
  await page.screenshot({ path: "test-results/holidays/monthly.png", fullPage: true });
  // No records: the holiday is still named. 4 July 2027 is a Sunday.
  await page.getByLabel("Month").fill("2027-07");
  await expect(line).toHaveText("Public holidays: 4: Independence Day (falls on a Sunday: no pay and no substitute day)");
  await page.screenshot({ path: "test-results/holidays/sunday-holiday.png", fullPage: true });
  await page.getByLabel("Employee", { exact: true }).selectOption("E2");
  await page.getByLabel("Month").fill("2026-12");
  await expect(line).toHaveText("Public holidays: 25: Christmas Day (not a paid holiday in the first 3 months)");
});

test("The pending-rules list no longer names public holidays", async ({ page }) => {
  await open(page, "/attendance");
  await page.getByText("Rules waiting for HR confirmation (1)").click();
  await expect(page.getByText("01-12-26")).toBeVisible();
  await expect(page.getByText(/public holidays other than Sunday/)).toHaveCount(0);
});

test("A new leave request starts with the Monday-to-Saturday day count", async ({ page }) => {
  await open(page, "/leave");
  await page.getByRole("button", { name: /Add (leave )?request|New (leave )?request/i }).first().click({ timeout: 30000 });
  const days = page.getByLabel(/Requested days/);
  await page.getByLabel("Start date").fill("2026-12-05");
  await page.getByLabel("End date").fill("2026-12-07");
  await expect(days).toHaveValue("2");
  await page.screenshot({ path: "test-results/holidays/leave-form.png" });
  await page.getByLabel("End date").fill("2026-12-06");
  await expect(days).toHaveValue("1");
  await page.getByLabel("Start date").fill("2026-12-06");
  await expect(days).toHaveValue("1");
});
