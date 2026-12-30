import { test, expect } from "@playwright/test";

// The public Home page: navigation, layouts, themes and motion. Nothing may be asked of the API.
const open = async (page, { theme = "light", path = "/" } = {}) => {
  const seen = { calls: [], errors: [] };
  page.on("pageerror", (error) => seen.errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && seen.errors.push(message.text()));
  await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.host === "localhost:5000") {
      seen.calls.push(url.pathname);
      return route.abort();
    }
    return ["localhost", "127.0.0.1"].includes(url.hostname) || !url.protocol.startsWith("http") ? route.continue() : route.abort();
  });
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  return seen;
};
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const opacity = (locator) => locator.evaluate((node) => getComputedStyle(node).opacity);

test.describe.configure({ timeout: 90000 });

for (const [label, width, height] of [["desktop", 1440, 900], ["laptop", 1024, 768], ["tablet", 768, 1024], ["phone", 375, 812], ["small-phone", 320, 640]]) {
  for (const theme of ["light", "dark"]) {
    test(`${label} ${theme}: every section appears without sideways scrolling`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const seen = await open(page, { theme });
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      // Each section is revealed as it is reached.
      for (const item of await page.locator("[data-reveal]").all()) {
        await item.scrollIntoViewIfNeeded();
        await expect.poll(() => opacity(item)).toBe("1");
      }
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      await expect(page.locator("body")).not.toContainText(/user guide/i);
      expect(seen).toEqual({ calls: [], errors: [] });
    });
  }
}

test("desktop navigation marks the section being read, and every link and button works", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText(["Home", "Modules", "Workflow", "Features", "Security", "Help"]);
  for (const name of ["Modules", "Workflow", "Security", "Home"]) {
    await nav.getByRole("link", { name }).click();
    await expect(nav.getByRole("link", { name })).toHaveAttribute("aria-current", "location");
  }
  const footer = page.getByRole("navigation", { name: "Footer" });
  await expect(footer.getByRole("link")).toHaveText(["Home", "Help", "Login"]);
  for (const [area, name, url] of [["banner", "Login", /\/login$/], ["main", "Login", /\/login$/], ["main", "Help", /\/help$/], ["banner", "Help", /\/help$/], ["contentinfo", "Login", /\/login$/], ["contentinfo", "Help", /\/help$/]]) {
    await page.goto("/");
    await page.getByRole(area).getByRole("link", { name, exact: true }).click();
    await expect(page, `${area} ${name}`).toHaveURL(url);
  }
});

test("phone menu opens, goes to a section and closes", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);
  const button = page.getByRole("button", { name: "Open menu" });
  await button.click();
  const menu = page.getByRole("navigation", { name: "Menu" });
  await expect(menu.getByRole("link")).toHaveText(["Home", "Modules", "Workflow", "Features", "Security", "Help"]);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await button.click();
  await menu.getByRole("link", { name: "Workflow" }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => page.locator("#workflow").evaluate((node) => Math.round(node.getBoundingClientRect().top))).toBeLessThan(100);
  await button.click();
  await menu.getByRole("link", { name: "Help" }).click();
  await expect(page).toHaveURL(/\/help$/);
});

const running = (page) => page.evaluate(() => document.getAnimations().filter((item) => item.playState === "running").length);
// A fingerprint of what the falling background is showing.
const picture = (page) => page.getByTestId("falling-field").evaluate((canvas) => canvas.toDataURL());
const drawn = (page) => page.getByTestId("falling-field").evaluate((canvas) => canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data.filter((value, index) => index % 4 === 3 && value > 0).length);

for (const [label, width, height] of [["desktop", 1440, 900], ["phone", 390, 844]]) {
  test(`${label}: the background keeps falling, idle and after scrolling, without blocking clicks`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const seen = await open(page);
    expect(await running(page)).toBeGreaterThan(5);
    for (const where of [0, 1600]) {
      await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), where);
      expect(await drawn(page)).toBeGreaterThan(500);
      const before = await picture(page);
      await page.waitForTimeout(400);
      expect(await picture(page)).not.toBe(before);
    }
    await expect(page.getByTestId("falling-field")).toHaveCSS("pointer-events", "none");
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.getByRole("main").getByRole("link", { name: "Login", exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect(seen.errors).toEqual([]);
  });
}

test("with reduced motion everything holds still until the visitor presses Play, and the choice is kept", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  expect(await running(page)).toBe(0);
  for (const item of await page.locator("[data-reveal]").all()) expect(await opacity(item)).toBe("1");
  const still = await picture(page);
  await page.waitForTimeout(400);
  expect(await picture(page)).toBe(still);

  await page.getByRole("button", { name: "Play animations" }).click();
  await expect.poll(() => running(page)).toBeGreaterThan(5);
  await expect.poll(() => picture(page)).not.toBe(still);
  await page.reload();
  await expect(page.getByRole("button", { name: "Pause animations" })).toBeVisible();

  await page.getByRole("button", { name: "Pause animations" }).click();
  await expect.poll(() => running(page)).toBe(0);
});

// Screenshots for review, only when asked for: HOME_SHOTS=<folder> npx playwright test homepageDesign
test("screenshots for review", async ({ page }) => {
  const folder = process.env.HOME_SHOTS;
  test.skip(!folder, "set HOME_SHOTS to save pictures");
  test.setTimeout(180000);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const [name, width, height] of [["desktop", 1440, 900], ["mobile", 390, 844]]) {
    for (const theme of ["light", "dark"]) {
      await page.setViewportSize({ width, height });
      await open(page, { theme });
      await page.waitForTimeout(4500);
      await page.screenshot({ path: `${folder}/${name}-${theme}-first-screen.png` });
      // Visit each section so that it has appeared before the whole page is photographed.
      for (const item of await page.locator("[data-reveal]").all()) {
        await item.scrollIntoViewIfNeeded();
        await page.waitForTimeout(150);
      }
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${folder}/${name}-${theme}-full.png`, fullPage: true });
    }
  }
});
