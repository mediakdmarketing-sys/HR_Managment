import { test, expect } from "@playwright/test";

// A temporary password opens only the screen that replaces it. The API is a fake.
const install = async (page, state) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route((url) => url.host === "localhost:5000", async (route) => {
    const url = new URL(route.request().url());
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (url.pathname === "/api/auth/me") return json({ user: { id: "pw-hr", name: "Test HR", role: "HR", mustChangePassword: true } });
    if (url.pathname === "/api/auth/first-password") state.sent.push(route.request().postDataJSON());
    return json([]);
  });
};

test("any page leads to the password screen until a new password is saved", async ({ page }) => {
  const state = { sent: [] };
  await install(page, state);
  await page.goto("/employees");
  await expect(page.getByRole("heading", { name: "Choose your own password" })).toBeVisible({ timeout: 30000 });
  await page.getByLabel("New password", { exact: true }).fill("short1");
  await page.getByLabel("New password again").fill("short1");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByRole("alert")).toContainText("at least 12");
  await page.getByLabel("New password", { exact: true }).fill("Fictional-pass-2027");
  await page.getByLabel("New password again").fill("Fictional-pass-2027");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(state.sent).toEqual([{ newPassword: "Fictional-pass-2027" }]);
});
