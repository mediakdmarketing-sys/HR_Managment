import { test, expect } from "@playwright/test";

// Connecting a Microsoft 365 mailbox against a fake API. Microsoft's own page is replaced by a
// placeholder, so nothing outside this computer is contacted. The sign-in itself is tested on
// the server.

const signInPage = "https://login.microsoftonline.com/contoso.example/oauth2/v2.0/authorize?state=pretend-state";

const install = async (page, state) => {
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.host === "login.microsoftonline.com") {
      state.visited.push(request.url());
      return route.fulfill({ status: 200, contentType: "text/html", body: "<title>Sign in</title><p>Placeholder sign-in page</p>" });
    }
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const at = url.pathname.replace(/^\/api/, "");
    const reply = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const json = (data, message) => reply(200, { success: true, data, message });
    const list = () => ({ activeId: "main", maxAccounts: 3, microsoftAvailable: true, canAssignUsers: true, accounts: state.accounts });

    if (at === "/recruitment/email/microsoft/complete") {
      state.completed.push(request.postDataJSON());
      return json(list(), "talent@example.test is connected to Microsoft 365");
    }
    if (at.startsWith("/recruitment/email/accounts")) {
      const [id, action, step] = at.split("/").slice(4);
      if (request.method() === "POST" && !id) {
        const body = request.postDataJSON();
        state.saved = body;
        state.accounts.push({ id: "a1", label: body.label, user: body.user, host: "smtp.office365.com", port: 587, auth: "microsoft", connected: false });
      }
      if (action === "microsoft" && step === "authorize") return json({ url: signInPage });
      return json(list(), "Done");
    }
    if (at === "/recruitment/status") return json({ firebase: true, database: "Firestore", email: false, collections: [] });
    if (at === "/recruitment/email/settings") return json({ imap: {}, smtp: {}, sync: {}, storage: {} });
    return json([]);
  });
};
const fresh = () => ({
  errors: [], visited: [], completed: [], saved: null,
  accounts: [{ id: "main", label: "Main recruitment mailbox", user: "recruiting@example.test", passwordReadable: true, active: true, main: true }],
});

test("a Microsoft 365 account needs no password and is connected on Microsoft's page", async ({ page }) => {
  const state = fresh();
  await install(page, state);
  await page.goto("/settings/email");
  const card = page.getByRole("region", { name: "Sending accounts" });
  await expect(card.getByTestId("sending-account")).toHaveCount(1, { timeout: 20000 });
  await card.getByRole("button", { name: "Add account" }).click();
  await card.getByLabel("Sign-in method").selectOption("microsoft");
  await expect(card.getByLabel("App password")).toHaveCount(0);
  await expect(card.getByLabel("Outgoing (SMTP) server")).toHaveCount(0);
  await card.getByLabel("Account name").fill("Talent");
  await card.getByLabel("Account email address").fill("talent@example.test");
  await card.getByTestId("sending-account-form").getByRole("button", { name: "Add account" }).click();

  const row = card.getByTestId("sending-account").nth(1);
  await expect(row).toContainText("Not connected to Microsoft 365 yet");
  await expect(row.getByRole("button", { name: "Use this account" })).toBeDisabled();
  expect(state.saved).toMatchObject({ auth: "microsoft", user: "talent@example.test" });
  expect(Object.keys(state.saved)).not.toContain("password");

  await row.getByRole("button", { name: "Connect Microsoft 365" }).click();
  await expect(page.getByText("Placeholder sign-in page")).toBeVisible();
  expect(state.visited).toEqual([signInPage]);
  expect(state.errors).toEqual([]);
});

test("the return from Microsoft is finished once and the code leaves the address bar", async ({ page }) => {
  const state = fresh();
  await install(page, state);
  await page.goto("/oauth/microsoft?code=pretend-code&state=pretend-state");
  await expect(page.getByRole("status")).toContainText("is connected to Microsoft 365", { timeout: 20000 });
  expect(state.completed).toEqual([{ code: "pretend-code", state: "pretend-state" }]);
  expect(new URL(page.url()).search).toBe("");

  await page.goto("/oauth/microsoft?error=access_denied");
  await expect(page.getByRole("alert")).toContainText("nothing was connected");
  expect(state.completed).toHaveLength(1);
  expect(state.errors).toEqual([]);
});
