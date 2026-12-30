import { rowAction } from "./support/rowAction.js";
import { test, expect } from "@playwright/test";
import { confirmWithPassword, fakePasswordCheck, verifyAttendance } from "./support.payroll.js";

// Payable hours typed into a month with no attendance need a reason, against a fake API. All data is made up.

const install = async (page, { sheet = null } = {}) => {
  const state = { saved: [] };
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || /^\/(src|node_modules|@)/.test(url.pathname)) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    const at = url.pathname.replace(/^\/api/, "");
    if (request.method() === "PUT") { state.saved.push(request.postDataJSON()); return json({ total: 1800 }); }
    if (at === "/payroll") {
      return json({ period: "2026-11", employees: [{ id: "e1", name: "Test One", email: "one@example.test", department: "Design", status: "Active", record: null, payslipNumber: "", attendanceSummary: null, attendanceSheet: sheet, draftPay: null, suggested: { fullDayRate: 900, increment: 0, rateFrom: "2026-10" } }] });
    }
    return json([]);
  });
  await fakePasswordCheck(page);
  return state;
};

const openEditor = async (page) => {
  await page.goto("/payslip");
  await page.getByLabel("Pay period").fill("2026-11");
  await page.getByRole("button", { name: "Add", exact: true }).click({ timeout: 25000 });
  await confirmWithPassword(page);
};

// A past month with no records: every working day is an unpaid Leave Day, and there is no record to pay from.
const emptySheet = { days: [{ date: "2026-11-02", kind: "leave_day", status: "", payableSeconds: 0, note: "" }], counts: { recordedDays: 0, workingDays: 25, missingDays: 1, leaveDays: 1, paidLeaveDays: 0, workedSeconds: 0, requiredSeconds: 810000, payableSeconds: 0, shortfallSeconds: 810000 }, fingerprint: "empty" };

for (const [label, sheet] of [["no attendance sheet", null], ["only Leave Days", emptySheet]]) {
  test(`with ${label}, Save stays off until a real reason is typed, and the reason is sent`, async ({ page }) => {
    const state = await install(page, { sheet });
    await openEditor(page);
    await page.getByLabel(/Payable hours/).fill("18");
    const reason = page.getByLabel(/Reason for entering hours without attendance/);
    const save = page.getByRole("button", { name: "Save", exact: true });
    await expect(reason).toBeVisible();
    await expect(save).toBeDisabled();
    await verifyAttendance(page);
    await reason.fill("      ");
    await expect(save).toBeDisabled();
    await reason.press("Enter");
    await reason.fill("  Signed paper timesheet.  ");
    await expect(save).toBeEnabled();
    expect(state.saved).toEqual([]);
    await save.click();
    await expect.poll(() => state.saved.length).toBe(1);
    expect(state.saved[0]).toMatchObject({ payableHours: 18, correctionReason: "Signed paper timesheet." });
  });
}

test("the change history shows the hours entered without attendance and the reason", async ({ page }) => {
  await install(page);
  await page.route("**/api/payroll/e1/2026-11/history", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: [{ action: "payroll.manualEntered", by: "Test HR", at: "2026-12-01T10:00:00.000Z", reason: "Signed paper timesheet.", manualHoursWithoutAttendance: 18, changes: [] }] }) }));
  await page.route("**/api/payroll?period=2026-11", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: { period: "2026-11", employees: [{ id: "e1", name: "Test One", email: "one@example.test", department: "Design", status: "Active", payslipNumber: "T-1", attendanceSheet: null, draftPay: null, suggested: { fullDayRate: 900, increment: 0, rateFrom: "2026-10" }, record: { employeeId: "e1", period: "2026-11", payBasis: "hours-v2", payableSeconds: 64800, payableHours: 18, attendancePayableSeconds: null, total: 1800, paymentStatus: "Unpaid", updatedAt: "2026-12-01T10:00:00.000Z" } }] } }) }));
  await page.goto("/payslip");
  await page.getByLabel("Pay period").fill("2026-11");
  await (await rowAction(page, "Edit")).click();
  await confirmWithPassword(page);
  await page.getByText("Change history").click();
  const history = page.getByTestId("payroll-history");
  await expect(history).toContainText("18 payable hours entered with no attendance records");
  await expect(history).toContainText("Reason: Signed paper timesheet.");
  // Saving the typed hours again needs a reason again.
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});
