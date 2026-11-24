import { test, expect } from "@playwright/test";
import fs from "node:fs";

// Each HR user's time zone is their own: two fictional HR admins, the app's real sign-in and routes,
// real Firestore documents on the local Firebase EMULATORS. No request leaves this computer.
//
// Run with: npm run test:e2e:emulator
const API = "http://localhost:5055";
const PASSWORD = "Test-pass-12345";
const HANA = "hana@example.test";
const HUGO = "hugo@example.test";
const LK = "Asia/Colombo";
const NY = "America/New_York";
const SHOTS = process.env.SHOTS_DIR || "test-results/timezone";

const localOnly = (page) => page.route("**/*", (route) => (["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort()));
const signIn = async (page, email) => {
  await localOnly(page);
  await page.goto("/login");
  await page.getByPlaceholder("Email Address").fill(email);
  await page.getByPlaceholder("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/, { timeout: 30000 });
};
const logOut = async (page) => {
  await page.getByRole("button", { name: "Logout" }).click();
  await page.getByRole("button", { name: "Yes, log out" }).click();
  await expect(page).toHaveURL(/login/);
  // Firebase ends sessions by whole seconds: leave one before the next sign-in.
  await page.waitForTimeout(1100);
};
const tokenOf = (page) => page.evaluate(() => localStorage.getItem("token"));
const call = (token, path, options = {}) => fetch(`${API}/api/auth${path}`, { ...options, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
const savedZone = async (page) => (await (await call(await tokenOf(page), "/me")).json()).data.user.timeZone;
const clock = (page, zone) => page.getByTestId(`clock-${zone}`);
const expectZone = async (page, zone) => {
  await expect(clock(page, zone)).toHaveAttribute("aria-checked", "true", { timeout: 30000 }); // after a reload the sign-in is checked first
  await expect(clock(page, zone === LK ? NY : LK)).toHaveAttribute("aria-checked", "false");
};
const choose = async (page, zone) => {
  const saved = page.waitForResponse((response) => response.url() === `${API}/api/auth/me/time-zone` && response.ok());
  await clock(page, zone).click();
  await saved;
};
const state = async () => (await fetch(`${API}/__test/state`)).json();

test.beforeAll(() => fs.mkdirSync(SHOTS, { recursive: true }));
test.beforeEach(async () => {
  expect((await fetch(`${API}/__test/reset`, { method: "POST" })).ok).toBe(true);
});

test("two HR users keep their own time zone through sign-out, sign-in and a fresh browser", async ({ page, browser }) => {
  test.setTimeout(180000);
  const before = await state();

  await signIn(page, HANA);
  await expectZone(page, NY); // the default
  await choose(page, LK);
  await expect(page.getByText("Saved. The HRMS now shows Sri Lanka Time for you.")).toBeVisible();
  await expectZone(page, LK);
  await page.screenshot({ path: `${SHOTS}/hana-sri-lanka-selected.png` });
  await page.reload();
  await expectZone(page, LK);

  // The same choice everywhere, without being asked again.
  await page.goto("/attendance");
  await expect(page.getByTestId("display-time-zone")).toHaveValue(LK);
  await page.goto("/settings/general");
  await expect(page.getByRole("combobox", { name: "Your time zone" })).toHaveValue(LK);
  await page.screenshot({ path: `${SHOTS}/settings-sri-lanka.png` });
  await page.goto("/dashboard");
  await logOut(page);

  // The second user on the same computer does not inherit it.
  await signIn(page, HUGO);
  await expectZone(page, NY);
  await choose(page, LK);
  await choose(page, NY);
  await expectZone(page, NY);
  await page.screenshot({ path: `${SHOTS}/hugo-new-york-selected.png` });
  await logOut(page);

  await signIn(page, HANA);
  await expectZone(page, LK);
  await logOut(page);
  await signIn(page, HUGO);
  await expectZone(page, NY);
  await logOut(page);

  // A browser with nothing stored (as after a restart or on another computer).
  const fresh = await browser.newContext({ baseURL: "http://localhost:5199" });
  const other = await fresh.newPage();
  await signIn(other, HANA);
  await expectZone(other, LK);
  // Both signed in at once: a change by one leaves the other alone.
  await signIn(page, HUGO);
  await choose(page, LK);
  await choose(page, NY);
  await other.reload();
  await expectZone(other, LK);
  expect(await savedZone(other)).toBe(LK);
  expect(await savedZone(page)).toBe(NY);
  await fresh.close();

  // Changing the choice altered no attendance, payroll or account data.
  const after = await state();
  expect(after.attendanceDocs).toEqual(before.attendanceDocs);
  expect(after.payroll).toEqual(before.payroll);
  expect(after.employees).toEqual(before.employees);
});

test("the server changes only the signed-in user's own choice and accepts only the two zones", async ({ page, browser }) => {
  await signIn(page, HANA);
  const second = await browser.newContext({ baseURL: "http://localhost:5199" });
  const other = await second.newPage();
  await signIn(other, HUGO);
  const [hana, hugo] = [await tokenOf(page), await tokenOf(other)];
  const put = (token, body) => call(token, "/me/time-zone", { method: "PUT", body: JSON.stringify(body) });

  // Naming another account in the request does nothing: only the signed-in one is written.
  expect((await put(hugo, { timeZone: LK, id: "HR1", userId: "HR1", uid: "HR1" })).status).toBe(200);
  expect([await savedZone(page), await savedZone(other)]).toEqual([NY, LK]);
  for (const timeZone of ["Europe/Paris", "+05:30", "", null, { zone: LK }]) expect((await put(hana, { timeZone })).status).toBe(400);
  expect((await put(null, { timeZone: LK })).status).toBe(401);
  expect(await savedZone(page)).toBe(NY);
  await second.close();
});

test("a choice that cannot be saved is put back and said so", async ({ page }) => {
  await signIn(page, HANA);
  await expectZone(page, NY);
  await page.route(`${API}/api/auth/me/time-zone`, (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ success: false, message: "Your time zone could not be saved." }) }) : route.continue()));
  await clock(page, LK).click();
  await expect(page.getByText("Your time zone could not be saved.")).toBeVisible();
  await expectZone(page, NY);
  expect(await savedZone(page)).toBe(NY);
});

test("the clocks show both offices on screen sizes from phone to desktop", async ({ page }) => {
  await signIn(page, HANA);
  for (const [width, height] of [[1440, 900], [768, 1024], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.reload(); // as opened on that screen, not mid-resize
    const clocks = page.getByTestId("office-clocks");
    await expect(clocks).toBeVisible({ timeout: 30000 });
    await expect(page.getByText("Total headcount")).toBeVisible();
    await expect(clocks).toContainText("Asia/Colombo · SLST · UTC+05:30");
    await expect(clocks).toContainText(/America\/New_York · E[SD]T · UTC-0[45]:00/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SHOTS}/dashboard-${width}.png` });
  }
  const first = await clock(page, NY).getByTestId("clock-time").textContent();
  await expect(clock(page, NY).getByTestId("clock-time")).not.toHaveText(first, { timeout: 5000 });
});
