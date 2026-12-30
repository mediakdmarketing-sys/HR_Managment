import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

// Bulk Send and Bulk Send History in a real browser. The campaign API is a stateful fake
// inside this test: no backend, SMTP server is involved and nothing is sent.
// Server behaviour is covered by server/test/recruitmentCommunication.test.js.

const decision = (eligible, reason = null, notConfigured = false) => ({ eligible, reason, ...(notConfigured ? { notConfigured } : {}) });
const freshState = () => ({
  calls: [],
  candidates: [
    { candidateId: "ann", name: "Ann Able", email: "ann@example.test", status: "New", upcomingInterviews: 0, applications: [{ applicationId: "a1", jobId: "dev", jobTitle: "Software Developer", status: "Shortlisted" }] },
    { candidateId: "ben", name: "Ben Bright", email: "", status: "New", upcomingInterviews: 0, applications: [{ applicationId: "a2", jobId: "dev", jobTitle: "Software Developer", status: "To Be Reviewed" }] },
    { candidateId: "cal", name: "Cal Clear", email: "cal@example.test", status: "New", upcomingInterviews: 0, applications: [] },
  ],
  campaigns: [
    { id: "c1", name: "October update", channel: "both", channels: { email: true, message: true }, status: "Partially successful", createdAt: "2026-11-20T09:00:00.000Z", createdByName: "Helen HR", totals: { selected: 3, eligible: 2, excluded: 1 }, counts: { email: { sent: 1, failed: 1, simulated: 0, notSent: 1, notConfigured: 0, pending: 0 }, message: { sent: 0, failed: 0, simulated: 0, notSent: 1, notConfigured: 2, pending: 0 } }, retries: [] },
    { id: "c2", name: "Dry run", channel: "email", channels: { email: true, message: false }, status: "Simulated", dryRun: true, createdAt: "2026-11-21T09:00:00.000Z", createdByName: "Helen HR", totals: { selected: 1, eligible: 1, excluded: 0 }, counts: { email: { sent: 0, failed: 0, simulated: 1, notSent: 0, notConfigured: 0, pending: 0 } }, retries: [] },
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
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    const path = url.pathname.replace(/^\/api\/recruitment/, "");
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    state.calls.push({ method, path, body, query: Object.fromEntries(url.searchParams) });

    if (path === "/status") return json({ firebase: true, database: "Firestore", groq: false, email: true, ghl: false, collections: [], timezone: "Asia/Colombo" });
    if (path === "/communication/status") return json({ email: { configured: true, provider: "SMTP" }, message: { configured: false, provider: "GoHighLevel (LeadConnector) SMS", channel: "SMS", missing: ["GHL_TOKEN", "GHL_LOCATION_ID"] }, whatsapp: { configured: false } });
    if (path === "/interviews/eligible-candidates") return json(state.candidates);
    if (path === "/data/recruitmentJobs") return json([{ id: "dev", title: "Software Developer", status: "Open" }]);
    if (path === "/templates") return json([]);
    if (path === "/campaigns/preview") {
      const both = body.channel === "both";
      return json({
        summary: { selected: 3, eligible: 2, excluded: 1, emailCount: 2, messageCount: 0, deliveryAttempts: 2, smsSegments: both ? 1 : 0 },
        channelsReady: { email: true, message: both ? false : null },
        messaging: { configured: false, provider: "GoHighLevel (LeadConnector) SMS", missing: ["GHL_TOKEN", "GHL_LOCATION_ID"] },
        dryRun: body.dryRun,
        sample: { name: "Ann Able", email: { subject: "Hello Ann Able", body: "Dear Ann Able, an update." }, message: both ? "Hi Ann Able" : null },
        recipients: [
          { candidateId: "ann", name: "Ann Able", email: "ann@example.test", phoneMasked: "+94 ••• ••567", jobTitle: "Software Developer", emailDecision: decision(true), messageDecision: both ? decision(false, "SMS is not configured (GHL_TOKEN, GHL_LOCATION_ID)", true) : null },
          { candidateId: "ben", name: "Ben Bright", email: "", phoneMasked: "", jobTitle: "Software Developer", emailDecision: decision(false, "Missing email address"), messageDecision: both ? decision(false, "Missing phone number") : null },
          { candidateId: "cal", name: "Cal Clear", email: "cal@example.test", phoneMasked: "", jobTitle: null, emailDecision: decision(true), messageDecision: both ? decision(false, "Missing phone number") : null },
        ],
      });
    }
    if (path === "/campaigns" && method === "POST") return json({ id: "c-new", created: true }, 201);
    if (path === "/campaigns" && method === "GET") {
      const filter = url.searchParams.get("filter");
      return json(state.campaigns.filter((item) => filter === "all" || (filter === "simulated" && item.status === "Simulated") || (filter === "both" && item.channel === "both") || (filter === "partial" && item.status === "Partially successful")));
    }
    if (path === "/campaigns/legacy") return json([{ id: "old", channel: "Email", status: "Simulated", subject: "Older", createdAt: "2026-11-01T00:00:00.000Z", recipients: [{ recipient: "x@example.test", status: "NotSent" }] }]);
    if (path === "/campaigns/c1") {
      const full = url.searchParams.get("showContacts") === "true";
      return json({
        ...state.campaigns[0],
        recipients: [
          { candidateId: "ann", name: "Ann Able", email: "ann@example.test", phone: full ? "+94771234567" : "+94 ••• ••567", emailDelivery: { status: "Sent", attempts: 1, lastAttemptAt: "2026-11-20T09:01:00.000Z", history: [] }, messageDelivery: { status: "Not configured", reason: "SMS is not configured", attempts: 0, history: [] } },
          { candidateId: "dee", name: "Dee Down", email: "dee@example.test", phone: full ? "+94770000000" : "+94 ••• ••000", emailDelivery: { status: "Failed", reason: "Email provider delivery failed", attempts: 1, lastAttemptAt: "2026-11-20T09:01:00.000Z", history: [] }, messageDelivery: { status: "Not configured", reason: "SMS is not configured", attempts: 0, history: [] } },
        ],
      });
    }
    if (path === "/campaigns/c1/retry") return json({ queued: 1 });
    if (url.pathname.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    return json([]);
  });
};

test.describe("bulk send (desktop)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("compose, review exclusions with reasons, then send only after explicit confirmation", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/conversations/bulk-send");
    await expect(page.getByLabel("Channel status")).toContainText("Email:", { timeout: 20000 });
    await expect(page.getByLabel("Channel status")).not.toContainText("SMS");
    await expect(page.getByLabel("Channel status")).toContainText("WhatsApp: Not configured (interview reminders only)");
    await expect(page.getByLabel("Channel status")).not.toContainText("no integration");
    await page.getByLabel("Campaign name").fill("November update");
    await page.getByLabel("Email subject").fill("Hello {{candidate_name}}");
    await page.getByLabel("Email message").fill("Dear ");
    await page.getByRole("button", { name: "{{candidate_name}}" }).click();
    await expect(page.getByLabel("Email message")).toHaveValue("Dear {{candidate_name}}");
    await page.getByRole("button", { name: "Preview recipients" }).click();

    await expect(page.getByTestId("preview-recipient")).toHaveCount(3);
    await expect(page.getByTestId("preview-recipient").filter({ hasText: "Ben Bright" })).toContainText("Missing email address");
    await expect(page.getByTestId("campaign-summary")).toContainText("Excluded1");
    await expect(page.getByTestId("campaign-email-preview")).toContainText("Hello Ann Able");
    const previewCall = state.calls.find((call) => call.path === "/campaigns/preview").body;
    expect(previewCall).toMatchObject({ name: "November update", channel: "email", recipientGroup: "all", subject: "Hello {{candidate_name}}", emailBody: "Dear {{candidate_name}}", dryRun: false });

    await page.getByRole("button", { name: "Continue to confirmation" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("2 of 3 selected (1 excluded)");
    await expect(dialog).toContainText("This contacts real candidates");
    await expect(dialog.getByRole("button", { name: "Send campaign" })).toBeDisabled();
    await dialog.getByLabel(/I have reviewed the recipients/).check();
    await dialog.getByRole("button", { name: "Send campaign" }).click();
    await expect(page.getByText("Campaign started")).toBeVisible();
    const sends = state.calls.filter((call) => call.path === "/campaigns" && call.method === "POST");
    expect(sends).toHaveLength(1);
    expect(sends[0].body.confirmed).toBe(true);
    expect(sends[0].body.confirmationKey).toMatch(/^[A-Za-z0-9-]{8,100}$/);
    expect(sends[0].body.dryRun).toBe(false);
    await expect(page.getByRole("link", { name: "View in Bulk Send History" })).toBeVisible();
  });

  test("Bulk Send is email only; manual selection counts recipients; test runs are labelled", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/conversations/bulk-send");
    await page.getByLabel("Campaign name").fill("Email test", { timeout: 20000 });
    await expect(page.getByLabel(/sms|text message/i)).toHaveCount(0);
    await expect(page.getByText(/SMS/)).toHaveCount(0);
    await page.getByLabel("Recipients").selectOption("manual");
    await page.getByLabel("Select Ann Able").check();
    await page.getByLabel("Select Cal Clear").check();
    await expect(page.getByTestId("manual-selected-count")).toHaveText("2 selected");
    await page.getByLabel("Email subject").fill("Hi");
    await page.getByLabel("Email message").fill("Body");
    await page.getByLabel("Test only: record deliveries as Simulated, contact nobody").check();
    await page.getByRole("button", { name: "Preview recipients" }).click();
    expect(state.calls.find((call) => call.path === "/campaigns/preview").body).toMatchObject({ channel: "email", recipientGroup: "manual", candidateIds: ["ann", "cal"], dryRun: true });
    await page.getByRole("button", { name: "Continue to confirmation" }).click();
    await expect(page.getByRole("dialog")).toContainText("Test run: deliveries are recorded as Simulated. Nobody is contacted.");
    await page.getByRole("dialog").getByLabel(/I have reviewed/).check();
    await page.getByRole("dialog").getByRole("button", { name: "Run test campaign" }).click();
    await expect(page.getByText("This was a test run")).toBeVisible();
  });

  test("history lists campaigns with filters, opens recipient results (no phone numbers) and retries failures", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/conversations/send-history");
    await expect(page.getByTestId("campaign-row")).toHaveCount(2, { timeout: 20000 });
    await expect(page.getByTestId("campaign-row").first()).toContainText("1 sent · 1 failed · 1 not sent");
    await page.getByLabel("Filter campaigns").selectOption("simulated");
    await expect(page.getByTestId("campaign-row")).toHaveCount(1);
    await expect(page.getByTestId("campaign-row")).toContainText("Dry run");
    await page.getByLabel("Filter campaigns").selectOption("all");
    await expect(page.getByLabel("Earlier send log")).toContainText("Older");

    await page.getByRole("button", { name: "October update" }).click();
    await expect(page.getByTestId("campaign-recipient")).toHaveCount(2);
    await expect(page.getByTestId("campaign-recipient").first()).not.toContainText("+94");
    await expect(page.getByText("SMS (discontinued)").first()).toBeVisible();
    await expect(page.getByTestId("campaign-recipient").nth(1)).toContainText("Email provider delivery failed");
    await expect(page.getByLabel("Show full phone numbers")).toHaveCount(0);
    await page.getByRole("button", { name: "Retry failed deliveries" }).click();
    await answer(page, "accept");
    await expect(page.getByText("1 failed delivery queued for retry.")).toBeVisible();
    expect(state.calls.filter((call) => call.path === "/campaigns/c1/retry")).toHaveLength(1);
    await page.getByRole("button", { name: "Back to Bulk Send History" }).click();
    await expect(page.getByTestId("campaign-row")).toHaveCount(2);
  });
});

test.describe("bulk send (mobile)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("Bulk Send and its history fit a phone screen", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    for (const path of ["/recruitment/conversations/bulk-send", "/recruitment/conversations/send-history"]) {
      await page.goto(path);
      await page.waitForTimeout(1500);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });
});

test.describe("provider status (desktop)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("details show missing settings and setup steps; a connection test runs only when configured", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    let verified = false;
    await page.route("**/api/recruitment/communication/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/verify")) {
        verified = true;
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: { ok: false, at: "2026-11-26T10:00:00.000Z", message: "The mail server refused the login. Check the SMTP user and app password in Email Settings (SMTP 535)" } }) });
      }
      const body = {
        email: { provider: "SMTP (Email Settings)", configured: true, missing: [], fromAddress: "recruiting@example.test", state: verified ? "Connection failed" : "Configured, not verified", lastCheck: verified ? { ok: false, at: "2026-11-26T10:00:00.000Z", message: "The mail server refused the login. Check the SMTP user and app password in Email Settings (SMTP 535)" } : null, setup: ["Set up SPF, DKIM and DMARC."] },
        whatsapp: { provider: "Meta WhatsApp Business Cloud API", configured: false, missing: ["WHATSAPP_ACCESS_TOKEN"], use: "Candidate interview reminders only (approved template, recorded consent)", bulkCampaigns: false, state: "Not configured", lastCheck: null, setup: ["Business verification."] },
        ai: { provider: "Groq", configured: false, missing: ["GROQ_API_KEY"], state: "Not configured", setup: [] },
      };
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: body }) });
    });
    await page.goto("/recruitment/conversations/bulk-send");
    const status = page.getByLabel("Channel status");
    await expect(status).toContainText("Email: Configured", { timeout: 20000 });
    await expect(status).not.toContainText("SMS");
    await expect(status).toContainText("WhatsApp: Not configured (interview reminders only)");
    await page.getByRole("button", { name: "Provider details & setup" }).click();
    await expect(page.getByTestId("provider-whatsapp")).toContainText("Bulk Send does not send WhatsApp messages.");
    await expect(page.getByTestId("provider-sms")).toHaveCount(0);
    await page.getByTestId("provider-email").getByRole("button", { name: "Test connection" }).click();
    await expect(page.getByTestId("provider-email")).toContainText("refused the login");
    await expect(status).toContainText("Email: Failed");
  });
});
