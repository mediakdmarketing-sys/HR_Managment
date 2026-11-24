import { test, expect } from "@playwright/test";
import { rowAction } from "./support/rowAction.js";

// Salary confirmation screens: HR's dialog and the employee's private page. The API is a fake, every
// person is fictional and nothing is sent.
const employee = { id: "EMP901", name: "Nila Fictional", email: "nila@example.test", department: "SEO", designation: "Analyst", countryCode: "LK", countryOfEmployment: "Sri Lanka" };
const record = { period: "2026-12", payBasis: "hours-v2", total: 1750, hoursAmount: 1700, bonus: 50, fullDayRate: 900, payableHours: 17, legacyCurrency: "LKR", paymentStatus: "Unpaid", updatedAt: "v1" };
const statement = {
  period: "2026-12", currency: "LKR",
  employee: { id: "EMP901", name: "Nila Fictional", designation: "Analyst", department: "SEO", employmentCountry: "Sri Lanka" },
  attendance: { scheduledWorkingDays: 27, recordedDays: 2, fullDays: 1, halfDays: 0, shortDays: 1, absentDays: 0, paidLeaveDays: 1, unpaidLeaveDays: 0, missingDays: 24, daysNeedingReview: 0, productiveHours: 17, breakHours: 2, shortfallHours: 1 },
  days: [
    { date: "2026-12-01", day: "Tuesday", status: "Present", clockIn: "08:00", clockOut: "18:00", breakHours: 1, productiveHours: 9, result: "Full day", note: "" },
    { date: "2026-12-02", day: "Wednesday", status: "Present", clockIn: "08:00", clockOut: "17:00", breakHours: 1, productiveHours: 8, result: "Short day", note: "" },
  ],
  salary: { basis: "Full Day Rate (paid for payable hours)", monthlySalary: null, fullDayRate: 900, hourlyRate: 100, payableHours: 17, fullDaysPaid: 1, earnings: [{ label: "Pay for payable hours", amount: 1700 }, { label: "Bonus", amount: 50 }], deductions: [], netPay: 1750, totalEarnings: 1750, totalDeductions: 0 },
};
const TOKEN = "t".repeat(43);

const install = async (page, state) => {
  state.errors = [];
  state.posts = [];
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.resourceType() === "eventsource") return route.abort();
    if (!["xhr", "fetch"].includes(request.resourceType())) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const at = url.pathname.replace(/\/$/, "");
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ success: status < 400, data }) });
    const post = request.method() === "POST";
    if (post) state.posts.push({ at, body: request.postDataJSON() });
    if (at === "/api/auth/me") return json({ user: { id: "pw-hr", name: "Test HR", role: "HR" } });
    if (at.endsWith("daily-reminder")) return json({ show: false });
    if (at === "/api/payroll") return json({ period: url.searchParams.get("period"), employees: [{ ...employee, record, confirmation: state.confirmation && { status: state.confirmation.status, outdated: false }, paymentHold: "", suggested: { fullDayRate: 900, increment: 0 } }] });
    const hr = at.match(/^\/api\/payroll\/EMP901\/[\d-]+\/confirmation(?:\/(\w+))?$/);
    if (hr) {
      const action = hr[1];
      if (post) {
        const next = { send: "Pending Employee Confirmation", cancel: "Draft", startReview: "Under HR Review", resolve: "Resolved", markReady: "Ready for Finalization" }[action] || "Draft";
        state.confirmation = { ...state.confirmation, status: next, version: 1, statement, sentAt: "2027-01-02T10:00:00.000Z", expired: false, outdated: false, ...(action === "resolve" ? { resolution: { note: request.postDataJSON().note, by: "Test HR", at: "2027-01-03T10:00:00.000Z" } } : {}) };
      }
      return json({ confirmation: state.confirmation || null, history: [], problem: "" });
    }
    if (at === "/api/salary-confirmation/request-code") return json({ message: "If this link is valid, a code has been sent." });
    if (at === "/api/salary-confirmation/verify") return json({ session: "s".repeat(43) });
    if (at === "/api/salary-confirmation/me") return json({ status: state.answer ? "answered" : "Pending Employee Confirmation", statement, response: state.answer || null, resolution: null, outdated: false, canRespond: !state.answer });
    if (at === "/api/salary-confirmation/respond") { state.answer = { ...request.postDataJSON(), at: "2027-01-02T11:00:00.000Z" }; return json({ status: "ok" }); }
    return json([]);
  });
};
const signedIn = (page) => page.addInitScript(() => {
  localStorage.setItem("token", "playwright-fake-token");
  localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
  localStorage.setItem("sessionStartedAt", String(Date.now()));
});
const openDialog = async (page) => {
  await page.goto("/payslip");
  await page.getByLabel("Pay period").fill("2026-12");
  await (await rowAction(page, "Salary confirmation", page.getByTestId("payroll-row-EMP901"))).click();
  return page.getByRole("dialog", { name: "Salary confirmation" });
};

test.describe.configure({ timeout: 90000 });

test("HR generates, previews and sends a statement", async ({ page }) => {
  const state = {};
  await page.setViewportSize({ width: 1366, height: 900 });
  await signedIn(page);
  await install(page, state);
  const dialog = await openDialog(page);
  await expect(dialog.getByTestId("confirmation-status")).toContainText("Not generated", { timeout: 30000 });
  await dialog.getByRole("button", { name: "Generate Salary Confirmation" }).click();
  await expect(dialog.getByTestId("statement-net")).toContainText("1,750.00");
  await expect(dialog.getByTestId("salary-statement")).toContainText("Short day");
  await page.screenshot({ path: "test-results/confirmation/hr-preview.png" });
  expect(state.posts.filter((item) => item.at.endsWith("/send"))).toHaveLength(0);
  await dialog.getByRole("button", { name: "Send for Employee Review" }).click();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(dialog.getByTestId("confirmation-status")).toContainText("Pending Employee Confirmation");
  await expect(dialog.getByRole("button", { name: "Cancel request" })).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).last().click();
  await expect(page.getByTestId("confirmation-EMP901")).toHaveText("Pending Employee Confirmation");
  expect(state.errors).toEqual([]);
});

test("HR reviews and resolves a dispute", async ({ page }) => {
  const state = { confirmation: { status: "Disputed by Employee", version: 1, statement, response: { decision: "dispute", comment: "2 December was a full day", by: "Nila Fictional", at: "2027-01-02T11:00:00.000Z" } } };
  await page.setViewportSize({ width: 1366, height: 900 });
  await signedIn(page);
  await install(page, state);
  const dialog = await openDialog(page);
  await expect(dialog.getByTestId("employee-answer")).toContainText("2 December was a full day", { timeout: 30000 });
  await page.screenshot({ path: "test-results/confirmation/hr-dispute.png" });
  await dialog.getByRole("button", { name: "Start HR review" }).click();
  const resolve = dialog.getByRole("button", { name: "Mark resolved" });
  await expect(resolve).toBeDisabled();
  await dialog.getByLabel("What was checked or changed").fill("Checked the clock-out; 8 hours is right.");
  await resolve.click();
  await dialog.getByRole("button", { name: "Mark ready for finalization" }).click();
  await expect(dialog.getByTestId("confirmation-status")).toContainText("Ready for Finalization");
  expect(state.errors).toEqual([]);
});

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
  test(`the employee opens the link, reads the statement and answers (${label})`, async ({ page }) => {
    const state = {};
    await page.setViewportSize(viewport);
    await install(page, state);
    await page.goto(`/salary-confirmation#t=${TOKEN}`);
    await page.getByRole("button", { name: "Email me a code" }).click();
    await page.getByLabel("6-digit code").fill("123456");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByTestId("statement-net")).toContainText("1,750.00");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/confirmation/employee-${label}.png`, fullPage: true });
    if (label === "desktop") {
      await page.getByRole("button", { name: "Confirm – details are correct" }).click();
      await expect(page.getByRole("status")).toContainText("You confirmed");
    } else {
      await page.getByRole("button", { name: "Report an issue / Dispute" }).click();
      await page.getByLabel("What is wrong?").fill("2 December was a full day");
      await page.getByRole("button", { name: "Send issue to HR" }).click();
      await expect(page.getByRole("status")).toContainText("You reported an issue");
    }
    await expect(page.getByRole("button", { name: /Confirm –|Report an issue/ })).toHaveCount(0);
    expect(state.errors).toEqual([]);
  });
}
