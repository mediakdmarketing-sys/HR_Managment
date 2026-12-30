import { test, expect } from "@playwright/test";

// The sidebar is tested in a real browser with a fake HR session. Every API and Firebase
// request is answered locally, so no backend, real account or real data is involved.
const HR_LINKS = [
  ["/employees", "Employee Management"],
  ["/work-reports", "Monthly Work Reports"],
  ["/attendance", "Attendance & Work Hours"],
  ["/leave", "Leave Management"],
  ["/payslip", "Payroll & Payslips"],
  ["/templates", "Letter Templates"],
  ["/expenses", "Expense Tracker"],
  ["/notifications", "Notifications"],
  ["/settings", "Settings"],
  ["/dashboard", "Dashboard"],
];

const startHrSession = async (page, { collapsed } = {}) => {
  await page.addInitScript((collapsedValue) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
    if (collapsedValue !== undefined) localStorage.setItem("sidebar-collapsed", collapsedValue);
    else localStorage.removeItem("sidebar-collapsed");
  }, collapsed);
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = request.url();
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.includes("/src/") || url.includes("/node_modules/") || url.includes("/@")) {
      return route.continue();
    }
    if (!url.startsWith("http://127.0.0.1:5173") && !url.startsWith("http://localhost:5000")) return route.abort();
    const path = new URL(url).pathname;
    // Empty responses in the shape each endpoint really returns.
    const data = path.endsWith("/api/payroll") ? { period: "2026-11", employees: [] }
      : path.endsWith("/api/users/all") ? { users: [], total: 0, page: 1, pages: 1 }
        : path.endsWith("/api/users/options") ? { countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] }
          : /\/api\/(templates\/|recruitment\/status|users\/[^/]+\/photo)/.test(path) ? {}
            : [];
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
  });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error.message}`));
  return pageErrors;
};
// sr-only labels are 1px wide: still announced by screen readers, but not visible.
const visuallyHidden = async (locator) => (await locator.boundingBox())?.width <= 1;

const sidebar = (page) => page.locator("#app-sidebar");
const content = (page) => page.getByTestId("app-content");
const widthOf = (locator) => locator.evaluate((element) => element.getBoundingClientRect().width);
const marginOf = (locator) => locator.evaluate((element) => parseFloat(getComputedStyle(element).marginLeft));
const settle = (page) => page.waitForTimeout(400); // longer than the 300 ms transition

test.describe("desktop sidebar", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("collapses to icons, shifts content, and remembers the choice", async ({ page }) => {
    await startHrSession(page);
    await page.goto("/settings");
    // The Vite dev server can take several seconds to serve a cold page.
    await expect(sidebar(page)).toBeVisible({ timeout: 20000 });
    expect(await widthOf(sidebar(page))).toBe(256);
    expect(await marginOf(content(page))).toBe(256);
    await expect(sidebar(page).getByText("Employee Management", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await settle(page);
    expect(await widthOf(sidebar(page))).toBe(80);
    expect(await marginOf(content(page))).toBe(80);
    await expect(sidebar(page)).toHaveAttribute("data-collapsed", "true");
    // Labels are hidden visually but remain the links' accessible names.
    expect(await visuallyHidden(sidebar(page).getByText("Employee Management", { exact: true }))).toBe(true);
    await expect(sidebar(page).getByRole("link", { name: "Employee Management" })).toHaveAttribute("title", "Employee Management");

    await page.reload();
    await settle(page);
    expect(await widthOf(sidebar(page))).toBe(80);

    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await settle(page);
    expect(await widthOf(sidebar(page))).toBe(256);
    expect(await marginOf(content(page))).toBe(256);
    expect(await page.evaluate(() => localStorage.getItem("sidebar-collapsed"))).toBe("0");
  });

  for (const collapsed of [false, true]) {
    test(`every HR link navigates and shows the active indicator (${collapsed ? "collapsed" : "expanded"})`, async ({ page }) => {
      const pageErrors = await startHrSession(page, { collapsed: collapsed ? "1" : "0" });
      await page.goto("/settings");
      for (const [path, label] of HR_LINKS) {
        await sidebar(page).getByRole("link", { name: label, exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`${path}$`));
        await expect(sidebar(page).getByRole("link", { name: label, exact: true })).toHaveClass(/bg-teal-50/);
        await expect(sidebar(page)).toHaveAttribute("data-collapsed", collapsed ? "true" : "false");
        const visibleLabel = sidebar(page).getByText(label, { exact: true });
        // Each page mounts its own layout, so measure once the new sidebar has rendered.
        await expect.poll(() => visuallyHidden(visibleLabel), { message: `${label} label hidden` }).toBe(collapsed);
      }
      expect(pageErrors).toEqual([]);
    });
  }

  test("recruitment opens its sub-menu, expanding a collapsed sidebar first", async ({ page }) => {
    await startHrSession(page, { collapsed: "1" });
    await page.goto("/settings");
    await sidebar(page).getByRole("button", { name: "Recruitment" }).click();
    await settle(page);
    expect(await widthOf(sidebar(page))).toBe(256);
    await expect(sidebar(page).getByRole("button", { name: "Recruitment" })).toHaveAttribute("aria-expanded", "true");
    await expect(sidebar(page).getByRole("link", { name: "Overview", exact: true })).toBeVisible();
  });

  test("no horizontal page scroll in either state", async ({ page }) => {
    await startHrSession(page);
    await page.goto("/settings");
    for (const name of ["Collapse sidebar", "Expand sidebar"]) {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      await page.getByRole("button", { name }).click();
      await settle(page);
    }
  });
});

test.describe("mobile sidebar", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("is a drawer that opens, closes and ignores the desktop collapsed setting", async ({ page }) => {
    await startHrSession(page, { collapsed: "1" });
    await page.goto("/settings");
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeHidden();
    const box = await sidebar(page).boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(0); // off-screen
    expect(await marginOf(content(page))).toBe(0);

    const menu = page.getByRole("button", { name: "Open navigation menu" });
    await menu.click();
    await settle(page);
    expect((await sidebar(page).boundingBox()).x).toBe(0);
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    // Full labels show in the drawer even though desktop is set to collapsed.
    await expect(sidebar(page).getByText("Employee Management", { exact: true })).toBeVisible();

    await page.keyboard.press("Escape");
    await settle(page);
    expect((await sidebar(page).boundingBox()).x).toBeLessThan(0);

    await menu.click();
    await settle(page);
    await page.mouse.click(380, 400); // overlay, outside the drawer
    await settle(page);
    expect((await sidebar(page).boundingBox()).x).toBeLessThan(0);

    await menu.click();
    await settle(page);
    await sidebar(page).getByRole("link", { name: "Attendance & Work Hours" }).click();
    await expect(page).toHaveURL(/\/attendance$/);
    await settle(page);
    expect((await sidebar(page).boundingBox()).x).toBeLessThan(0);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
