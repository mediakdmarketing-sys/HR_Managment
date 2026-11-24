import { test, expect } from "@playwright/test";

// Using the three imports that share one preview: Attendance, Employees and Leave. Fake API, fictional
// people; nothing is saved anywhere.
const ME = { id: "pw-hr", name: "Test HR", role: "HR" };
const PEOPLE = [{ id: "E1", name: "Ann Fictional", email: "ann@example.test", status: "Active", role: "Employee" }];
const HEAD = "Employee ID,Date,Day,Clock In,Clock Out,Status,Leave,Hours,Break,Productivity";

const install = async (page, sent = []) => {
  await page.addInitScript((me) => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify(me));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  }, ME);
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.resourceType() === "eventsource") return route.abort();
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const at = url.pathname.replace(/\/$/, "");
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (at === "/api/auth/me") return json({ user: ME });
    if (at.endsWith("daily-reminder")) return json({ show: false });
    if (at === "/api/users/all") return json({ users: PEOPLE, total: 1 });
    if (at === "/api/users/options") return json({ roles: ["Employee"], departments: ["SEO"], countries: [{ code: "LK", name: "Sri Lanka" }], banksByCountry: {}, assignedTeamLeads: [] });
    if (at === "/api/leaves/employees" || at === "/api/leaves/policies") return json([]);
    if (at === "/api/attendance/import") {
      sent.push(request.postDataJSON());
      return json({ ready: 1, duplicates: 0, failed: 1, skipped: 0, payroll: [], rows: [{ rowNumber: 2, status: "ready", message: "Ready." }, { rowNumber: 3, status: "failed", message: "Employee ID was not found." }] });
    }
    return json([]);
  });
};
const upload = (page, lines) => page.locator('input[type="file"]').setInputFiles({ name: "sheet.csv", mimeType: "text/csv", buffer: Buffer.from(lines.join("\r\n")) });
const attendance = async (page, sent) => {
  await install(page, sent);
  await page.goto("/attendance");
  await page.getByLabel("Attendance date").fill("2026-11-03", { timeout: 30000 });
};

test.describe.configure({ timeout: 90000 });

for (const [name, size] of [["desktop", { width: 1366, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
  test(`${name}: a loaded file comes into view, faulty rows are marked, and it says what to fix`, async ({ page }) => {
    await page.setViewportSize(size);
    await attendance(page);
    await upload(page, [HEAD, "E1,03-11-26,Tue,8:00 AM,6:00 PM,Present,,,1,", "E1,03-11-26,Tue,25:00,6:00 PM,Presnt,,,1,"]);
    await expect(page.getByText("Editable data preview")).toBeInViewport();
    await expect(page.locator("tr[data-invalid]")).toHaveCount(1);
    await expect(page.getByTestId("import-hold")).toHaveText("Fix 2 problems first.");
    await expect(page.getByRole("button", { name: "Check records" })).toBeDisabled();
    await page.screenshot({ path: `test-results/import/${name}-errors.png` });

    // The row number and Employee ID stay where they are while the table scrolls sideways.
    const id = page.getByLabel("Row 3 Employee ID");
    const before = await id.boundingBox();
    await page.getByLabel("Row 3 Productivity").scrollIntoViewIfNeeded();
    expect(Math.abs((await id.boundingBox()).x - before.x)).toBeLessThan(20);
    await page.screenshot({ path: `test-results/import/${name}-scrolled.png` });

    // Correcting the row clears the mark and leads on to the next step.
    await page.getByLabel("Row 3 Clock In").fill("8:00 AM");
    await page.getByLabel("Row 3 Status").fill("Present");
    await expect(page.locator("tr[data-invalid]")).toHaveCount(0);
    await expect(page.getByTestId("import-hold")).toHaveText("Choose the file's time zone first.");
  });
}

test("check results use the totals' words, and the file is removed only by a button that says so", async ({ page }) => {
  await attendance(page);
  await upload(page, [HEAD, "E1,03-11-26,Tue,8:00 AM,6:00 PM,Present,,,1,", "E9,03-11-26,Tue,8:00 AM,6:00 PM,Present,,,1,"]);
  await page.getByLabel(/Time zone of the file/).selectOption("America/New_York");
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByTestId("import-check")).toContainText("Row 3: invalid — Employee ID was not found.");
  await upload(page, [HEAD, "E1,04-11-26,Wed,8:00 AM,6:00 PM,Present,,,1,"]);
  await page.getByRole("button", { name: "Remove file and start over" }).click();
  await expect(page.getByText("Editable data preview")).toHaveCount(0);
});

test("typed rows start with the selected date, and an untouched row is not sent", async ({ page }) => {
  const sent = [];
  await attendance(page, sent);
  await page.getByRole("tab", { name: "Enter records manually" }).click();
  await expect(page.getByLabel("Row 2 Date")).toHaveValue("2026-11-03");
  await expect(page.getByRole("button", { name: "Add row" })).toHaveCount(1);
  await expect(page.getByTestId("import-validation")).toHaveCount(0);
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByRole("alert")).toContainText("Add at least one non-empty data row.");

  await page.getByLabel("Row 2 Employee ID").selectOption("E1");
  await page.getByLabel("Row 2 Status").selectOption("Absent");
  await page.getByRole("button", { name: "Add row" }).click();
  await expect(page.getByLabel("Row 3 Date")).toHaveValue("2026-11-03");
  await expect(page.getByTestId("import-validation")).toHaveCount(0);
  await page.screenshot({ path: "test-results/import/manual.png" });
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByTestId("import-check")).toBeVisible();
  expect(sent[0].records.map((record) => record.rowNumber)).toEqual([2]);
});

for (const [name, path, opener, header, bad] of [
  ["Employees", "/employees", "Import", "name,email,role,department,status", ",not-an-email,Employee,SEO,Active"],
  ["Leave", "/leave", "Import Leave CSV", "employeeId,employeeEmail,leaveType,startDate,endDate,days,reason", "E1,,Personal Leave,2026-11-03,2026-11-03,1,"],
]) {
  test(`${name} import: faulty rows are marked and the check waits until they are fixed`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await install(page);
    await page.goto(path);
    await page.getByRole("button", { name: opener, exact: true }).click({ timeout: 30000 });
    await upload(page, [header, bad]);
    await expect(page.getByText("Editable data preview")).toBeInViewport();
    await expect(page.locator("tr[data-invalid]")).toHaveCount(1);
    await expect(page.getByTestId("import-hold")).toContainText("Fix ");
    await expect(page.getByRole("button", { name: "Check records" })).toBeDisabled();
    await page.screenshot({ path: `test-results/import/${name.toLowerCase()}.png` });
    await page.getByRole("button", { name: "Remove file and start over" }).click();
    await expect(page.getByText("Editable data preview")).toHaveCount(0);
  });
}
