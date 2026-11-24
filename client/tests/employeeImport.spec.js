import { test, expect } from "@playwright/test";
import { buildXlsx } from "../src/utils/tableExport.js";

// Employee import (CSV and Excel) against a fake API: nothing is saved anywhere. The server's
// own parsing, validation, duplicate checks and ID assignment are covered by
// server/test/employeeDirectory.test.js.

const HEADERS = ["employeeId", "name", "email", "role", "department", "status", "countryOfEmployment", "countryCode", "address", "city", "country", "postalCode", "pinCode", "phone", "personalEmail", "dateOfBirth", "nationalId", "bankName", "otherBankName", "accountHolderName", "accountNumber", "bankBranch", "bankCode", "bankBranchCode", "micrCode", "ifscCode", "joiningDate", "lastWorkingDate", "assignedTeamLead", "title", "designation"];
const row = (overrides) => HEADERS.map((header) => ({
  employeeId: "", name: "Nimal Silva", email: "nimal@example.test", role: "Employee", department: "Operations", status: "Active", countryOfEmployment: "Sri Lanka", countryCode: "LK",
  address: "12 Main St", city: "Colombo", country: "Sri Lanka", postalCode: "00100", pinCode: "", phone: "+94 77 123 4567", bankName: "People's Bank",
  accountHolderName: "Nimal Silva", accountNumber: "1234567890", joiningDate: 46037, designation: "Coordinator", ...overrides,
}[header] ?? ""));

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
    if (url.pathname === "/api/users/options") return json({ roles: ["Employee"], departments: ["Operations"], countries: [{ code: "LK", name: "Sri Lanka" }], banksByCountry: {}, assignedTeamLeads: [] });
    if (url.pathname === "/api/users/all") return json({ users: [], total: 0 });
    if (url.pathname === "/api/users/import" && request.method() === "POST") {
      const body = request.postDataJSON();
      state.imports.push(body);
      if (body.dryRun) {
        return json({ dryRun: true, ready: 1, duplicates: 1, skipped: 0, failed: 0, rows: [
          { rowNumber: 2, status: "ready", message: "Ready to import. The employee ID will be assigned automatically." },
          { rowNumber: 3, status: "duplicate", message: "An employee with this ID or email already exists, or it repeats an earlier row. It will be skipped." },
        ] });
      }
      return json({ imported: 1, duplicates: 1, skipped: 0, failed: 0, rows: [{ rowNumber: 2, status: "imported", message: "Employee record created." }, { rowNumber: 3, status: "duplicate", message: "Duplicate." }] });
    }
    return json([]);
  });
};

test.describe("employee import (desktop)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("the import dialog offers CSV and Excel templates and explains the columns", async ({ page }) => {
    await install(page, { imports: [] });
    await page.goto("/employees");
    await page.getByRole("button", { name: "Import", exact: true }).click({ timeout: 20000 });
    const dialog = page.getByRole("dialog", { name: "Import employees" });
    await expect(dialog).toBeVisible();
    let download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download CSV template" }).click();
    expect((await download).suggestedFilename()).toBe("employee-import-template.csv");
    download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download Excel template" }).click();
    expect((await download).suggestedFilename()).toBe("employee-import-template.xlsx");
    await dialog.getByText("File format: required and optional columns").click();
    await expect(dialog.getByRole("columnheader", { name: "employeeId" })).toBeVisible();
    await page.getByRole("button", { name: "Close import" }).click();
    await expect(dialog).toHaveCount(0);
  });

  test("an Excel file is previewed, checked on the server, then only the ready rows are imported", async ({ page }) => {
    const state = { imports: [] };
    await install(page, state);
    await page.goto("/employees");
    await page.getByRole("button", { name: "Import", exact: true }).click({ timeout: 20000 });
    const bytes = buildXlsx(HEADERS, [row({}), row({ email: "dup@example.test" })], "Staff", { raw: true });
    await page.locator('input[type="file"]').setInputFiles({ name: "staff.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(bytes) });
    await expect(page.getByText("Editable data preview (2 row(s))")).toBeVisible();
    // The Excel date number is shown as a real date.
    await expect(page.getByLabel("Row 2 joiningDate")).toHaveValue("2026-01-15");
    await page.getByRole("button", { name: "Check records" }).click();
    const check = page.getByTestId("import-check");
    await expect(check).toContainText("Nothing has been saved yet");
    await expect(check).toContainText("Row 3: duplicate");
    expect(state.imports).toHaveLength(1);
    expect(state.imports[0].dryRun).toBe(true);
    // Editing the data invalidates the check, so the import cannot run on unchecked rows.
    await page.getByLabel("Row 2 name").fill("Nimal S Silva");
    await expect(check).toHaveCount(0);
    await page.getByRole("button", { name: "Check records" }).click();
    await page.getByRole("button", { name: "Import 1 ready record" }).click();
    await expect.poll(() => state.imports.length).toBe(3);
    const real = state.imports[2];
    expect(real.dryRun).toBeUndefined();
    expect(real.content).toContain("Nimal S Silva");
    expect(real.content).toContain("2026-01-15");
    expect(real.content.split("\n")[0]).toContain("employeeId,name,email");
    await expect(page.getByText("Imported").first()).toBeVisible();
  });

  test("a file with a missing column or the old .xls format is refused with a clear message", async ({ page }) => {
    await install(page, { imports: [] });
    await page.goto("/employees");
    await page.getByRole("button", { name: "Import", exact: true }).click({ timeout: 20000 });
    await page.locator('input[type="file"]').setInputFiles({ name: "partial.csv", mimeType: "text/csv", buffer: Buffer.from("name,email\nA B,a@example.test\n") });
    await expect(page.getByText(/Missing required column\(s\)/)).toBeVisible();
    await page.locator('input[type="file"]').setInputFiles({ name: "old.xls", mimeType: "application/vnd.ms-excel", buffer: Buffer.from("x") });
    await expect(page.getByRole("alert")).toContainText("Old .xls files are not supported");
    await page.locator('input[type="file"]').setInputFiles({ name: "broken.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("not a zip") });
    await expect(page.getByRole("alert")).toContainText("not a valid .xlsx");
  });
});
