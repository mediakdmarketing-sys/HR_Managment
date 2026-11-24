import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

// Candidates drawers, jobs cards and Employee Management against a fake API (nothing is saved anywhere).

const jobs = [
  { id: "dev", title: "Software Developer", status: "Open", department: "Engineering", createdAt: "2026-11-01" },
  { id: "old", title: "Accountant", status: "Closed", createdAt: "2026-09-01" },
];
const candidates = [{ id: "ann", name: "Ann Able", nameSource: "hr_verified", email: "ann@example.test", status: "Shortlisted", createdAt: "2026-11-02" }];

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
    const path = url.pathname;
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    state.calls.push({ method, path, body });
    if (path === "/api/recruitment/status") return json({ firebase: true, database: "Firestore", groq: false, email: true, ghl: false, collections: [] });
    const table = path.match(/^\/api\/recruitment\/data\/(\w+)$/);
    if (table && method === "GET") return json({ recruitmentJobs: jobs, recruitmentCandidates: candidates, recruitmentApplications: state.applications, recruitmentAiResults: [] }[table[1]] || []);
    if (table && method === "POST") { state.applications.push({ id: "new1", ...body }); return json({ id: "new1" }, 201); }
    if (path === "/api/users/options") {
      return json({ roles: ["Employee"], departments: ["Operations"], countries: [{ code: "LK", name: "Sri Lanka" }], banksByCountry: { LK: ["People's Bank"] }, assignedTeamLeads: [] });
    }
    if (path === "/api/users/all") return json({ users: state.employees, total: state.employees.length });
    if (path === "/api/users" && method === "POST") {
      const created = { id: "EMP002", status: "Active", ...body };
      state.employees.unshift(created);
      return json(created, 201);
    }
    if (/^\/api\/users\/EMP\d+$/.test(path)) return json(state.employees.find((employee) => path.endsWith(employee.id)) || {});
    return json([]);
  });
};

const fresh = () => ({
  calls: [],
  applications: [],
  employees: [{ id: "EMP001", name: "Ravi Perera", email: "ravi@example.test", role: "Employee", department: "Operations", status: "Active", accountNumber: "1234567890", bankName: "People's Bank", accountHolderName: "Ravi Perera" }],
});

test.describe("candidates page forms (desktop)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("Add candidate and Create application open in a drawer and close with Escape or after saving", async ({ page }) => {
    const state = fresh();
    await install(page, state);
    await page.goto("/recruitment/candidates");
    await expect(page.getByRole("form", { name: "Add candidate" })).toHaveCount(0, { timeout: 20000 });
    await page.getByRole("button", { name: "Add candidate", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Add candidate" })).toBeVisible();
    await expect(page.getByRole("form", { name: "Add candidate" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.getByRole("button", { name: "Create application", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "Create application" });
    await drawer.getByLabel("Candidate").selectOption("ann");
    await drawer.getByLabel("Job").selectOption("dev");
    await drawer.getByRole("button", { name: "Create application" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(() => state.calls.find((call) => call.method === "POST")?.body).toMatchObject({ candidateId: "ann", jobId: "dev" });
  });

  test("the status dropdown shows counts and hovering a row keeps its text readable in dark mode", async ({ page }) => {
    const state = fresh();
    state.applications.push({ id: "a1", candidateId: "ann", jobId: "dev", status: "Shortlisted", appliedAt: "2026-11-03" });
    await install(page, state);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(() => { try { localStorage.setItem("theme", "dark"); } catch { /* ignored */ } });
    await page.goto("/recruitment/candidates");
    const row = page.getByTestId("candidate-card").first();
    await expect(row).toContainText("Ann Able", { timeout: 20000 });
    await expect(page.getByRole("combobox", { name: "Status", exact: true })).toContainText("Shortlisted (1)");
    await row.hover();
    await page.waitForTimeout(500); // let the hover transition finish
    const colours = await row.evaluate((element) => {
      const parse = (value) => value.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
      const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
      return { background: luminance(parse(getComputedStyle(element).backgroundColor)), text: luminance(parse(getComputedStyle(element.querySelector("a")).color)) };
    });
    expect(colours.background).toBeLessThan(80);
    expect(colours.text).toBeGreaterThan(150);
  });
});

test("jobs are cards with application counts; a job can be closed from its card after confirmation", async ({ page }) => {
  const state = fresh();
  await install(page, state);
  await page.goto("/recruitment/jobs");
  await expect(page.getByRole("link", { name: "Software Developer", exact: true })).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("link", { name: "0 applications" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Close job" }).click();
  expect(await answer(page, "dismiss")).toContain("Close");
  expect(state.calls.some((call) => call.method === "PATCH")).toBe(false);
});

test.describe("employee management", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("an employee's name opens that employee's profile", async ({ page }) => {
    await install(page, fresh());
    await page.goto("/employees");
    await page.getByRole("link", { name: "Ravi Perera" }).click({ timeout: 20000 });
    await expect(page).toHaveURL(/\/employees\/EMP001$/);
  });

  test("a new employee is sent to the server and appears in the directory", async ({ page }) => {
    const state = fresh();
    await install(page, state);
    await page.goto("/employees");
    await page.getByRole("button", { name: "Add employee" }).first().click({ timeout: 20000 });
    const dialog = page.getByRole("dialog", { name: "Add employee" });
    const set = (name, value) => dialog.locator(`[name="${name}"]`).fill(value);
    await set("name", "Nimal Silva");
    await set("email", "nimal@example.test");
    await set("phone", "+94 77 123 4567");
    await dialog.locator('[name="role"]').selectOption("Employee");
    await dialog.locator('[name="department"]').selectOption("Operations");
    await set("designation", "Coordinator");
    await set("joiningDate", "2026-01-15");
    // A joining date needs its documented source (3A.2).
    await dialog.getByLabel("Source type").selectOption({ label: "Offer Letter" });
    await dialog.getByLabel("Source reference").fill("OL-NS-2026-01");
    await dialog.getByLabel("Source document date").fill("2026-01-02");
    await set("address", "12 Main Street");
    await set("city", "Colombo");
    await dialog.locator('[name="countryCode"]').selectOption("LK");
    await set("postalCode", "00100");
    await dialog.locator('[name="bankName"]').selectOption("People's Bank");
    await set("accountHolderName", "Nimal Silva");
    await set("accountNumber", "9876543210");
    await dialog.getByRole("button", { name: "Add employee", exact: true }).click();
    await expect(page.getByRole("link", { name: "Nimal Silva" })).toBeVisible({ timeout: 20000 });
    const posted = state.calls.find((call) => call.method === "POST" && call.path === "/api/users")?.body;
    expect(posted).toMatchObject({ name: "Nimal Silva", email: "nimal@example.test", department: "Operations", joiningDateSource: { type: "offer_letter", reference: "OL-NS-2026-01" } });
    expect(posted).not.toHaveProperty("password");
  });
});
