import { test, expect } from "@playwright/test";

// The user guide is public; every other HR page still asks for a sign-in. Nothing may be requested
// from the API by someone who is not signed in and only reads the guide.
const watch = async (page) => {
  const calls = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.host !== "localhost:5000") {
      return ["localhost", "127.0.0.1"].includes(url.hostname) || !url.protocol.startsWith("http") ? route.continue() : route.abort();
    }
    calls.push(url.pathname);
    return route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ success: false }) });
  });
  return { calls, errors };
};

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["tablet", { width: 768, height: 1024 }], ["phone", { width: 375, height: 667 }]]) {
  test(`${label}: the guide opens without signing in, from Home and Login`, async ({ page }) => {
    const { calls, errors } = await watch(page);
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await page.setViewportSize(viewport);

    await page.goto("/");
    await page.getByRole("link", { name: "Help", exact: true }).filter({ visible: true }).first().click();
    await expect(page).toHaveURL(/\/help$/);
    await expect(page.getByRole("heading", { name: "Help", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Logout" })).toHaveCount(0);
    expect(await sideways()).toBeLessThanOrEqual(0);

    await page.getByTestId("help-module-employees").click();
    await expect(page.locator("article")).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Open this page" })).toHaveCount(0);
    expect(await sideways()).toBeLessThanOrEqual(0);

    await page.getByRole("banner").getByRole("link", { name: "Login" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByRole("link", { name: "Help", exact: true }).click();
    await expect(page.getByTestId("help-modules")).toBeVisible();
    // Narrow screens keep the header links in its menu.
    const menu = page.getByRole("button", { name: "Open menu" });
    if (await menu.isVisible()) await menu.click();
    await page.getByRole("banner").getByRole("link", { name: "Home", exact: true }).click();
    await expect(page).toHaveURL(/\/$/);

    expect(calls).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("HR pages still ask for a sign-in", async ({ page }) => {
  await watch(page);
  test.setTimeout(120000);
  for (const path of ["/dashboard", "/employees", "/employees/EMP001", "/attendance", "/leave", "/salary", "/payslip", "/templates", "/expenses", "/settings", "/notifications", "/profile", "/work-reports", "/recruitment/overview"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/login$/);
  }
});

test("an old, expired sign-in still reads the public guide", async ({ page }) => {
  const { calls } = await watch(page);
  await page.addInitScript(() => {
    localStorage.setItem("token", "expired");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", "1");
  });
  await page.goto("/help");
  await expect(page.getByTestId("help-modules")).toBeVisible();
  await expect(page.getByText("Test HR")).toHaveCount(0);
  expect(calls).toEqual([]);
});
