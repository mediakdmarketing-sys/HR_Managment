import { test, expect } from "@playwright/test";

// Screen checks for fixes made in the QA fixing pass (B-5, B-12, B-13, B-16, B-18, I-2, I-4, S-4, U-6, U-9,
// B-1). Every API call is answered by this file; nothing reaches a real server.

const EMPLOYEE = {
  id: "EMP900", name: "Tara Perera", email: "tara@example.test", personalEmail: "tara.home@example.test", phone: "+94 77 123 4567",
  dateOfBirth: "1990-05-04", role: "Team Lead", department: "Operations", status: "Active", assignedTeamLead: "Not assigned",
  countryCode: "LK", countryOfEmployment: "Sri Lanka", bankName: "", accountHolderName: "", joiningDate: "2024-01-15",
};
const OPTIONS = { roles: ["Employee", "Manager"], departments: ["Operations"], statuses: ["Active", "Not Active"], countries: [{ code: "LK", name: "Sri Lanka" }], banksByCountry: {}, assignedTeamLeads: [] };

const install = async (page, state = {}) => {
  state.calls = [];
  state.errors = [];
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
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    const path = url.pathname;
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    state.calls.push({ method, path, body });
    if (state.delay?.[path]) await new Promise((resolve) => setTimeout(resolve, state.delay[path]));
    if (state.routes?.[path]) return json(typeof state.routes[path] === "function" ? state.routes[path](method, body) : state.routes[path]);
    if (path === "/api/auth/me") return json({ user: { id: "pw-hr", name: "Test HR", role: "HR" } });
    if (path === "/api/users/options") return json(OPTIONS);
    if (path === "/api/users/EMP900") return json(EMPLOYEE);
    if (path === "/api/users/all") return json({ users: [EMPLOYEE], total: 1 });
    if (path === "/api/leaves") return json([]);
    if (path === "/api/leaves/import" && method === "POST") return json({ dryRun: true, ready: 1, duplicated: 0, skipped: 0, failed: 0, rows: [{ rowNumber: 2, status: "ready", message: "Ready." }] });
    if (path === "/api/notifications") return json([]);
    if (path === "/api/recruitment/status") return json({ firebase: true, database: "Firestore", groq: false, email: true, ghl: false, collections: [] });
    return json([]);
  });
};

test.describe("screen checks (desktop)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("B-5 / B-18: each personal field appears once in the employee edit form, and the role list matches Add", async ({ page }) => {
    await install(page);
    await page.goto("/employees/EMP900/edit");
    const form = page.getByRole("form", { name: "Edit employee" });
    await expect(form).toBeVisible({ timeout: 25000 });
    await expect(form.getByLabel("Personal email")).toHaveCount(1);
    await expect(form.getByLabel("Phone number")).toHaveCount(1);
    await expect(form.getByLabel("Date of birth")).toHaveCount(1);
    await expect(form.getByLabel("Date of birth")).toHaveValue("1990-05-04");
    const roles = await form.locator('select[name="role"] option').allTextContents();
    expect(roles).toEqual(["Select role", "Employee", "Manager", "Team Lead"]);
    await expect(form.locator('select[name="role"]')).toHaveValue("Team Lead");
  });

  test("B-16: picking a Sunday shows a warning under the date; a weekday does not", async ({ page }) => {
    const state = {};
    await install(page, state);
    await page.goto("/recruitment/schedule-manage/schedule-interview");
    await page.getByRole("tab", { name: "Choose a time" }).or(page.getByRole("button", { name: "Choose a time" })).first().click({ timeout: 25000 });
    const date = page.locator('input[type="date"]').first();
    await expect(date).toBeVisible({ timeout: 25000 });
    await date.fill("2030-01-13"); // a Sunday
    await expect(page.getByTestId("sunday-warning")).toContainText("Sunday");
    await date.fill("2030-01-14"); // a Monday
    await expect(page.getByTestId("sunday-warning")).toHaveCount(0);
  });

  test("U-6: the notifications header says loading, then the real unread count", async ({ page }) => {
    await install(page, { delay: { "/api/notifications": 1500 } });
    await page.goto("/notifications");
    await expect(page.getByText("HRMS and recruitment updates · loading…")).toBeVisible({ timeout: 25000 });
    await expect(page.getByText("HRMS and recruitment updates · 0 unread")).toBeVisible({ timeout: 25000 });
  });

  test("S-4: signing out clears everything kept in the tab's session storage", async ({ page }) => {
    await install(page);
    await page.goto("/dashboard");
    await page.evaluate(() => { sessionStorage.setItem("view:employees", "\"grid\""); sessionStorage.setItem("hr-ai-chat", "[]"); });
    expect(await page.evaluate(() => sessionStorage.length)).toBeGreaterThan(1);
    await page.getByRole("button", { name: "Logout" }).first().click({ timeout: 25000 });
    const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
    await dialog.getByRole("button", { name: /^(Logout|Log out|Sign out|Yes.*)$/i }).last().click();
    await expect(page).toHaveURL(/\/login/, { timeout: 25000 });
    expect(await page.evaluate(() => ["view:employees", "hr-ai-chat"].map((key) => sessionStorage.getItem(key)))).toEqual([null, null]);
  });

  test("I-2: the employee import says only valid rows are saved and what happens to the others", async ({ page }) => {
    await install(page);
    await page.goto("/employees");
    await page.getByRole("button", { name: "Import", exact: true }).click({ timeout: 25000 });
    const dialog = page.getByRole("dialog", { name: "Import employees" });
    await expect(dialog).toContainText("Only valid rows are saved. Invalid and duplicate rows are skipped and listed");
  });

  test("I-4: the leave import has a Check records step before anything is saved", async ({ page }) => {
    const state = {};
    await install(page, state);
    await page.goto("/leave");
    await page.getByRole("button", { name: "Import Leave CSV" }).click({ timeout: 25000 });
    const csv = "employeeId,employeeEmail,leaveType,startDate,endDate,days,reason\n,tara@example.test,Personal Leave,2030-02-01,2030-02-01,1,Rest\n";
    await page.locator('input[type="file"]').setInputFiles({ name: "leave.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.getByRole("button", { name: "Check records" }).click();
    await expect(page.getByTestId("import-check")).toContainText("Nothing has been saved yet");
    const imports = state.calls.filter((call) => call.path === "/api/leaves/import");
    expect(imports).toHaveLength(1);
    expect(imports[0].body.dryRun).toBe(true);
    await expect(page.getByRole("button", { name: "Import 1 ready record" })).toBeVisible();
  });

  test("B-13: reminder settings say when real sending is switched off on this machine", async ({ page }) => {
    const settings = { offsetsMinutes: [1440, 60], hrInApp: true, hrEmail: true, candidateEmail: false, candidateWhatsapp: false,
      providers: { email: { configured: true, realSendingAllowed: false }, whatsapp: { configured: false, provider: "Meta", missing: [], deliveryWebhookConfigured: false, webhookMissing: [], templateParameters: [] } } };
    await install(page, { routes: { "/api/recruitment/reminders/settings": settings } });
    await page.goto("/recruitment/conversations/email-templates");
    await expect(page.getByTestId("reminder-providers")).toContainText("Email sending: switched off on this machine", { timeout: 25000 });
  });

  test("B-1: the email settings show the last successful check, and warn when no check has finished lately", async ({ page }) => {
    const status = { configured: true, enabled: true, lastSyncCompletedAt: "2026-01-01T10:00:00.000Z", lastSuccessfulSyncAt: "2025-12-31T10:00:00.000Z", errorCount: 3, processedCount: 4 };
    await install(page, { routes: { "/api/recruitment/email/status": status } });
    await page.goto("/settings/email");
    await expect(page.getByTestId("last-successful-sync")).toContainText("Last successful:", { timeout: 25000 });
    await expect(page.getByTestId("polling-stale")).toContainText("No mailbox check has finished in the last 15 minutes");
    await expect(page.getByText(/recorded in all \(history\)/)).toBeVisible();
  });

  test("S-10: the email status banner refreshes after the settings are saved", async ({ page }) => {
    let configured = false;
    const settings = { officialEmail: "hr@example.test", imap: { host: "imap.example.test", port: 993, secure: true, user: "hr@example.test", enabled: true }, smtp: { host: "smtp.example.test", port: 465, secure: true, user: "hr@example.test", enabled: true }, sync: { enabled: true, pollInterval: 60000 } };
    const state = { routes: {
      "/api/recruitment/communication/status": () => ({ email: { configured, state: configured ? "Configured, not verified" : "Not configured", missing: configured ? [] : ["SMTP password"] } }),
      "/api/recruitment/email/settings": (method) => { if (method === "POST") configured = true; return settings; },
    } };
    await install(page, state);
    await page.goto("/settings/email");
    await expect(page.getByLabel("Channel status")).toContainText("Email: Not configured", { timeout: 25000 });
    await page.getByRole("button", { name: /save/i }).last().click();
    await expect(page.getByLabel("Channel status")).toContainText("Email: Configured (not verified)", { timeout: 25000 });
  });

  test("R4-6: the email settings explain first-sync, repeat-email and failed-acknowledgement behaviour", async ({ page }) => {
    await install(page);
    await page.goto("/settings/email");
    await page.getByText("How incoming mail is handled").click({ timeout: 25000 });
    await expect(page.getByTestId("intake-rules")).toContainText("Earlier message");
    await expect(page.getByTestId("intake-rules")).toContainText("not retried by itself");
  });

  test("U-10: the leave settings say they only link to the Leave page", async ({ page }) => {
    await install(page);
    await page.goto("/settings/leave");
    await expect(page.getByTestId("leave-settings-note")).toContainText("Nothing is changed from this screen", { timeout: 25000 });
    await expect(page.getByRole("link", { name: /^Open leave types and policies/ })).toBeVisible();
  });

  test("U-8: Bulk Send shows 'checking…' while provider status loads, never a bare ellipsis", async ({ page }) => {
    await install(page, { delay: { "/api/recruitment/communication/status": 2500 } });
    await page.goto("/recruitment/conversations/bulk-send");
    await expect(page.getByLabel("Channel status")).toContainText("Email: checking…", { timeout: 25000 });
    await expect(page.getByLabel("Channel status")).not.toContainText("Email: …");
  });

  test("U-7: the candidate cards say what they count and Hired has its own card", async ({ page }) => {
    await install(page, { routes: {
      "/api/recruitment/data/recruitmentCandidates": [{ id: "c1", name: "Ann Perera", email: "a@example.test" }, { id: "c2", name: "Ben Silva", email: "b@example.test" }],
      "/api/recruitment/data/recruitmentApplications": [{ id: "a1", candidateId: "c1", jobId: "j1", status: "Hired" }, { id: "a2", candidateId: "c2", jobId: "j1", status: "Rejected" }],
      "/api/recruitment/data/recruitmentJobs": [{ id: "j1", title: "Developer", status: "Open" }],
    } });
    await page.goto("/recruitment/candidates");
    const stats = page.getByRole("group", { name: "Candidate statistics" });
    await expect(stats).toContainText("People, not applications", { timeout: 25000 });
    await expect(stats.getByText("Hired", { exact: true })).toBeVisible();
    await expect(stats.getByText("Rejected", { exact: true })).toBeVisible();
    await expect(stats).not.toContainText("hired (earlier records)");
  });

  test("U-9: a mailbox that never answers ends with a clear message after 30 seconds", async ({ page }) => {
    test.setTimeout(120000);
    const state = { delay: { "/api/mailboxes/main/messages": 32000 }, routes: {
      "/api/mailboxes": [{ id: "main", label: "Main recruitment mailbox", address: "recruiting@example.test", main: true, canReceive: true, canSend: true }],
    } };
    await install(page, state);
    await page.goto("/recruitment/conversations/mailboxes");
    await expect(page.getByTestId("active-mailbox")).toContainText("recruiting@example.test", { timeout: 25000 });
    await expect(page.getByRole("alert")).toContainText("The mail server did not answer in time", { timeout: 60000 });
    expect(state.errors).toEqual([]);
  });
});

test.describe("narrow desktop window", () => {
  test.use({ viewport: { width: 656, height: 900 } });
  test("U-11: at 656 px the sidebar starts as icons, so it does not take 40 % of the screen", async ({ page }) => {
    await install(page);
    await page.goto("/dashboard");
    await page.waitForSelector("aside, nav", { timeout: 25000 });
    const width = await page.evaluate(() => {
      const bars = [...document.querySelectorAll("aside")].filter((element) => element.getBoundingClientRect().width > 0);
      return bars.length ? Math.round(bars[0].getBoundingClientRect().width) : 0;
    });
    expect(width).toBeGreaterThan(0);
    expect(width).toBeLessThanOrEqual(96);
  });
});

test.describe("simultaneous identical requests", () => {
  test.use({ viewport: { width: 1366, height: 900 } });
  test("B-6: three identical list requests made at once send one; a later request sends a fresh one", async ({ page }) => {
    const state = { routes: { "/api/recruitment/data/recruitmentJobs": [{ id: "j1", title: "Developer", status: "Open" }] } };
    await install(page, state);
    await page.goto("/dashboard");
    await page.waitForLoadState("networkidle");
    state.calls.length = 0;
    const result = await page.evaluate(async () => {
      const api = await import("/src/api/recruitmentApi.js");
      const answers = await Promise.all([api.getRecruitmentRows("recruitmentJobs"), api.getRecruitmentRows("recruitmentJobs"), api.getRecruitmentRows("recruitmentJobs")]);
      return answers.map((answer) => answer.data.data.length);
    });
    expect(result).toEqual([1, 1, 1]);
    const jobCalls = () => state.calls.filter((call) => call.path === "/api/recruitment/data/recruitmentJobs" && call.method === "GET").length;
    expect(jobCalls()).toBe(1);
    await page.evaluate(async () => {
      const api = await import("/src/api/recruitmentApi.js");
      await api.getRecruitmentRows("recruitmentJobs");
    });
    expect(jobCalls()).toBe(2);
  });
});
