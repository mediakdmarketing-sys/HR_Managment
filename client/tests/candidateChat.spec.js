import { test, expect } from "@playwright/test";

// Candidate notes against a fake API inside this test: nothing is sent to anyone (SMS was removed).
const freshState = () => ({
  calls: [],
  candidate: { id: "abi", name: "Abirami Test", phone: "+94 77 123 4567", email: "abi@example.test", status: "New" },
  messages: [
    { id: "n1", candidateId: "abi", type: "note", sender: "HR", message: "Strong React profile.", createdAt: "2026-11-26T09:00:00.000Z" },
    { id: "s1", candidateId: "abi", type: "sms", direction: "outbound", sender: "HR", sentByName: "Helen HR", message: "Hello, are you available on Monday?", status: "Failed", providerError: "Error 21408 - Your account is not allowed to send SMS to this country or region.", sentAt: "2026-11-26T19:36:03.000Z" },
    { id: "s2", candidateId: "abi", type: "sms", direction: "inbound", sender: "Candidate", message: "Yes, Monday works.", status: "Received", receivedAt: "2026-11-26T20:00:00.000Z" },
  ],
});

const install = async (page, state) => {
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.resourceType() === "eventsource") return route.abort();
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    const path = url.pathname.replace(/^\/api\/recruitment/, "");
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    state.calls.push({ method, path, body });
    if (path === "/status") return json({ firebase: true, database: "Firestore", groq: false, email: true, collections: [] });
    if (path === "/data/recruitmentCandidates") return json([state.candidate]);
    if (path === "/data/recruitmentMessages" && method === "GET") return json(state.messages);
    if (path === "/data/recruitmentMessages" && method === "POST") { state.messages.push({ id: `n${state.messages.length + 1}`, ...body, createdAt: new Date().toISOString() }); return json(body, 201); }
    if (url.pathname.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    return json([]);
  });
};

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["mobile", { width: 390, height: 844 }]]) {
  test.describe(`candidate chat (${label})`, () => {
    test.use({ viewport });

    test("internal notes are shown, and text messages stored before SMS was removed are read-only history", async ({ page }) => {
      const state = freshState();
      await install(page, state);
      await page.goto("/recruitment/candidates/abi/chat");
      const entries = page.getByTestId("chat-entry");
      await expect(entries).toHaveCount(3, { timeout: 20000 });
      await expect(entries.nth(0)).toHaveAttribute("data-kind", "note");
      await expect(entries.nth(0)).toContainText("Internal note · not sent to the candidate");
      await expect(entries.nth(1)).toHaveAttribute("data-kind", "history");
      await expect(entries.nth(2)).toHaveAttribute("data-kind", "history");
      await expect(page.getByRole("button", { name: /send sms/i })).toHaveCount(0);
      expect(state.calls.some((call) => /sms/.test(call.path))).toBe(false);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
}

test.describe("candidate chat actions", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("a note is saved as an internal note and no message is sent", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/candidates/abi/chat");
    await page.getByLabel("Internal note").fill("Called her, no answer.", { timeout: 20000 });
    await page.getByRole("button", { name: "Save internal note" }).click();
    await expect.poll(() => state.calls.find((call) => call.path === "/data/recruitmentMessages" && call.method === "POST")?.body).toMatchObject({ candidateId: "abi", type: "note", message: "Called her, no answer." });
    expect(state.calls.some((call) => /\/messages\//.test(call.path))).toBe(false);
  });
});
