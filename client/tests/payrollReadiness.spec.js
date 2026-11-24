import { test, expect } from "@playwright/test";
import { createSalaryTermService } from "../../server/services/salaryTermService.js";
import { createPayrollReadinessService } from "../../server/services/payrollReadinessService.js";
import { calculateAttendance } from "../../server/utils/attendanceCalculation.js";
import { createFakeFirestore } from "../../server/test/support/fakeFirestore.js";

// The read-only readiness panel (Phase 3A.4). A fake API stands in for the server; the answer comes from the server's
// own service on an in-memory database. Fictional people and figures only.

const HR = { name: "Test HR" };
const source = { type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-1", issueDate: "2026-11-05", documentDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "" };
const person = (name, over = {}) => ({ name, status: "Active", department: "SEO", joiningDate: "2026-12-01", ...over });

const fresh = async () => {
  const database = createFakeFirestore({
    employees: { ready: person("Ada Ready"), left: person("Bo Leaver", { status: "Not Active", lastWorkingDate: "2027-01-15" }), none: person("Cy NoSalary") },
  });
  const terms = createSalaryTermService({ database });
  for (const id of ["ready", "left"]) {
    const created = await terms.create(id, { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR", inclusiveOfAllowances: true, source }, HR);
    await terms.confirm(created.id, { version: created.version, finalized: true }, HR);
  }
  const record = { employeeId: "ready", recordType: "dailyDetailed", date: "2027-01-05", attendanceStatus: "Present", clockIn: "09:00", clockOut: "15:50", breakSource: "1:00" };
  database.put("attendanceRecords", "r1", { ...record, calculation: calculateAttendance(record) });
  return { database, service: createPayrollReadinessService({ database, terms }), requests: [], errors: [] };
};

const install = async (page, state, role = "HR") => {
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.addInitScript((userRole) => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw", name: "Test User", role: userRole }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  }, role);
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const reply = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/payroll")) state.requests.push(`${request.method()} ${url.pathname}`);
    if (url.pathname === "/api/payroll/readiness") return reply(200, { success: true, data: await state.service.readiness(url.searchParams.get("period")) });
    if (url.pathname === "/api/payroll") return reply(200, { success: true, data: { period: url.searchParams.get("period"), employees: [] } });
    return reply(200, { success: true, data: [] });
  });
};

test("HR sees who is ready, what blocks whom, the warnings and notes; nothing on the panel changes anything", async ({ page }, info) => {
  const state = await fresh();
  const before = JSON.stringify(["employees", "salaryTerms", "attendanceRecords", "payrollRecords"].map((name) => state.database.dump(name)));
  await page.setViewportSize({ width: 1366, height: 900 });
  await install(page, state);
  await page.goto("/payslip");
  const panel = page.getByTestId("readiness-panel");
  await expect(panel).toBeVisible({ timeout: 20000 });
  expect(state.requests.filter((item) => item.includes("readiness"))).toEqual([]);
  await page.getByLabel("Pay period").fill("2027-01");
  await panel.getByRole("button", { name: "Check readiness" }).click();
  await expect(panel.getByTestId("readiness-notices")).toContainText("all other approved leave is unpaid");
  await expect(panel.getByTestId("readiness-counts")).toContainText("No blockers found (preview): 2");
  await expect(panel.getByTestId("readiness-ready")).toContainText("Estimate before HR corrections, not a saved or paid amount");
  await expect(panel.getByTestId("readiness-counts")).toContainText("Needs HR action: 1");
  const ada = panel.getByTestId("readiness-ready");
  await expect(ada).toContainText("short time 3 h 10 min");
  await expect(ada).toContainText("LKR 997.15");
  await expect(ada).toContainText("with no verified attendance (not paid)");
  await expect(panel.getByTestId("readiness-left")).toContainText("LASTWORKINGDATE_WARNING");
  await expect(panel.getByTestId("readiness-left")).toContainText("EMPLOYMENT_NOT_ACTIVE_NOTE");
  await expect(panel.getByTestId("readiness-left")).toContainText("LKR 40,000.00");
  await expect(panel.getByTestId("readiness-none")).toContainText("SALARY_MISSING");
  await expect(panel.getByTestId("readiness-none")).not.toContainText("Estimate");
  await expect(panel.getByRole("button")).toHaveCount(1);
  await panel.screenshot({ path: info.outputPath("readiness-panel.png") });
  expect(state.requests.every((item) => item.startsWith("GET "))).toBe(true);
  expect(JSON.stringify(["employees", "salaryTerms", "attendanceRecords", "payrollRecords"].map((name) => state.database.dump(name)))).toBe(before);
  expect(state.errors).toEqual([]);
});

test("a month before January 2027 is not calculated, and another month's answer is not left on screen", async ({ page }) => {
  const state = await fresh();
  await install(page, state);
  await page.goto("/payslip");
  const panel = page.getByTestId("readiness-panel");
  await expect(panel).toBeVisible({ timeout: 20000 });
  await page.getByLabel("Pay period").fill("2026-12");
  await panel.getByRole("button", { name: "Check readiness" }).click();
  await expect(panel.getByTestId("readiness-notices")).toContainText("never calculates or changes them");
  await expect(panel.getByTestId("readiness-ready")).toHaveCount(0);
  await page.getByLabel("Pay period").fill("2027-02");
  await expect(panel.getByTestId("readiness-notices")).toHaveCount(0);
});

test("a Finance account does not reach the payroll page or the panel (the client area is HR only)", async ({ page }) => {
  const state = await fresh();
  await install(page, state, "Finance");
  await page.goto("/payslip");
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("readiness-panel")).toHaveCount(0);
  expect(state.requests.filter((item) => item.includes("readiness"))).toEqual([]);
});
