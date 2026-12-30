import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

// Interview reminder settings and per-interview reminder lists in a real browser, against a
// stateful fake API inside this test (nothing is sent). Server behaviour is covered by
// server/test/recruitmentReminders.test.js.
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
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    state.calls.push({ method, path, body, query: Object.fromEntries(url.searchParams) });
    if (path === "/status") return json({ firebase: true, database: "Firestore", groq: false, email: true, ghl: false, collections: [] });
    if (path === "/reminders/settings" && method === "GET") return json(state.settings);
    if (path === "/reminders/settings" && method === "PUT") { state.settings = { ...body }; return json({ ...body, synced: { created: 2, cancelled: 4 } }); }
    if (path === "/reminders") return json(state.reminders);
    if (/^\/reminders\/[^/]+\/retry$/.test(path)) { state.reminders[1] = { ...state.reminders[1], status: "Sent", reason: null }; return json({ status: "Sent" }); }
    if (path === "/templates") return json([]);
    if (path === "/automation/settings") return json({ hrContact: "", sampleValues: {}, placeholders: {} });
    if (path === "/automation/deliveries") return json([]);
    if (path === "/data/recruitmentInterviews" && method === "GET") return json(state.interviews);
    if (/^\/data\/recruitmentInterviews\/[^/]+$/.test(path) && method === "PATCH") { state.interviews[0] = { ...state.interviews[0], ...body }; return json(state.interviews[0]); }
    if (path === "/data/recruitmentCandidates") return json([{ id: "ann", name: "Ann Perera" }]);
    if (path === "/data/recruitmentJobs") return json([{ id: "job1", title: "Software Developer" }]);
    if (url.pathname.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    return json([]);
  });
};
const freshState = () => ({
  calls: [],
  settings: { offsetsMinutes: [1440, 60], hrInApp: true, hrEmail: true, candidateEmail: false, candidateWhatsapp: false },
  interviews: [{ id: "i1", title: "Interview: Ann Perera — Software Developer", candidateId: "ann", jobId: "job1", scheduledAt: "2030-01-15T05:00:00.000Z", status: "Scheduled", mode: "Online", location: "https://meet.example.test/x" }],
  reminders: [
    { id: "r1", offsetMinutes: 1440, audience: "hr", channel: "in_app", dueAt: "2030-01-14T05:00:00.000Z", status: "Pending" },
    { id: "r2", offsetMinutes: 1440, audience: "hr", channel: "email", recipientName: "Helen HR", dueAt: "2030-01-14T05:00:00.000Z", status: "Failed", reason: "Email provider delivery failed" },
  ],
});

test.use({ viewport: { width: 1366, height: 900 } });

test("reminder settings default to HR on and candidates off; saving sends the chosen timings", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/conversations/email-templates");
  const panel = page.getByLabel("Interview reminders");
  await expect(panel.getByLabel("24 hours before")).toBeChecked({ timeout: 20000 });
  await expect(panel.getByLabel("1 hour before")).toBeChecked();
  await expect(panel.getByLabel("In-app notification")).toBeChecked();
  await expect(panel.getByLabel("Email to every active HR user")).toBeChecked();
  await expect(panel.getByLabel("Email reminder")).not.toBeChecked();
  await expect(panel.getByLabel("WhatsApp reminder")).not.toBeChecked();
  await expect(panel.getByRole("button", { name: "Save reminder settings" })).toBeDisabled();
  await panel.getByLabel("3 hours before").check();
  await panel.getByLabel("Email to every active HR user").uncheck({ force: true });
  await expect(panel.getByTestId("reminder-summary")).toContainText("HR gets a notification in the HRMS; candidates get nothing");
  await panel.getByRole("button", { name: "Save reminder settings" }).click();
  await expect.poll(() => state.calls.find((call) => call.method === "PUT")?.body).toEqual({
    offsetsMinutes: [1440, 180, 60], hrInApp: true, hrEmail: false, candidateEmail: false, candidateWhatsapp: false,
  });
  // The saved choices are still there after a reload, and candidates are still off.
  await page.reload();
  await expect(panel.getByLabel("3 hours before")).toBeChecked({ timeout: 20000 });
  await expect(panel.getByLabel("Email to every active HR user")).not.toBeChecked();
  await expect(panel.getByLabel("Email reminder")).not.toBeChecked();
  await expect(panel.getByLabel("WhatsApp reminder")).not.toBeChecked();
});

test("interviews show their reminders with retry, and ending an interview asks first", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/schedule-manage/all-interviews");
  await page.getByRole("button", { name: "More actions" }).click({ timeout: 20000 });
  await page.getByRole("button", { name: "Reminders" }).click();
  await expect(page.getByTestId("reminder-row")).toHaveCount(2);
  await expect(page.getByTestId("reminder-row").nth(1)).toContainText("24 hours before · HR email (Helen HR)");
  await expect(page.getByTestId("reminder-row").nth(1)).toContainText("Email provider delivery failed");
  await page.getByTestId("reminder-row").nth(1).getByRole("button", { name: "Retry" }).click();
  await expect.poll(() => state.calls.some((call) => call.path === "/reminders/r2/retry")).toBe(true);

  await page.getByLabel(/^Status of/).selectOption("Completed");
  await answer(page, "dismiss");
  expect(state.calls.some((call) => call.method === "PATCH")).toBe(false);
  await page.getByLabel(/^Status of/).selectOption("Completed");
  await answer(page, "accept");
  await expect.poll(() => state.calls.find((call) => call.method === "PATCH")?.body).toEqual({ status: "Completed" });
});

test("candidate reminders can be turned on with confirmation, and WhatsApp shows Not configured by setting name", async ({ page }) => {
  const state = freshState();
  state.settings.providers = {
    email: { configured: true },
    whatsapp: { configured: false, provider: "Meta WhatsApp Business Cloud API", missing: ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_REMINDER_TEMPLATE"], deliveryWebhookConfigured: false, webhookMissing: ["WHATSAPP_APP_SECRET"], templateParameters: ["candidate_name", "job_title"] },
  };
  await install(page, state);
  await page.goto("/recruitment/conversations/email-templates");
  const panel = page.getByLabel("Interview reminders");
  await expect(panel.getByTestId("reminder-providers")).toContainText("WhatsApp sending: not set up", { timeout: 20000 });
  // Setting names are for the administrator and stay folded away.
  await expect(panel.getByText(/WHATSAPP_ACCESS_TOKEN/)).toBeHidden();
  await panel.getByText("Details for the system administrator").click();
  await expect(panel.getByText(/Needs WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_REMINDER_TEMPLATE/)).toBeVisible();
  await panel.getByLabel("Email reminder").check({ force: true });
  await panel.getByRole("button", { name: "Save reminder settings" }).click();
  await answer(page, "dismiss");
  expect(state.calls.some((call) => call.method === "PUT")).toBe(false);
  await panel.getByRole("button", { name: "Save reminder settings" }).click();
  await answer(page, "accept");
  await expect.poll(() => state.calls.find((call) => call.method === "PUT")?.body.candidateEmail).toBe(true);
});
