import { rowAction } from "./support/rowAction.js";
import { test, expect } from "@playwright/test";

// The salary information on a 2027 payslip, against a fake API. All data is made up.
test("the payslip shows previous salary, increment, updated salary and earned salary, counted once", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  const calculation = { salaryIncrease: { previousSalary: "30000.00", increment: "10000.00", updatedSalary: "40000.00" }, currency: "LKR", days: [], deductions: {} };
  const record = { employeeId: "e1", period: "2027-01", source: "system", payslipNumber: "TEST-1", currency: "LKR", netPay: "36000.00", total: 36000, adjustments: [], calculation, paymentStatus: "Unpaid", updatedAt: "2027-02-01T00:00:00.000Z" };
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || /^\/(src|node_modules|@)/.test(url.pathname)) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (url.pathname.endsWith("/payroll")) return json({ period: "2027-01", employees: [{ id: "e1", name: "Test One", email: "one@example.test", department: "Design", status: "Active", record, payslipNumber: "TEST-1", suggested: {} }] });
    return json([]);
  });
  await page.goto("/payslip");
  await page.getByLabel("Pay period").fill("2027-01");
  await (await rowAction(page, "View & print")).click();
  const sheet = page.getByRole("dialog", { name: "Payslip preview" }).locator(".ps-sheet");
  const row = (label) => sheet.getByRole("row", { name: new RegExp(label) });
  await expect(row("Previous salary")).toContainText("30,000.00");
  await expect(row("Increment amount")).toContainText("10,000.00");
  await expect(row("Updated monthly salary")).toContainText("40,000.00");
  await expect(row("Earned salary")).toContainText("36,000.00");
  await expect(row("Net pay")).toContainText("36,000.00");
  await expect(sheet).not.toContainText(/46,000|50,000/);
  // The PDF version renders with the same section.
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF" }).click();
  await (await download).saveAs(test.info().outputPath("payslip.pdf"));
});
