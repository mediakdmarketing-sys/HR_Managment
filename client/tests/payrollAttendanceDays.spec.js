import { rowAction } from "./support/rowAction.js";
import { test, expect } from "@playwright/test";
import { confirmWithPassword, fakePasswordCheck, verifyAttendance } from "./support.payroll.js";

// A hand-entered month with daily attendance, against a fake API. All data is made up:
// 25 recorded days, 16 with 9 productive hours and 9 short, as in the reported case.

const days = Array.from({ length: 30 }, (_, index) => `2026-11-${String(index + 1).padStart(2, "0")}`)
  .filter((date) => new Date(`${date}T00:00:00Z`).getUTCDay() !== 0)
  .slice(0, 25)
  .map((date, index) => ({
    date, status: "Present", clockIn: "8:00 AM", clockOut: index < 16 ? "6:00 PM" : "5:00 PM",
    productiveHours: index < 16 ? 9 : 8, workedSeconds: (index < 16 ? 9 : 8) * 3600, payableSeconds: (index < 16 ? 9 : 8) * 3600, kind: index < 16 ? "full" : "short", note: "",
  }));
const HOUR = 3600;
const sheet = { days, counts: { recordedDays: 25, workingDays: 25, missingDays: 0, fullDays: 16, shortDays: 9, workedSeconds: 216 * HOUR, requiredSeconds: 225 * HOUR, payableSeconds: 216 * HOUR, shortfallSeconds: 9 * HOUR }, fingerprint: "test-fingerprint" };
const draftPay = { requiredSeconds: 225 * HOUR, workedSeconds: 216 * HOUR, payableSeconds: 216 * HOUR, shortfallSeconds: 9 * HOUR, fullDayRate: 1000, increment: 0, hourlyRate: 111.11, hoursAmount: 24000, total: 24000 };

const install = async (page, { record = null, expired = 0 } = {}) => {
  const state = { saved: [], expired };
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
    const reply = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const json = (data) => reply(200, { success: true, data });
    const at = url.pathname.replace(/^\/api/, "");
    if (request.method() === "PUT") {
      if (state.expired > 0) {
        state.expired -= 1;
        return reply(403, { success: false, code: "REAUTH_REQUIRED", message: "Please confirm your password to change payroll." });
      }
      state.saved.push(request.postDataJSON());
      return json({ ...request.postDataJSON(), total: 1, payslipNumber: "999DE0001" });
    }
    if (at.endsWith("/history")) return json([{ action: "payroll.manualEntered", by: "Test HR", at: "2026-12-01T10:00:00.000Z", reason: "", changes: [{ field: "payableHours", from: null, to: 216 }] }]);
    if (at === "/payroll") {
      return json({ period: "2026-11", employees: [{ id: "e1", name: "Test One", email: "one@example.test", department: "Design", status: "Active", record, payslipNumber: "", attendanceSummary: null, attendanceSheet: sheet, draftPay: record ? null : draftPay, suggested: { fullDayRate: 1000, increment: 0, rateFrom: "2026-10" } }] });
    }
    return json([]);
  });
  await fakePasswordCheck(page);
  return state;
};

const open = async (page) => {
  await page.goto("/payslip");
  await page.getByLabel("Pay period").fill("2026-11");
};

test("the row and View details show the hours, shortfall, rate and amount", async ({ page }) => {
  await install(page);
  await open(page);
  await expect(page.getByTestId("draft-hours-e1")).toHaveText("216 h", { timeout: 25000 });
  await expect(page.getByTestId("draft-total-e1")).toContainText("24,000.00");
  await expect(page.getByTestId("draft-total-e1")).toContainText("not saved");
  await (await rowAction(page, "View details")).click();
  const dialog = page.getByRole("dialog", { name: "Payroll details" });
  for (const [key, value] of [["required", "225 h"], ["worked", "216 h"], ["payable", "216 h"], ["shortfall", "9 h"], ["rate", "111.11"], ["amount", "24,000.00"]]) {
    await expect(dialog.getByTestId(`figure-${key}`)).toContainText(value);
  }
  await expect(dialog.getByTestId(`day-${days[16].date}`)).toContainText("Short day");
});

test("editing needs the right password; the attendance hours are paid unless HR gives a reason", async ({ page }) => {
  const state = await install(page);
  await open(page);
  await page.getByRole("button", { name: "Add", exact: true }).click({ timeout: 25000 });
  await confirmWithPassword(page, "a-wrong-password");
  await expect(page.getByText("Incorrect password. Please try again.")).toBeVisible();
  await expect(page.getByLabel(/Payable hours/)).toHaveCount(0);
  await confirmWithPassword(page);

  await expect(page.getByLabel(/Payable hours/)).toHaveValue("216");
  await expect(page.getByTestId("figure-amount")).toContainText("24,000.00");
  await page.getByLabel(/Payable hours/).fill("225");
  await expect(page.getByText("These hours differ from attendance, so a reason is needed.")).toBeVisible();
  await expect(page.getByTestId("figure-amount")).toContainText("25,000.00");
  await page.getByRole("button", { name: "Use attendance hours" }).click();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await verifyAttendance(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => state.saved.length).toBe(1);
  expect(state.saved[0]).toMatchObject({ bonus: 0, attendanceFingerprint: "test-fingerprint", expectedUpdatedAt: "" });
  // The rate comes from the salary configuration and is never sent from this dialog.
  expect([state.saved[0].fullDayRate, state.saved[0].increment]).toEqual([undefined, undefined]);
  expect(state.saved[0].payableHours).toBeUndefined();
});

test("a save after the password check has expired asks again, and history is shown", async ({ page }) => {
  const record = { employeeId: "e1", period: "2026-11", payBasis: "hours-v1", payableSeconds: 216 * HOUR, payableHours: 216, attendancePayableSeconds: 216 * HOUR, requiredSeconds: 225 * HOUR, shortfallSeconds: 9 * HOUR, fullDayRate: 1000, hourlyRate: 111.11, hoursAmount: 24000, increment: 0, total: 24000, paymentStatus: "Unpaid", updatedAt: "2026-12-01T10:00:00.000Z" };
  const state = await install(page, { record, expired: 1 });
  await open(page);
  await (await rowAction(page, "Edit")).click();
  await confirmWithPassword(page);
  await page.getByText("Change history").click();
  await expect(page.getByTestId("payroll-history")).toContainText("Payable hours: — → 216");
  await verifyAttendance(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await confirmWithPassword(page);
  await expect.poll(() => state.saved.length).toBe(1);
  expect(state.saved[0].expectedUpdatedAt).toBe("2026-12-01T10:00:00.000Z");
});
