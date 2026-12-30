import { test, expect } from "@playwright/test";

// Every HR page against a fake API with fictional rows: nothing wider than the screen, the header
// never on top of page controls, every control named, and dialogs usable by keyboard.
const LONG = "Ann Alexandra Fictional-Longsurname Wickramasinghe";
const employee = { id: "EMP001", name: LONG, email: "ann.alexandra.fictional.longsurname@example.test", role: "Employee", department: "Operations and Customer Support", status: "Active", countryCode: "LK", phone: "+94 77 000 0000", joiningDate: "2026-08-01" };
const ROUTES = ["/dashboard", "/profile", "/notifications", "/settings", "/employees", "/employees/EMP001", "/employees/EMP001/edit", "/work-reports", "/attendance", "/leave", "/performance", "/payslip", "/salary", "/templates", "/expenses", "/help", "/recruitment/overview", "/recruitment/jobs", "/recruitment/candidates"];

const install = async (page, errors) => {
  page.on("pageerror", (error) => errors.push(`${error.message} ${String(error.stack).split("\n")[1]?.trim() || ""}`));
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.host !== "localhost:5000") return url.host.startsWith("localhost") || url.host.startsWith("127.") ? route.continue() : route.abort();
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (url.pathname === "/api/users/options") return json({ roles: ["Employee"], departments: [employee.department], statuses: ["Active"], countries: [{ code: "LK", name: "Sri Lanka" }], banksByCountry: {}, assignedTeamLeads: [] });
    if (url.pathname === "/api/users/all") return json({ users: [employee], total: 1 });
    if (url.pathname === "/api/users/EMP001") return json(employee);
    if (url.pathname === "/api/recruitment/status") return json({ firebase: true, collections: [], cvReview: { configured: true }, aiSummary: { configured: true } });
    if (url.pathname.startsWith("/api/leaves/portal-links/")) return json({ status: "none", history: [] });
    if (/summar|count/i.test(url.pathname)) return json({ counts: [], jobs: [], rows: [] });
    return json([]);
  });
};

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
  test(`every page fits, is named and keeps the header clear (${label})`, async ({ page }) => {
    test.setTimeout(300000);
    await page.setViewportSize(viewport);
    const problems = [];
    const errors = [];
    await install(page, errors);
    for (const path of ROUTES) {
      await page.goto(path);
      try {
        await page.getByTestId("app-content").waitFor({ timeout: 15000 });
      } catch {
        problems.push(`${path}: no page (${errors.splice(0).join("; ").slice(0, 200)}) ${(await page.locator("body").innerText()).slice(0, 120)}`);
        continue;
      }
      await page.waitForTimeout(1200);
      const found = await page.evaluate(() => {
        const content = document.querySelector('[data-testid="app-content"]');
        const seen = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
        const describe = (element) => `${element.tagName.toLowerCase()}.${String(element.className).slice(0, 60)}`;
        const unnamed = [...document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea")].filter(seen).filter((element) => !(
          element.getAttribute("aria-label") || element.getAttribute("aria-labelledby") || element.title || element.textContent.trim()
          || element.labels?.length || element.placeholder || element.querySelector("img[alt]")));
        const bar = content?.querySelector(":scope > header");
        if (!bar) return { wide: 0, unnamed: [], covered: [], missing: true };
        const header = bar.getBoundingClientRect();
        const covered = [...content.querySelectorAll("button, a[href], input, select")].filter(seen).filter((element) => {
          if (element.closest("[data-testid=app-content] > header")) return false;
          const box = element.getBoundingClientRect();
          return box.top < header.bottom - 1 && box.bottom > header.top + 1 && box.right > header.right - 120;
        });
        return { wide: content.scrollWidth - content.clientWidth, unnamed: unnamed.map(describe), covered: covered.map(describe) };
      });
      if (found.missing) problems.push(`${path}: no header bar`);
      if (found.wide > 1) problems.push(`${path}: ${found.wide}px wider than the screen`);
      if (found.unnamed.length) problems.push(`${path}: unnamed ${found.unnamed.join(" | ")}`);
      if (found.covered.length) problems.push(`${path}: under the header ${found.covered.join(" | ")}`);
    }
    expect(problems).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("Tab stays inside an open dialog", async ({ page }) => {
  await install(page, []);
  await page.goto("/leave");
  await page.getByRole("button", { name: /Add leave request/i }).first().click({ timeout: 30000 });
  const dialog = page.getByRole("dialog", { name: "Add Leave Request" });
  await expect(dialog).toBeVisible();
  for (let step = 0; step < 14; step += 1) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
});

test("the employee table shows every column on a laptop screen", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await install(page, []);
  await page.goto("/employees");
  await expect(page.getByRole("cell", { name: employee.email })).toBeVisible({ timeout: 30000 });
  expect(await page.locator("table").first().evaluate((table) => table.scrollWidth - table.parentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test("a page that cannot be drawn says so instead of going blank", async ({ page }) => {
  await install(page, []);
  // Saved leave requests in a shape the page cannot read.
  await page.route("**/api/leaves**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true }) }));
  await page.goto("/leave");
  await expect(page.getByRole("alert").filter({ hasText: "This page could not be shown" })).toBeVisible({ timeout: 30000 });
  await page.unroute("**/api/leaves**");
  await page.getByRole("link", { name: "Dashboard" }).click();
  await expect(page.getByTestId("app-content")).toBeVisible();
});
