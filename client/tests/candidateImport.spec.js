import { test, expect } from "@playwright/test";

// Add candidate fills itself from a CV, and candidates can be imported in bulk, against a fake API.
// Nothing is saved or emailed. All people are made up.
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
    const path = url.pathname.replace(/^\/api\/recruitment/, "");
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (path === "/status") return json({ firebase: true, email: false, groq: false, collections: [] });
    if (path === "/cv-details") return json({ name: "Asha Perera", email: "asha@example.test", phone: "077 123 4567", message: null });
    if (path === "/data/recruitmentCandidates" && request.method() === "POST") {
      state.saved.push(request.postDataJSON());
      return json({ id: `cand-${state.saved.length}`, ...request.postDataJSON() });
    }
    return json([]);
  });
};
const cv = { name: "asha.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") };

test("choosing a CV fills the empty boxes and keeps what was typed", async ({ page }) => {
  const state = { errors: [], saved: [] };
  await install(page, state);
  await page.goto("/recruitment/candidates");
  await page.getByRole("button", { name: "Add candidate" }).first().click();
  const form = page.getByRole("form", { name: "Add candidate" });
  await form.getByLabel("Phone (optional)").fill("011 000 0000");
  await form.locator('input[type="file"]').setInputFiles(cv);
  await expect(form.getByLabel("Name")).toHaveValue("Asha Perera");
  await expect(form.getByLabel("Email (optional)")).toHaveValue("asha@example.test");
  await expect(form.getByLabel("Phone (optional)")).toHaveValue("011 000 0000");
  expect(state.saved).toEqual([]);
  expect(state.errors).toEqual([]);
});

test("a CSV list is checked first, and only the ready rows are imported", async ({ page }) => {
  const state = { errors: [], saved: [] };
  await install(page, state);
  await page.goto("/recruitment/candidates");
  await page.getByRole("button", { name: "Import candidates" }).click();
  const csv = "Name,Email,Phone\nAsha Perera,asha@example.test,\nAsha Again,asha@example.test,\nNo Contact,,\nBala Kumar,,077 999 8888\n";
  await page.getByLabel("Or a list", { exact: false }).setInputFiles({ name: "list.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.getByText("Already in the list (same email).")).toBeVisible();
  await expect(page.getByText("Needs an email address or a phone number.")).toBeVisible();
  await page.getByRole("button", { name: "Import 2 candidates" }).click();
  await expect(page.getByText("Added.", { exact: true })).toHaveCount(2);
  expect(state.saved.map((item) => item.name)).toEqual(["Asha Perera", "Bala Kumar"]);
  expect(state.errors).toEqual([]);
});
