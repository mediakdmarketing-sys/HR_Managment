import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

// The sending accounts card in Settings > Email against a fake API. All addresses and passwords
// are made up. Sign-in checks, encryption and permissions are tested on the server.

const account = (id, label, user, extra = {}) => ({ id, label, user, host: "smtp.example.test", port: 465, secure: true, hasPassword: true, passwordReadable: true, active: false, main: id === "main", ...extra });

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
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const method = request.method();
    const at = url.pathname.replace(/^\/api/, "");
    const reply = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const json = (data, message) => reply(200, { success: true, data, message });
    const list = () => ({ activeId: state.accounts.find((item) => item.active).id, maxAccounts: 3, accounts: state.accounts });

    if (at.startsWith("/recruitment/email/accounts")) {
      const body = request.postDataJSON?.() ?? null;
      if (method !== "GET") state.writes.push({ method, path: at.replace("/recruitment/email/accounts", ""), body });
      const [id, action] = at.split("/").slice(4);
      if (method === "POST" && !id) state.accounts.push(account(`a${state.accounts.length}`, body.label, body.user, { host: body.host, port: body.port }));
      if (action === "test") return json({}, "Signed in. No email was sent.");
      if (action === "activate") {
        if (id === state.broken) return reply(502, { success: false, message: "The mail server did not accept this account: the sign-in was refused." });
        state.accounts = state.accounts.map((item) => ({ ...item, active: item.id === id }));
      }
      if (method === "DELETE") state.accounts = state.accounts.filter((item) => item.id !== id);
      return json(list(), "Done");
    }
    if (at === "/recruitment/status") return json({ firebase: true, database: "Firestore", email: false, collections: [] });
    if (at === "/recruitment/email/settings") return json({ imap: {}, smtp: {}, sync: {}, storage: {} });
    return json([]);
  });
};
const fresh = () => ({ errors: [], writes: [], broken: "", accounts: [account("main", "Main recruitment mailbox", "recruiting@example.test", { active: true })] });

test("add accounts, test one, switch between them and remove one", async ({ page }) => {
  const state = fresh();
  await install(page, state);
  await page.goto("/settings/email");
  const card = page.getByRole("region", { name: "Sending accounts" });
  const rows = card.getByTestId("sending-account");
  await expect(rows).toHaveCount(1, { timeout: 20000 });
  await expect(rows.first()).toContainText("In use");

  const add = async (label, user) => {
    await card.getByRole("button", { name: "Add account" }).click();
    await card.getByLabel("Account name").fill(label);
    await card.getByLabel("Account email address").fill(user);
    await card.getByLabel("App password").fill("Made-Up-Pass-12");
    await expect(card.getByLabel("App password")).toHaveAttribute("type", "password");
    await card.getByTestId("sending-account-form").getByRole("button", { name: "Add account" }).click();
    await expect(card.getByTestId("sending-account-form")).toHaveCount(0);
  };
  await add("Careers", "careers@example.test");
  await add("Hiring", "hiring@example.test");
  await expect(rows).toHaveCount(3);
  await expect(card.getByRole("button", { name: "Add account" })).toHaveCount(0);
  // Saved passwords are never shown again.
  await expect(card).not.toContainText("Made-Up-Pass-12");

  await rows.nth(1).getByRole("button", { name: "Test" }).click();
  await expect(page.getByText("Signed in. No email was sent.")).toBeVisible();
  await rows.nth(1).getByRole("button", { name: "Edit" }).click();
  await expect(card.getByLabel("App password")).toHaveValue("");
  await card.getByRole("button", { name: "Cancel" }).click();

  await rows.nth(1).getByRole("button", { name: "Use this account" }).click();
  expect(await answer(page, "dismiss")).toContain("careers@example.test");
  await expect(rows.first()).toContainText("In use");
  await rows.nth(1).getByRole("button", { name: "Use this account" }).click();
  await answer(page, "accept");
  await expect(rows.nth(1)).toContainText("In use");
  await expect(rows.nth(1).getByRole("button", { name: "Remove" })).toHaveCount(0);

  state.broken = "a2";
  await rows.nth(2).getByRole("button", { name: "Use this account" }).click();
  await answer(page, "accept");
  await expect(page.getByText("The mail server did not accept this account")).toBeVisible();
  await expect(rows.nth(1)).toContainText("In use");

  await rows.nth(2).getByRole("button", { name: "Remove" }).click();
  await answer(page, "accept");
  await expect(rows).toHaveCount(2);
  expect(state.writes.map((write) => `${write.method} ${write.path}`)).toEqual(["POST ", "POST ", "POST /a1/test", "POST /a1/activate", "POST /a2/activate", "DELETE /a2"]);
  expect(state.errors).toEqual([]);
});

test("the card fits a phone screen", async ({ page }) => {
  const state = fresh();
  state.accounts.push(account("a1", "Careers team with a long name", "a.rather.long.address.for.careers@example.test"));
  await install(page, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/email");
  await expect(page.getByTestId("sending-account")).toHaveCount(2, { timeout: 20000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
