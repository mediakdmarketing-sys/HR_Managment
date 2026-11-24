import { test, expect } from "@playwright/test";

// Back navigation on Recruitment pages, against a fake API inside this test.
const install = async (page) => {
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
    if (path === "/status") return json({ firebase: true, database: "Firestore", groq: false, email: true, ghl: false, collections: [] });
    if (path === "/data/recruitmentCandidates") return json([{ id: "ann", name: "Ann Able", email: "ann@example.test", status: "New" }, { id: "ben", name: "Ben Bright", email: "ben@example.test", status: "Shortlisted" }]);
    if (path === "/data/recruitmentJobs") return json([{ id: "dev", title: "Software Developer", status: "Open" }]);
    if (url.pathname.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    return json([]);
  });
};

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["mobile", { width: 390, height: 844 }]]) {
  test.describe(`back navigation (${label})`, () => {
    test.use({ viewport });

    test("Back returns to the previous page with its search; a direct link goes to the parent", async ({ page }) => {
      await install(page);
      await page.goto("/recruitment/candidates");
      await expect(page.getByTestId("recruitment-back")).toHaveText(/Back to Overview|Back/, { timeout: 20000 });
      await page.getByLabel("Search candidates").fill("ann");
      await expect(page).toHaveURL(/q=ann/);
      await page.getByRole("link", { name: "Ann Able" }).first().click();
      await expect(page).toHaveURL(/\/recruitment\/candidates\/ann\/profile$/);
      await expect(page.getByTestId("recruitment-back")).toHaveText("Back");
      await page.getByTestId("recruitment-back").click();
      await expect(page).toHaveURL(/\/recruitment\/candidates\?q=ann$/);
      await expect(page.getByLabel("Search candidates")).toHaveValue("ann");
      await page.goForward();
      await expect(page).toHaveURL(/\/recruitment\/candidates\/ann\/profile$/);

      await page.goto("/recruitment/candidates/ann/cv-review");
      await expect(page.getByTestId("recruitment-back")).toHaveText("Back to Candidate", { timeout: 20000 });
      await expect(page.getByTestId("recruitment-back")).toHaveCount(1);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
}

test("AI analysis has a single Back control", async ({ page }) => {
  await install(page);
  await page.goto("/recruitment/candidates/ann/ai-analysis");
  await expect(page.getByTestId("recruitment-back")).toBeVisible({ timeout: 20000 });
  await expect(page.getByText("Back to Candidate Details")).toHaveCount(0);
});
