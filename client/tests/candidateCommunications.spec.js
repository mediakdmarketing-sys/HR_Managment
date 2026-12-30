import { test, expect } from "@playwright/test";

// Candidate communication history on the candidate page, against a fake API inside this test
// (nothing is sent). Server behaviour: server/test/recruitmentCommunication.test.js.

const history = [
  { at: "2026-11-25T08:15:00.000Z", direction: "in", channel: "email", type: "Candidate responded", subject: "", status: "Received", campaignId: "c1" },
  { at: "2026-11-24T09:00:00.000Z", direction: "out", channel: "email", type: "Interview invitation (bulk)", subject: "You Have Been Shortlisted for an Interview", status: "Sent", reason: null, campaignId: "c1" },
  { at: "2026-11-23T09:00:00.000Z", direction: "out", channel: "email", type: "Interview invitation (bulk)", subject: "You Have Been Shortlisted for an Interview", status: "Bounced", reason: "The recipient's mail server returned the email (bounced)", campaignId: "c0" },
  { at: "2026-11-22T10:00:00.000Z", direction: "in", channel: "email", type: "Email received", subject: "Application for Software Developer", status: "Received", link: { kind: "received", id: "m1" } },
];

const install = async (page, items) => {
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
    if (path === "/data/recruitmentCandidates") return json([{ id: "ann", name: "Ann Perera", nameSource: "cv", email: "ann@example.test", status: "New" }]);
    if (path === "/candidates/ann/communications") return json(items);
    if (url.pathname.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    return json([]);
  });
};

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["mobile", { width: 390, height: 844 }]]) {
  test.describe(`candidate communication history (${label})`, () => {
    test.use({ viewport });

    test("lists each email with its date, time, status and failure reason", async ({ page }) => {
      await install(page, history);
      await page.goto("/recruitment/candidates/ann");
      const panel = page.getByLabel("Communication history");
      await expect(panel.getByTestId("communication-item")).toHaveCount(4, { timeout: 20000 });
      const items = panel.getByTestId("communication-item");
      await expect(items.nth(0)).toContainText("Candidate responded");
      await expect(items.nth(1)).toContainText("Interview invitation (bulk)");
      await expect(items.nth(1)).toContainText("You Have Been Shortlisted for an Interview");
      await expect(items.nth(1)).toContainText("Sent");
      await expect(items.nth(1)).toContainText(/2026/);
      await expect(items.nth(2)).toContainText("Bounced");
      await expect(items.nth(2)).toContainText("returned the email");
      await expect(items.nth(3).getByRole("link", { name: "Application for Software Developer" })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
}

test("an empty history says so", async ({ page }) => {
  await install(page, []);
  await page.goto("/recruitment/candidates/ann");
  await expect(page.getByLabel("Communication history")).toContainText("No emails or messages with this candidate yet.", { timeout: 20000 });
});
