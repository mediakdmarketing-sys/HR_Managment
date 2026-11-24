import { test, expect } from "@playwright/test";
import { confirmWithPassword, fakePasswordCheck } from "./support.payroll.js";

// The attendance review, the confirmed salary and the scrolling of the Payroll screen, against a fake API.
// All data is made up.

const HOUR = 3600;
const dates = Array.from({ length: 30 }, (_, index) => `2026-11-${String(index + 1).padStart(2, "0")}`).filter((date) => new Date(`${date}T00:00:00Z`).getUTCDay() !== 0);
const day = (date, kind, payable, over = {}) => ({ date, kind, status: "Present", clockIn: "8:00 AM", clockOut: "6:00 PM", productiveHours: payable / HOUR, workedSeconds: payable, payableSeconds: payable, note: "", ...over });
const days = dates.map((date, index) => {
  if (index === 1 || index === 2) return day(date, "short", 4 * HOUR, { clockOut: "12:00 PM" });
  if (index === 3) return day(date, "leave_day", 0, { clockIn: "", clockOut: "" });
  if (index === 4) return day(date, "leave_day", 0, { clockIn: "", clockOut: "", note: "Approved leave, unpaid" });
  if (index === 5) return day(date, "paid_leave", 9 * HOUR, { clockIn: "", clockOut: "", note: "Cultural holiday" });
  if (index === 6) return day(date, "unverified", 0, { clockOut: "" });
  return day(date, "full", 9 * HOUR);
});
const payable = days.reduce((sum, item) => sum + item.payableSeconds, 0);
const sheet = { days, fingerprint: "review", counts: { recordedDays: 22, workingDays: dates.length, missingDays: 1, leaveDays: 2, paidLeaveDays: 1, fullDays: 19, shortDays: 2, workedSeconds: payable, requiredSeconds: dates.length * 9 * HOUR, payableSeconds: payable, shortfallSeconds: dates.length * 9 * HOUR - payable } };
const person = (index, over = {}) => ({
  id: `e${index}`, name: `Test Person ${index} With A Rather Long Name`, email: `very.long.address.for.person.number.${index}@example.test`, department: "Digital Marketing", status: "Active", record: null, payslipNumber: "",
  attendanceSheet: sheet, draftPay: { requiredSeconds: sheet.counts.requiredSeconds, workedSeconds: payable, payableSeconds: payable, shortfallSeconds: sheet.counts.shortfallSeconds, fullDayRate: 900, hourlyRate: 100, total: payable / 36 },
  suggested: { fullDayRate: 900, increment: 0, rateFrom: "2026-10" },
  confirmedSalary: { confirmed: true, amount: 40000, currency: "LKR", effectiveFromMonth: "2026-10", note: "" }, ...over,
});
const people = [
  person(1),
  person(2, { confirmedSalary: { confirmed: false, note: "No salary has been entered for this month." }, suggested: { fullDayRate: null, increment: 0, rateFrom: "" } }),
  ...Array.from({ length: 10 }, (_, index) => person(index + 3)),
];

const install = async (page) => {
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
    if (request.method() === "PUT") { state.saved.push(request.postDataJSON()); return json({ total: 1, payslipNumber: "T-1" }); }
    if (url.pathname === "/api/payroll") return json({ period: "2026-11", employees: people });
    return json([]);
  });
  await fakePasswordCheck(page);
  await page.goto("/payslip");
  await page.getByLabel("Pay period").fill("2026-11");
  return state;
};

const rowOf = (page, id) => page.getByTestId(`payroll-row-${id}`);
const edit = async (page, id) => {
  await rowOf(page, id).getByRole("button", { name: "Add", exact: true }).click({ timeout: 25000 });
  await confirmWithPassword(page);
  return page.getByRole("dialog", { name: /Add payroll/ });
};

test("the counts come from attendance; HR classifies short days, corrects a count with a reason and confirms", async ({ page }) => {
  const state = await install(page);
  await expect(rowOf(page, "e1").getByTestId("review-e1")).toHaveText("Needs HR Review", { timeout: 25000 });
  const dialog = await edit(page, "e1");
  for (const [key, value] of [["full", 19], ["short", 2], ["missing", 1], ["unpaidLeave", 1], ["paidLeave", 1], ["noClockOut", 1], ["absent", 0]]) {
    await expect(dialog.getByTestId(`count-${key}`)).toHaveText(String(value));
  }
  await expect(dialog.getByTestId("review-status")).toHaveText("Needs HR Review");
  await expect(dialog.getByTestId("dates-noClockOut")).toContainText("Not paid");
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const confirm = dialog.getByLabel("I have checked the attendance and these figures");
  await expect(confirm).toBeDisabled();
  await expect(dialog.getByLabel("Verified half days")).toHaveValue("0");
  await dialog.getByLabel(`Classification for ${dates[1]}`).selectOption("half_day");
  await dialog.getByLabel(`Classification for ${dates[2]}`).selectOption("short_day");
  await expect(dialog.getByLabel("Verified half days")).toHaveValue("1");
  const amount = await dialog.getByTestId("figure-amount").innerText();
  await confirm.check();
  await expect(dialog.getByTestId("review-status")).toHaveText("HR Verified");
  await expect(save).toBeEnabled();
  // Correcting a count asks for confirmation again and for a reason; the amount does not move.
  await dialog.getByLabel("Verified full days").fill("20");
  await expect(confirm).not.toBeChecked();
  await confirm.check();
  await expect(save).toBeDisabled();
  await dialog.getByLabel(/Reason for this change/).fill("Paper timesheet shows a full day.");
  await expect(dialog.getByTestId("figure-amount")).toHaveText(amount);
  await save.click();
  await expect.poll(() => state.saved.length).toBe(1);
  expect(state.saved[0].verification).toEqual({ confirmed: true, classifications: { [dates[1]]: "half_day", [dates[2]]: "short_day" }, fullDays: 20, halfDays: 1 });
  expect(state.saved[0].correctionReason).toBe("Paper timesheet shows a full day.");
});

test("the confirmed salary is shown with its month; without one, and without a rate, nothing is invented", async ({ page }) => {
  await install(page);
  await expect(rowOf(page, "e1").getByTestId("confirmed-salary")).toContainText("40,000.00", { timeout: 25000 });
  await expect(rowOf(page, "e1").getByTestId("confirmed-salary")).toContainText("from October 2026");
  await expect(rowOf(page, "e2").getByTestId("confirmed-salary")).toHaveText("Salary Not Confirmed");
  const dialog = await edit(page, "e2");
  await expect(dialog.getByTestId("rate-missing")).toContainText("Rate not set");
  await expect(dialog.getByRole("link", { name: "Set Full Day Rate" })).toHaveAttribute("href", "/salary?employee=e2");
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});

for (const [width, height] of [[1366, 633], [1920, 960], [768, 900], [375, 700]]) {
  test(`at ${width}×${height} the page and the editor scroll to everything, with nothing cut off or sideways`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await install(page);
    await expect(rowOf(page, "e1")).toBeVisible({ timeout: 25000 });
    const sideways = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="app-content"], [role="dialog"] > div, html')].filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => node.outerHTML.slice(0, 80)));
    expect(await sideways()).toEqual([]);
    const next = page.getByRole("button", { name: "Next", exact: true });
    await next.scrollIntoViewIfNeeded();
    await expect(next).toBeInViewport();
    await rowOf(page, "e1").scrollIntoViewIfNeeded();
    const dialog = await edit(page, "e1");
    // The heading and the buttons stay on screen; only the middle scrolls, and there is one scroll area.
    const heading = dialog.getByRole("heading", { name: /Add payroll/ });
    await expect(heading).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeInViewport({ ratio: 1 });
    expect(await dialog.evaluate((node) => [...node.querySelectorAll("*")].filter((item) => /auto|scroll/.test(getComputedStyle(item).overflowY) && item.scrollHeight > item.clientHeight + 1).length)).toBe(1);
    expect(await sideways()).toEqual([]);
    const last = dialog.getByText("Use the optional Excel workbook salary breakdown");
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await expect(heading).toBeInViewport({ ratio: 1 });
    const firstDay = dialog.getByTestId(`day-${dates[0]}`);
    await firstDay.scrollIntoViewIfNeeded();
    await expect(firstDay).toBeInViewport();
    await dialog.getByLabel("Bonus (LKR, fixed)").scrollIntoViewIfNeeded();
    await expect(dialog.getByLabel("Bonus (LKR, fixed)")).toBeInViewport();
    await page.screenshot({ path: `test-results/payroll-editor-${width}.png` });
  });
}
