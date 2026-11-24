import { test, expect } from "@playwright/test";

// The three animations, each only where it belongs. The API is a fake and all data is made up.
const install = async (page, state) => {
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
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (url.pathname === "/api/auth/me") return json({ user: { id: "pw-hr", name: "Test HR", role: "HR" } });
    if (url.pathname.endsWith("daily-reminder")) return json({ show: false });
    if (request.method() === "DELETE") { state.deletes.push(url.pathname); return json({}); }
    if (url.pathname === "/api/expenses") {
      await state.held;
      return json([{ id: "x1", type: "expense", name: "Fictional stationery", value: 500, date: "2026-12-01", currency: "LKR", description: "" }]);
    }
    if (url.pathname === "/api/payroll") return json({ period: "2026-12", employees: [{ id: "e1", name: "Test One", email: "one@example.test", department: "Design", status: "Active", payslipNumber: "TEST-1", suggested: {} }] });
    return json([]);
  });
};

test.describe.configure({ timeout: 90000 });

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["phone", { width: 375, height: 667 }]]) {
  test(`${label}: the loading blocks show only while loading`, async ({ page }) => {
    // As on a PC with Windows animation effects off: the loader must still move.
    await page.emulateMedia({ reducedMotion: "reduce" });
    let release;
    const state = { deletes: [], held: new Promise((resolve) => { release = resolve; }) };
    await page.setViewportSize(viewport);
    await install(page, state);
    await page.goto("/expenses");
    await expect(page.getByTestId("block-loader").first()).toBeVisible({ timeout: 30000 });
    const loader = page.getByTestId("block-loader").first();
    const frame = await loader.innerHTML();
    await expect.poll(() => loader.innerHTML()).not.toBe(frame);
    await page.screenshot({ path: `test-results/animations/loading-${label}.png` });
    release();
    await expect(page.getByText("Fictional stationery").first()).toBeVisible();
    await expect(page.getByTestId("block-loader")).toHaveCount(0);
    await expect(page.getByTestId("no-results-art")).toHaveCount(0);
  });

  test(`${label}: the no-results animation shows only for a search with no match`, async ({ page }) => {
    const state = { deletes: [] };
    await page.setViewportSize(viewport);
    await install(page, state);
    await page.goto("/payslip");
    await expect(page.getByTestId("payroll-row-e1")).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId("no-results-art")).toHaveCount(0);
    await page.getByPlaceholder("Search by name, email or ID...").fill("nobody at all");
    await expect(page.getByTestId("no-results-art")).toBeVisible();
    await page.screenshot({ path: `test-results/animations/no-results-${label}.png` });
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page.getByTestId("no-results-art")).toHaveCount(0);
  });

  test(`${label}: the bin eats "Delete" only after confirmation, and Escape still cancels`, async ({ page }) => {
    const state = { deletes: [] };
    await page.setViewportSize(viewport);
    await install(page, state);
    await page.goto("/expenses");
    const remove = page.getByRole("button", { name: "Delete Fictional stationery" }).first();
    await remove.click({ timeout: 30000 });
    const question = page.getByRole("alertdialog");
    const accept = question.getByRole("button", { name: "Delete", exact: true });
    await expect(accept).toHaveClass(/btn-delete/);
    await expect(question.getByTestId("delete-art")).toBeVisible();
    await page.waitForTimeout(900);
    expect(state.deletes, "showing the button deletes nothing").toEqual([]);
    // Pressed, then cancelled while the word is being eaten.
    await accept.click();
    await expect(accept).toHaveClass(/is-eating/);
    await page.screenshot({ path: `test-results/animations/delete-${label}.png` });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1000);
    expect(state.deletes).toEqual([]);
    await remove.click();
    await accept.dblclick();
    await expect.poll(() => state.deletes.length).toBe(1);
    await page.waitForTimeout(900);
    expect(state.deletes).toHaveLength(1);
  });
}
