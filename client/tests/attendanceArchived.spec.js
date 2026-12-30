import { test, expect } from "@playwright/test";

// Archived employees in Attendance: not offered for new work, history still reachable and marked.
// The API is a fake and every person is fictional.
const person = (id, name, status) => ({ id, name, email: `${id}@example.test`, department: "SEO", role: "Employee", status });
const PEOPLE = [person("E1", "Ann Current", "Active"), person("E2", "Ben Archived", "Archived"), person("E3", "Cat Archived", "Archived")];
const record = (employeeId, employeeName) => ({ id: `${employeeId}_2026-11-02`, employeeId, employeeName, department: "SEO", date: "2026-11-02", day: "Mon", attendanceStatus: "Present", clockIn: "08:00", clockOut: "18:00", version: 0 });
const RECORDS = [record("E1", "Ann Current"), record("E2", "Ben Archived")];
const WARNING = "This employee is archived and has no last working date, so check the date is right.";

const open = async (page) => {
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
    if (at === "/api/attendance/import") {
      const dryRun = Boolean(request.postDataJSON().dryRun);
      return json(dryRun
        ? { ready: 1, duplicates: 0, failed: 0, skipped: 0, payroll: [], rows: [{ rowNumber: 2, status: "ready", message: `Ben Archived: Present. ${WARNING}`, warning: WARNING }] }
        : { imported: 1, duplicates: 0, skipped: 0, failed: 0, payroll: [], results: [{ rowNumber: 2, status: "imported", warning: WARNING }] });
    }
    return json([]);
  });
  await page.goto("/attendance");
};
const choices = (select) => select.locator("option").allTextContents();

test.use({ viewport: { width: 1366, height: 900 } });
test.describe.configure({ timeout: 90000 });

test("Daily view: the record of an archived employee stays, marked; typed rows offer current people only", async ({ page }) => {
  await open(page);
  await page.getByLabel("Attendance date").fill("2026-11-02");
  await expect(page.getByTestId("daily-row-E2")).toContainText("Archived", { timeout: 30000 });
  await expect(page.getByTestId("daily-row-E1")).not.toContainText("Archived");
  await page.screenshot({ path: "test-results/archived/daily.png", fullPage: true });
  await page.getByRole("tab", { name: "Enter records manually" }).click();
  const employee = page.getByRole("combobox", { name: "Row 2 Employee ID" });
  expect(await choices(employee)).toEqual(["Choose employee", "Ann Current · E1"]);
});

test("Monthly view: archived employees appear only on request, and only with saved attendance", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Monthly Attendance" }).click();
  const employee = page.getByLabel("Employee", { exact: true });
  await expect(employee.locator("option")).toHaveCount(2, { timeout: 30000 });
  expect(await choices(employee)).toEqual(["Choose an employee", "Ann Current · E1"]);
  await page.getByLabel("Show archived employees").check();
  expect(await choices(employee)).toEqual(["Choose an employee", "Ann Current · E1", "Ben Archived · E2 (Archived)"]);
  await employee.selectOption("E2");
  await page.screenshot({ path: "test-results/archived/monthly.png", fullPage: true });
  // Unticking keeps the person already open.
  await page.getByLabel("Show archived employees").uncheck();
  await expect(employee).toHaveValue("E2");
});

test("Delete window: the same list, with the same choice to show archived employees", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: /Delete Entire Month/ }).click();
  const dialog = page.getByRole("dialog");
  const employee = dialog.locator("select").first();
  await expect(employee.locator("option")).toHaveCount(2, { timeout: 30000 });
  await dialog.getByLabel("Show archived employees").check();
  expect(await choices(employee)).toEqual(["Choose an employee", "Ann Current · E1", "Ben Archived · E2 (Archived)"]);
  await page.screenshot({ path: "test-results/archived/delete.png" });
});

test("A file row for an archived employee with no last working date warns before and after import", async ({ page }) => {
  await open(page);
  await page.getByLabel("Attendance date").fill("2026-11-03");
  await page.locator('input[type="file"]').setInputFiles({ name: "day.csv", mimeType: "text/csv", buffer: Buffer.from("Employee ID,Date,Day,Clock In,Clock Out,Status,Leave,Hours,Break,Productivity\r\nE2,03-11-26,Tue,8:00 AM,6:00 PM,Present,,,1,") });
  await page.getByLabel(/Time zone of the file/).selectOption("America/New_York");
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByTestId("import-check")).toContainText(WARNING);
  await page.getByRole("button", { name: "Import 1 ready record" }).click();
  await expect(page.getByTestId("import-notice")).toContainText(WARNING);
});
