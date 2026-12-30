import { test, expect } from "@playwright/test";

// Candidate name review in a real browser, against a stateful fake API inside this test
// (no backend, no real data). Server rules are covered by server/test/recruitmentWorkflow.test.js.
const install = async (page, state) => {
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
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ success: status < 400, data }) });
    const path = url.pathname.replace(/^\/api\/recruitment/, "");
    state.calls.push({ method: request.method(), path, body: request.postDataJSON?.() ?? null });
    if (path === "/status") return json({ firebase: true, database: "Firestore", groq: false, email: true, ghl: false, collections: [] });
    if (path === "/candidates/name-review") return json(state.review);
    const save = path.match(/^\/candidates\/([^/]+)\/name$/);
    if (save) return json({ candidateId: save[1], name: request.postDataJSON().name, nameSource: "hr_verified" });
    if (path === "/data/recruitmentCandidates") return json(state.candidates);
    if (url.pathname.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    return json([]);
  });
};

test.use({ viewport: { width: 1366, height: 900 } });

test("HR picks a suggested name or types one; saving sends the verified name", async ({ page }) => {
  const state = {
    calls: [],
    review: [
      { candidateId: "c1", email: "family@example.test", currentName: "Mum's Laptop", nameSource: null, reason: "Name recorded before CV/email name extraction (it may be the sender's email display name)", suggestions: { cv: "Nimal Perera", emailBody: "Nimal K Perera" } },
      { candidateId: "c2", email: "cool@example.test", currentName: null, nameSource: null, reason: "No reliable name was found in the CV or the email", suggestions: {} },
    ],
    candidates: [],
  };
  await install(page, state);
  await page.goto("/recruitment/name-review");
  await expect(page.getByTestId("name-review-row")).toHaveCount(2, { timeout: 20000 });
  const first = page.getByTestId("name-review-row").first();
  await expect(first.getByLabel("Confirmed full name")).toHaveValue("Nimal Perera");
  await first.getByRole("button", { name: /From email: Nimal K Perera/ }).click();
  await expect(first.getByLabel("Confirmed full name")).toHaveValue("Nimal K Perera");
  await first.getByRole("button", { name: "Save verified name" }).click();
  await expect(page.getByTestId("name-review-row")).toHaveCount(1);
  expect(state.calls.find((call) => call.method === "PUT")).toMatchObject({ path: "/candidates/c1/name", body: { name: "Nimal K Perera" } });

  const second = page.getByTestId("name-review-row").first();
  await expect(second).toContainText("No name was found");
  await expect(second.getByRole("button", { name: "Save verified name" })).toBeDisabled();
  await second.getByLabel("Confirmed full name").fill("Kasun Silva");
  await second.getByRole("button", { name: "Save verified name" }).click();
  await expect(page.getByText("Every candidate name is confirmed.")).toBeVisible();
});

test("the candidate list flags unconfirmed names and links to the review page", async ({ page }) => {
  const state = {
    calls: [],
    review: [],
    candidates: [
      { id: "c1", name: "Mum's Laptop", email: "family@example.test", status: "New" },
      { id: "c2", name: null, email: "cool@example.test", status: "New" },
      { id: "c3", name: "Nimal Perera", nameSource: "hr_verified", email: "nimal@example.test", status: "New" },
    ],
  };
  await install(page, state);
  await page.goto("/recruitment/candidates");
  await expect(page.getByRole("link", { name: "Review names (2)" })).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("link", { name: "cool@example.test", exact: true })).toBeVisible();
  await expect(page.getByText("Name to review")).toHaveCount(2);
});
