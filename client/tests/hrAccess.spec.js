import { test, expect } from "@playwright/test";

// Settings > Security: the HR access list and form, against a fake API. Nothing is created or
// emailed; the server behaviour is covered by server/test/hrAccess.test.js. All people are made up.
const install = async (page, state) => {
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "hr-1", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (url.pathname === "/api/hr-access" && request.method() === "GET") {
      return json({ people: state.people, me: "hr-1", canManage: state.canManage, canGiveFullAccess: true, areas: [{ key: "payroll", label: "payroll, expenses and bank details" }] });
    }
    if (url.pathname === "/api/hr-access" && request.method() === "POST") {
      state.sent.push(request.postDataJSON());
      return json({ id: "hr-3", inviteSent: true, emailFailed: 0 });
    }
    return json([]);
  });
};

const world = (canManage) => ({
  errors: [], sent: [], canManage,
  people: [
    { id: "hr-1", name: "Test HR", email: "test.hr@example.test", status: "Active", hasLogin: true, awaitingFirstSignIn: false, permissions: null },
    { id: "hr-2", name: "Second HR", email: "second@example.test", status: "Active", hasLogin: false, awaitingFirstSignIn: false, permissions: ["payroll"] },
  ],
});

test("HR can add a person with chosen areas, and cannot remove themselves", async ({ page }) => {
  const state = world(true);
  await install(page, state);
  await page.goto("/settings/security");
  const form = page.getByRole("form", { name: "Add HR access" });
  await expect(page.getByText("Limited access · No sign-in yet", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove" })).toHaveCount(1);
  await form.getByLabel("Name").fill("New Person");
  await form.getByLabel("Company email").fill("new@example.test");
  await form.getByLabel("Payroll, expenses and bank details").check();
  await form.getByRole("button", { name: "Give access" }).click();
  await expect(page.getByText("We emailed them a link", { exact: false })).toBeVisible();
  expect(state.sent).toEqual([{ name: "New Person", email: "new@example.test", permissions: ["payroll"] }]);
  expect(state.errors).toEqual([]);
});

test("an account without the permission sees the list but no form", async ({ page }) => {
  const state = world(false);
  await install(page, state);
  await page.goto("/settings/security");
  await expect(page.getByText("Your account cannot add or remove HR access.")).toBeVisible();
  await expect(page.getByRole("form", { name: "Add HR access" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove" })).toHaveCount(0);
});
