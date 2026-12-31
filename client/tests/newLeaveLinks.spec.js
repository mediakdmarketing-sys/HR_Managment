import { test, expect } from "@playwright/test";

// The card that offers to email leave links. The API is a fake; nobody is emailed and no data is real.
const reply = (route, data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
const row = (employeeId, name, extra = {}) => ({ employeeId, name, email: `${employeeId.toLowerCase()}@example.test`, eligible: true, reason: "", status: "none", ...extra });

const open = async (page) => {
  const state = { sends: 0, rows: [row("EX-1", "Nila Fictional"), row("EX-2", "Ravi Fictional", { status: "unsent" }), row("EX-3", "Left Fictional", { eligible: false }), row("EX-4", "Sent Fictional", { status: "active" }), row("EX-5", "Revoked Fictional", { status: "revoked" })] };
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType())) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    if (url.pathname === "/api/leaves/portal-links/bulk") {
      state.sends += 1;
      return reply(route, { total: 5, sent: 2, made: 0, skipped: 3, failed: 0, rows: [] });
    }
    if (url.pathname === "/api/leaves/portal-links") return reply(route, state.rows);
    return reply(route, []);
  });
  await page.goto("/help");
  return state;
};

test("nothing is sent until HR agrees", async ({ page }) => {
  const state = await open(page);
  const card = page.getByTestId("new-leave-links");
  await expect(card).toContainText("2 employees have no leave link yet", { timeout: 25000 });
  await card.getByRole("button", { name: "Create and send" }).click();
  const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
  await expect(dialog).toContainText("Nila Fictional, Ravi Fictional");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(state.sends).toBe(0);
  await card.getByRole("button", { name: "Create and send" }).click();
  await dialog.getByRole("button", { name: "Create and send" }).click();
  await expect(card).toHaveCount(0);
  expect(state.sends).toBe(1);
});

test("Later hides the card until someone new is waiting", async ({ page }) => {
  const state = await open(page);
  const card = page.getByTestId("new-leave-links");
  await card.getByRole("button", { name: "Later" }).click({ timeout: 25000 });
  await page.evaluate(() => window.dispatchEvent(new Event("employees:changed")));
  await expect(card).toHaveCount(0);
  state.rows = [...state.rows, row("EX-6", "New Fictional")];
  await page.evaluate(() => window.dispatchEvent(new Event("employees:changed")));
  await expect(card).toContainText("3 employees have no leave link yet");
  expect(state.sends).toBe(0);
});
