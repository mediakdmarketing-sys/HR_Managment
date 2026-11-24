import { test, expect } from "@playwright/test";

// What the import tells HR when something goes wrong or needs care. The API is a fake; no data is real.
const HEAD = "Employee ID,Date,Day,Clock In,Clock Out,Status,Leave,Hours,Break,Productivity";
const row = (id) => `${id},02-11-26,Mon,8:00 AM,6:00 PM,Present,,,1,`;
const file = (lines) => ({ name: "day.csv", mimeType: "text/csv", buffer: Buffer.from([HEAD, ...lines].join("\r\n")) });
const UNSURE = "Some records may already have been saved. Please refresh and check the attendance list before retrying.";

const open = async (page, answer) => {
  const sent = [];
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType())) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (url.pathname === "/api/attendance/import") {
      const body = request.postDataJSON();
      sent.push(body);
      return answer(route, body, json);
    }
    return json([]);
  });
  await page.goto("/attendance");
  await page.getByRole("tab", { name: "Daily Attendance" }).click();
  await page.getByLabel("Attendance date").fill("2026-11-02");
  return sent;
};
const checkFile = async (page, lines, zone = "America/New_York") => {
  await page.locator('input[type="file"]').setInputFiles(file(lines));
  await page.getByLabel(/Time zone of the file/).selectOption(zone);
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByTestId("import-check")).toBeVisible();
};
const ready = (records, extra = () => ({})) => records.map((record) => ({ rowNumber: record.rowNumber, status: "ready", key: `${record.employeeId}_${record.date}`, message: record.employeeId, ...extra(record) }));
const checked = (rows, more = {}) => ({ ready: rows.length, duplicates: 0, failed: 0, skipped: 0, rows, ...more });

test("a lost answer never says nothing was saved, and the sheet must be checked again", async ({ page }) => {
  await open(page, (route, body, json) => (body.dryRun ? json(checked(ready(body.records))) : route.abort("connectionreset")));
  await checkFile(page, [row("EX-1")]);
  await page.getByRole("button", { name: "Import 1 ready record" }).click();
  await expect(page.getByRole("alert")).toContainText(UNSURE);
  await expect(page.getByTestId("import-check")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Check records" })).toBeEnabled();
});

test("the same day twice in two parts of a large sheet is shown once and sent once", async ({ page }) => {
  const sent = await open(page, (route, body, json) => (body.dryRun
    ? json(checked(ready(body.records)))
    : json({ imported: body.records.length, duplicates: 0, skipped: 0, failed: 0, results: [] })));
  const lines = Array.from({ length: 500 }, (_, index) => row(`EX-${index}`));
  await checkFile(page, [...lines, row("EX-0")]);
  await expect(page.getByTestId("import-check")).toContainText("already in row 2 of this file");
  await page.getByRole("button", { name: "Import 500 ready records" }).click();
  await expect.poll(() => sent.filter((body) => !body.dryRun).reduce((total, body) => total + body.records.length, 0)).toBe(500);
});

test("converted dates are shown, and a saved payroll must be acknowledged before importing", async ({ page }) => {
  const placement = { zone: "Asia/Colombo", written: { date: "2026-11-02", clockIn: "8:00 AM", clockOut: "6:00 PM" }, official: { date: "2026-11-01", clockIn: "9:30 PM", clockOut: "7:30 AM" }, moved: true, monthChanged: false, sundayChanged: true, sunday: true };
  await open(page, (route, body, json) => json(checked(ready(body.records, () => ({ placement })), { payroll: [{ employeeId: "EX-1", month: "2026-11", status: "prepared" }] })));
  await checkFile(page, [row("EX-1")], "Asia/Colombo");
  const preview = page.getByTestId("placement-preview");
  await expect(preview).toContainText("Sri Lanka time");
  await expect(preview).toContainText("Becomes a Sunday (not paid)");
  await expect(page.getByTestId("import-check")).toContainText("already prepared");
  const button = page.getByRole("button", { name: "Import 1 ready record" });
  await expect(button).toBeDisabled();
  await page.getByLabel(/already have a saved payroll/).check();
  await expect(button).toBeEnabled();
});
