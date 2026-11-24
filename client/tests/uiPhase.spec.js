import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

// Settings, edit popups, status changes and the Applications table against a fake API. All data is
// made up; nothing is saved or sent anywhere.

const LONG = "Senior Full Stack Software Engineering Specialist (Platform and Integrations)";
const fresh = () => ({
  calls: [], errors: [], failPatch: false,
  jobs: [{ id: "dev", title: LONG, status: "Open", createdAt: "2026-11-01" }],
  candidates: [{ id: "ann", name: "Ann Alexandra Fictional-Longsurname", email: "ann.alexandra.fictional.longsurname@example.test", status: "New", createdAt: "2026-11-02", resumeAttachmentId: "r1" }],
  applications: [{ id: "a1", candidateId: "ann", jobId: "dev", status: "To Be Reviewed", appliedAt: "2026-11-30" }],
  interviews: [{ id: "i1", title: "Interview: Ann", candidateId: "ann", jobId: "dev", scheduledAt: "2030-01-15T05:00:00.000Z", durationMinutes: 45, status: "Scheduled", mode: "Online", location: "https://meet.example.test/a" }],
  employees: [{ id: "EMP001", name: "Ravi Fictional", email: "ravi@example.test", role: "Employee", department: "Operations", status: "Active", countryCode: "LK", phone: "+94 77 000 0000", accountNumberMasked: "****0000" }],
});

const install = async (page, state, role = "HR") => {
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(message.text())) state.errors.push(message.text()); });
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.addInitScript((value) => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: value }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  }, role);
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    const path = url.pathname;
    state.calls.push({ method, path, body });
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    if (path === "/api/recruitment/status") return json({ firebase: true, database: "Firestore", groq: true, email: true, ghl: false, collections: [], cvReview: { configured: true, provider: "Google Gemini" }, aiSummary: { configured: true, provider: "Groq" }, aiAutomaticAnalysis: false });
    const decision = path.match(/^\/api\/recruitment\/applications\/(\w+)\/status$/);
    if (decision && method === "PUT") {
      if (state.failPatch) return json("The server refused this change.", 400);
      const row = state.applications.find((item) => item.id === decision[1]);
      row.status = body.status;
      return json(row);
    }
    const collections = { recruitmentJobs: state.jobs, recruitmentCandidates: state.candidates, recruitmentApplications: state.applications, recruitmentInterviews: state.interviews };
    const data = path.match(/^\/api\/recruitment\/data\/(\w+)(?:\/(\w+))?$/);
    if (data) {
      const rows = collections[data[1]] || [];
      if (method === "GET") return json(rows);
      if (state.failPatch) return json("The server refused this change.", 400);
      if (method === "POST") { rows.push({ id: `new${rows.length}`, ...body }); return json(rows.at(-1), 201); }
      const row = rows.find((item) => item.id === data[2]);
      Object.assign(row, body);
      return json(row);
    }
    if (path === "/api/users/options") return json({ roles: ["Employee"], departments: ["Operations"], statuses: ["Active", "Not Active"], countries: [{ code: "LK", name: "Sri Lanka" }], banksByCountry: {}, assignedTeamLeads: [] });
    if (path === "/api/users/all") return json({ users: state.employees, total: state.employees.length });
    const user = path.match(/^\/api\/users\/(EMP\d+)$/);
    if (user) {
      const row = state.employees.find((item) => item.id === user[1]);
      if (method === "PATCH") Object.assign(row, body);
      return json(row);
    }
    if (path === "/api/recruitment/reminders/settings") return json({ offsetsMinutes: [1440], hrInApp: true, hrEmail: true, candidateEmail: false, candidateWhatsapp: false });
    if (path === "/api/recruitment/email/settings") return json({ imap: {}, smtp: {}, sync: {}, storage: {}, encryptionKeyStatus: "ok" });
    if (path === "/api/recruitment/communications/status") return json({});
    return json([]);
  });
};

test.describe("main settings", () => {
  for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
    test(`categories open only their own settings and lead back (${label})`, async ({ page }) => {
      test.setTimeout(150000);
      const state = fresh();
      await page.setViewportSize(viewport);
      await install(page, state);
      await page.goto("/settings");
      for (const title of ["General", "Security & Permissions", "Employees", "Leave", "Email Settings", "Email Automation & Templates", "Interview Scheduling", "Interview Reminders", "AI CV Review"]) {
        await expect(page.getByRole("main").getByRole("link", { name: new RegExp(`^${title.replace(/[&]/g, "\\&")}`) }).first()).toBeVisible({ timeout: 20000 });
      }
      await expect(page.getByRole("main")).not.toContainText("API & Integrations");
      await page.getByRole("main").getByRole("link", { name: /^AI/ }).click();
      await expect(page).toHaveURL(/\/settings\/ai$/);
      await expect(page.getByRole("main")).toContainText("Google Gemini compares a CV");
      await expect(page.getByRole("main")).toContainText("Automatic analysis");
      await expect(page.getByRole("main")).not.toContainText("Dark mode");
      await page.getByRole("link", { name: "Main Settings" }).click();
      await expect(page).toHaveURL(/\/settings$/);
      await page.getByRole("main").getByRole("link", { name: /^General/ }).click();
      await page.getByRole("button", { name: "Turn on" }).click();
      await expect(page.locator("html")).toHaveClass(/dark/);
      for (const id of ["security", "employees", "leave", "email", "automation", "interview-scheduling", "reminders", "integrations"]) {
        await page.goto(`/settings/${id}`);
        await expect(page.getByRole("link", { name: "Main Settings" })).toBeVisible({ timeout: 20000 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), id).toBeLessThanOrEqual(0);
      }
      await page.goto("/settings/leave");
      await page.getByRole("link", { name: /^Open leave types and policies/ }).click();
      await expect(page).toHaveURL(/\/leave\?tab=policies$/);
      await page.goto("/settings/does-not-exist");
      await expect(page).toHaveURL(/\/settings$/);
      // The old Recruitment Email Settings page and old category addresses lead to the new place.
      for (const old of ["/recruitment/email-settings", "/recruitment/settings", "/settings/notifications", "/settings#recruitment"]) {
        await page.goto(old);
        await expect(page, old).toHaveURL(/\/settings\/email$/, { timeout: 20000 });
      }
      await expect(page.getByRole("heading", { name: "Incoming Email Configuration (IMAP)" })).toBeVisible({ timeout: 20000 });
      await expect(page.getByRole("button", { name: "Save Email Settings" })).toBeVisible();
      await page.goto("/settings/payroll");
      await expect(page).toHaveURL(/\/settings$/);
      expect(state.errors).toEqual([]);
    });
  }

  test("someone without the HR role cannot open settings", async ({ page }) => {
    await install(page, fresh(), "Employee");
    await page.goto("/settings/security");
    await expect(page).not.toHaveURL(/\/settings/, { timeout: 20000 });
  });
});

test.describe("edit popups", () => {
  for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
    test(`a job is created and edited in a popup; cancel saves nothing (${label})`, async ({ page }) => {
      const state = fresh();
      await page.setViewportSize(viewport);
      await install(page, state);
      await page.goto("/recruitment/jobs");
      await page.getByRole("button", { name: "Add job" }).click({ timeout: 20000 });
      const create = page.getByRole("dialog", { name: "Add job" });
      await create.getByRole("button", { name: "Create job" }).click();
      await expect(create.getByRole("alert")).toContainText("Enter a job title");
      await create.getByLabel("Job title").fill("Fictional Tester");
      await create.getByRole("button", { name: "Create job" }).dblclick();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(state.calls.filter((call) => call.method === "POST").length).toBe(1);
      await expect(page.getByRole("link", { name: "Fictional Tester" })).toBeVisible();

      await page.getByRole("button", { name: "Edit", exact: true }).first().click();
      const edit = page.getByRole("dialog");
      await edit.getByLabel("Job title").fill("Changed but cancelled");
      // Typed changes are only thrown away after a yes.
      await edit.getByRole("button", { name: "Cancel" }).click();
      await answer(page, "dismiss");
      await expect(edit.getByLabel("Job title")).toHaveValue("Changed but cancelled");
      await page.keyboard.press("Escape");
      const question = await answer(page, "accept");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(question).toContain("Discard your unsaved changes?");
      // Nothing typed: closes straight away.
      await page.getByRole("button", { name: "Edit", exact: true }).first().click();
      await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(state.calls.some((call) => call.method === "PATCH")).toBe(false);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test(`candidate and employee edits open in popups and save (${label})`, async ({ page }) => {
      const state = fresh();
      await page.setViewportSize(viewport);
      await install(page, state);
      await page.goto("/recruitment/candidates");
      await page.getByRole("button", { name: /^Edit Ann/ }).click({ timeout: 20000 });
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Email").fill("not-an-email");
      await dialog.getByRole("button", { name: "Save profile" }).click();
      await expect(dialog).toContainText("Enter a valid email address.");
      await dialog.getByLabel("Email").fill("ann@example.test");
      state.failPatch = true;
      await dialog.getByRole("button", { name: "Save profile" }).click();
      await expect(dialog.getByRole("alert").first()).toContainText("The server refused this change.");
      state.failPatch = false;
      await dialog.getByRole("button", { name: "Save profile" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByText("Candidate saved")).toBeVisible();

      await page.goto("/employees");
      await page.getByRole("button", { name: "Edit Ravi Fictional" }).click({ timeout: 20000 });
      const employee = page.getByRole("dialog", { name: "Edit Ravi Fictional" });
      await expect(employee.getByRole("form", { name: "Edit employee" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.getByRole("button", { name: "Edit Ravi Fictional" }).click();
      await page.getByRole("dialog").locator('input[name="name"]').fill("Ravi Renamed");
      for (const name of ["address", "city", "country", "designation", "joiningDate"]) {
        const input = page.getByRole("dialog").locator(`[name="${name}"]`);
        if (await input.count()) await input.fill(name === "joiningDate" ? "2026-01-01" : "x");
      }
      for (const name of ["department", "role", "status", "assignedTeamLead"]) await page.getByRole("dialog").locator(`select[name="${name}"]`).selectOption({ index: 1 });
      // A changed joining date needs its documented source (3A.2).
      await page.getByRole("dialog").getByLabel("Source type").selectOption({ label: "Offer Letter" });
      await page.getByRole("dialog").getByLabel("Source reference").fill("OL-RF-2025-12");
      await page.getByRole("dialog").getByLabel("Source document date").fill("2025-12-15");
      await page.getByRole("dialog").getByLabel("Source reason").fill("Joining date corrected from the letter");
      await page.getByRole("dialog").getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Ravi Renamed" })).toBeVisible();
      const patch = state.calls.find((call) => call.method === "PATCH" && call.path.includes("/users/"));
      expect(patch.body).toMatchObject({ joiningDateSource: { type: "offer_letter", reference: "OL-RF-2025-12" } });
      expect(patch.body).not.toHaveProperty("accountNumber");
    });
  }

  test("interviews are scheduled and edited in popups", async ({ page }) => {
    const state = fresh();
    await page.setViewportSize({ width: 1366, height: 900 });
    await install(page, state);
    await page.goto("/recruitment/schedule-manage/all-interviews");
    await page.getByRole("button", { name: "More actions" }).click({ timeout: 20000 });
    await page.getByRole("button", { name: "Edit / Reschedule" }).click();
    await expect(page.getByRole("dialog", { name: "Edit or reschedule interview" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel editing" }).click();
    await page.getByRole("button", { name: "Schedule interview" }).click();
    await expect(page.getByRole("dialog", { name: "Schedule interview" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(state.calls.some((call) => ["POST", "PATCH"].includes(call.method))).toBe(false);
  });
});

test("a status change is confirmed with a message, and a refused one explains why", async ({ page }) => {
  const state = fresh();
  await page.setViewportSize({ width: 1366, height: 900 });
  await install(page, state);
  await page.goto("/recruitment/candidates");
  const status = page.getByLabel(/^Status of Ann/);
  await status.selectOption("Shortlisted", { timeout: 20000 });
  await answer(page, "accept");
  await expect(page.getByText(/status saved as Shortlisted/)).toBeVisible();
  await expect(status).toHaveValue("Shortlisted");
  await expect(page.getByTestId("candidate-card")).toHaveCount(1);
  state.failPatch = true;
  await status.selectOption("Rejected");
  await answer(page, "accept");
  await expect(page.getByText("The server refused this change.")).toBeVisible();
  await expect(status).toHaveValue("Shortlisted");
});

test.describe("applications table", () => {
  for (const width of [1280, 1366, 1600]) {
    test(`no cell spills into the next column at ${width}px, with long names and titles`, async ({ page }) => {
      const state = fresh();
      await page.setViewportSize({ width, height: 900 });
      await install(page, state);
      await page.goto("/recruitment/applications");
      await expect(page.getByTestId("applicant-row")).toHaveCount(1, { timeout: 20000 });
      const problems = await page.getByTestId("applicant-row").evaluate((row) => {
        const cells = [...row.querySelectorAll("td")];
        return cells.flatMap((cell, index) => {
          const box = cell.getBoundingClientRect();
          const spill = [...cell.querySelectorAll("*")].some((node) => {
            const inner = node.getBoundingClientRect();
            return inner.width > 0 && getComputedStyle(node).position !== "absolute" && inner.right > box.right + 1;
          });
          // Text that is clipped on purpose (truncate) does not count as spilling.
          const clipped = cell.querySelector(".truncate");
          return spill && !clipped ? [index] : [];
        });
      });
      expect(problems).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      expect(state.errors).toEqual([]);
    });
  }
});
