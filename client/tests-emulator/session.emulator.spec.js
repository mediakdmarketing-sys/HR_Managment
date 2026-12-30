import { test, expect } from "@playwright/test";

// Signing out and changing the password in a real browser, with the app's real sign-in code against
// the local Firebase EMULATORS (project "demo-hrms-test"). Fictional people only; every request
// that is not to this computer is blocked.
//
// Run with: npm run test:e2e:emulator
const API = "http://localhost:5055";
const PASSWORD = "Test-pass-12345";

const localOnly = (page) => page.route("**/*", (route) => (["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort()));
const signIn = async (page, password = PASSWORD) => {
  await localOnly(page);
  await page.goto("/login");
  await page.getByPlaceholder("Email Address").fill("hana@example.test");
  await page.getByPlaceholder("Password").fill(password);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/, { timeout: 30000 });
};
const storedToken = (page) => page.evaluate(() => localStorage.getItem("token"));
const apiStatus = async (token) => (await fetch(`${API}/api/users/all`, { headers: { Authorization: `Bearer ${token}` } })).status;
// Revocation times are whole seconds: leave one between signing in and ending the session.
const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1100));

test.beforeEach(async () => {
  expect((await fetch(`${API}/__test/reset`, { method: "POST" })).ok).toBe(true);
});

test("logging out ends the session on the server, here and in another browser", async ({ page, browser }) => {
  await signIn(page);
  const second = await browser.newContext({ baseURL: "http://localhost:5199" });
  const other = await second.newPage();
  await signIn(other);
  const [mine, theirs] = [await storedToken(page), await storedToken(other)];
  expect([await apiStatus(mine), await apiStatus(theirs)]).toEqual([200, 200]);
  await nextSecond();

  const logoutRequest = page.waitForRequest((request) => request.url() === `${API}/api/auth/logout` && request.method() === "POST");
  await page.getByRole("button", { name: "Logout" }).click();
  await page.getByRole("button", { name: "Yes, log out" }).click();
  expect((await logoutRequest).headers().authorization).toMatch(/^Bearer /);
  await expect(page).toHaveURL(/login/);
  expect(await storedToken(page)).toBeNull();
  expect([await apiStatus(mine), await apiStatus(theirs)]).toEqual([401, 401]);

  // The other browser is sent to sign in on its next request.
  await other.goto("/employees");
  await expect(other).toHaveURL(/login/, { timeout: 30000 });
  await second.close();
});

test("changing the password keeps this browser signed in and ends the others", async ({ page, browser }) => {
  await signIn(page);
  const second = await browser.newContext({ baseURL: "http://localhost:5199" });
  const other = await second.newPage();
  await signIn(other);
  const theirs = await storedToken(other);
  await nextSecond();

  await page.goto("/profile");
  await page.getByRole("button", { name: "Change password" }).click();
  const dialog = page.getByRole("dialog", { name: "Change password" });
  await dialog.getByLabel("Current password").fill(PASSWORD);
  await dialog.getByLabel("New password", { exact: true }).fill("New-pass-67890");
  await dialog.getByLabel("Confirm new password").fill("New-pass-67890");
  await dialog.locator("button[type=submit]").click();
  await expect(dialog).toBeHidden({ timeout: 30000 });

  expect(await apiStatus(theirs)).toBe(401);
  expect(await apiStatus(await storedToken(page))).toBe(200);
  await page.goto("/employees");
  await expect(page.getByRole("link", { name: "Quin Clean" })).toBeVisible({ timeout: 30000 });
  await second.close();
});
