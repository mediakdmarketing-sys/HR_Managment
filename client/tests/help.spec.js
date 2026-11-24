import { test, expect } from "@playwright/test";
import { HELP_TOPICS } from "../src/help/helpContent.js";

// The Help page: contents, search and layout. The API is a fake; nothing is sent.
const install = async (page, errors) => {
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (request.resourceType() === "eventsource") return route.abort();
    if (!["xhr", "fetch"].includes(request.resourceType())) return route.continue();
    const url = new URL(request.url());
    if (url.host !== "localhost:5000") return route.abort();
    const data = url.pathname === "/api/auth/me" ? { user: { id: "pw-hr", name: "Test HR", role: "HR" } } : url.pathname.endsWith("daily-reminder") ? { show: false } : [];
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
  });
};

test.describe.configure({ timeout: 90000 });

// The order of the module cards is the order of the sidebar, with "Getting started" last.
const MODULES = ["Dashboard", "Recruitment", "Employee Management", "Monthly Work Reports", "Attendance & Work Hours", "Leave Management", "Salary Terms", "Payroll & Payslips", "Letter Templates", "Expense Tracker", "Notifications", "Settings", "Getting started"];

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["laptop", { width: 1024, height: 768 }], ["tablet", { width: 768, height: 1024 }], ["phone", { width: 375, height: 667 }]]) {
  test(`${label}: modules, topics and search work without sideways scrolling`, async ({ page }) => {
    const errors = [];
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await page.setViewportSize(viewport);
    await install(page, errors);
    await page.goto("/help");
    await expect(page.getByRole("heading", { name: "Help", exact: true })).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId("help-modules").locator("button > span:nth-child(2) > span:first-child")).toHaveText(MODULES);
    expect(await sideways()).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/help/${label}.png` });

    await page.getByTestId("help-module-payroll").click();
    await expect(page).toHaveURL(/topic=payroll/);
    const topics = page.getByRole("navigation", { name: "Payroll & Payslips topics" });
    if (viewport.width >= 1024) await topics.getByRole("button", { name: "Salary confirmation" }).click();
    else await topics.getByRole("combobox").selectOption("salary-confirmation");
    await expect(page.getByTestId("help-salary-confirmation").getByRole("heading", { name: "Salary confirmation" })).toBeVisible();
    await page.getByText("It says “out of date”.").click();
    await expect(page.getByText("Payroll was saved again. Make a new statement.")).toBeVisible();
    expect(await sideways()).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/help/${label}-topic.png` });

    await page.getByRole("button", { name: /^Next:/ }).click();
    await expect(page.getByTestId("help-readiness")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("help-salary-confirmation")).toBeVisible();

    await page.getByRole("searchbox").fill("payslip download");
    await page.getByTestId("help-results").getByRole("button", { name: /Payslips/ }).first().click();
    await expect(page.locator("article")).toHaveCount(1);
    await page.getByRole("searchbox").fill("zebra crossing");
    await expect(page.getByText("No help topic matches.")).toBeVisible();
    await page.getByRole("button", { name: /clear/i }).click();
    await expect(page.locator("article")).toHaveCount(1);
    await page.getByRole("button", { name: "All help" }).click();
    await expect(page.getByTestId("help-modules")).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("every topic opens, its pictures load and its page link stays signed in", async ({ page }) => {
  test.setTimeout(240000);
  const errors = [];
  await install(page, errors);
  await page.goto("/help");
  await expect(page.getByTestId("help-modules")).toBeVisible({ timeout: 30000 });
  for (const topic of HELP_TOPICS) {
    // Moving inside the app, as the guide itself does: 55 full page loads would take minutes.
    await page.evaluate((id) => { window.history.pushState({}, "", `/help?topic=${id}`); window.dispatchEvent(new PopStateEvent("popstate")); }, topic.id);
    await expect(page.getByTestId(`help-${topic.id}`), topic.id).toBeVisible({ timeout: 30000 });
    for (const image of await page.locator("article img").all()) {
      await image.scrollIntoViewIfNeeded();
      await expect.poll(() => image.evaluate((node) => node.complete && node.naturalWidth), topic.id).toBeGreaterThan(0);
    }
  }
  await page.goto("/help?topic=expenses");
  await page.getByTestId("help-expenses").getByRole("link", { name: "Open this page" }).click();
  await expect(page).toHaveURL(/\/expenses$/);
  expect(errors).toEqual([]);
});
