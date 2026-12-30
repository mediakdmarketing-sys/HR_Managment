import { rowAction } from "./support/rowAction.js";
import { test, expect } from "@playwright/test";

// A saved, unpaid payroll whose leave changed: one panel, a page count with a filter, and payment held.
// The API is a fake; no data is real.
const record = { period: "2026-11", total: 20000, payBasis: "hours-v2", payableSeconds: 3600 * 180, shortfallSeconds: 0, paymentStatus: "Unpaid", legacyCurrency: "LKR", payslipNumber: "T-1", recalculationRequired: { reason: "Leave changed", at: "2026-12-20T10:00:00Z" } };
const person = (id, name, extra = {}) => ({ id, name, email: `${id}@example.test`, department: "Design", status: "Active", payslipNumber: "", record: null, suggested: { fullDayRate: 1000, increment: 0, rateFrom: "2026-01" }, attendanceConflictDates: [], paymentHold: "", ...extra });
const employees = [
  person("e1", "Test Changed", { record, attendanceChanged: true, paymentHold: "Leave changed after this payroll was saved. Check the figures and save the payroll again first.", review: { reason: "Leave changed", changedAt: record.recalculationRequired.at, savedAmount: 20000, latestAmount: 19000 } }),
  person("e2", "Test Unsaved"),
];

test("a changed payroll says what changed once, is counted, filtered and cannot be paid", async ({ page }) => {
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
    const data = url.pathname === "/api/payroll" ? { employees } : [];
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
  });
  await page.goto("/payslip");
  await page.getByLabel("Pay period").fill("2026-11");
  await expect(page.getByTestId("review-banner")).toContainText("1 saved payroll requires review.", { timeout: 25000 });
  const row = page.getByTestId("payroll-row-e1");
  const panel = page.getByTestId("outdated-e1");
  await expect(panel).toContainText("Review required: leave changed after this payroll was saved.");
  await expect(panel).toContainText("20,000.00");
  await expect(panel).toContainText("19,000.00");
  await expect(panel).toContainText("20 Dec 2026");
  await expect(page.getByTestId("hold-e1")).toHaveCount(0);
  await expect(await rowAction(page, "Confirm paid", row)).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Show only these" }).click();
  await expect(page.getByTestId("payroll-row-e2")).toHaveCount(0);
  await panel.getByRole("button", { name: "Review & recalculate" }).click();
  await expect(page.getByRole("dialog")).toContainText("Leave changed after this payroll was saved.");
});
