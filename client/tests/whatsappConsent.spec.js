import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

// WhatsApp consent on the candidate page, against a fake API inside this test (nothing sent).
test.use({ viewport: { width: 1366, height: 900 } });

test("HR records consent with its source and can withdraw it", async ({ page }) => {
  const state = { calls: [], candidate: { id: "ann", name: "Ann Perera", nameSource: "cv", email: "ann@example.test", status: "New" } };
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
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    const path = url.pathname.replace(/^\/api\/recruitment/, "");
    const body = request.postDataJSON?.() ?? null;
    state.calls.push({ method: request.method(), path, body });
    if (path === "/status") return json({ firebase: true, database: "Firestore", groq: false, email: true, ghl: false, collections: [] });
    if (path === "/data/recruitmentCandidates") return json([state.candidate]);
    if (path === "/candidates/ann/whatsapp-consent") {
      state.candidate.whatsappConsent = body.granted
        ? { status: "granted", grantedAt: "2026-11-26T09:00:00.000Z", source: body.source }
        : { status: "withdrawn", withdrawnAt: "2026-11-26T10:00:00.000Z", source: "Phone call" };
      return json(state.candidate.whatsappConsent);
    }
    if (url.pathname.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    return json([]);
  });
  await page.goto("/recruitment/candidates/ann");
  const panel = page.getByTestId("whatsapp-consent");
  await expect(panel).toContainText("No consent recorded", { timeout: 20000 });
  await panel.getByLabel("How consent was given").selectOption("Phone call");
  await panel.getByRole("button", { name: "Record consent" }).click();
  await expect(panel).toContainText("Consent given");
  await expect(panel).toContainText("Phone call");
  expect(state.calls.find((call) => call.method === "PUT").body).toMatchObject({ granted: true, source: "Phone call" });
  await panel.getByRole("button", { name: "Withdraw consent" }).click();
  await answer(page, "accept");
  await expect(panel).toContainText("Consent withdrawn");
});
