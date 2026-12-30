import { rowAction } from "./support/rowAction.js";
import { test, expect } from "@playwright/test";
import { absentConflictOf, calculateAttendance } from "../../server/utils/attendanceCalculation.js";
import { normalizeAttendanceTimes } from "../../server/utils/attendanceTime.js";
import { createSalaryTermService } from "../../server/services/salaryTermService.js";
import { createPayrollReadinessService } from "../../server/services/payrollReadinessService.js";
import { createFakeFirestore } from "../../server/test/support/fakeFirestore.js";

// "Absent" with clock times: the warning, HR's decision, and where an open conflict shows. A fake API stands in for the
// server; detection, calculation and readiness are the server's own code. Fictional people only.

const MESSAGE = "Attendance Conflict – Absent status with recorded working hours.";
const DATE = "2027-01-04";
const PEOPLE = [{ id: "EX-1", name: "Quin Clean", email: "quin@example.test", department: "SEO" }, { id: "EX-2", name: "Nila Fictional", email: "nila@example.test", department: "CSR" }];

const view = (record) => {
  const conflict = absentConflictOf(record);
  return { ...record, ...(conflict ? { conflict } : {}), calculation: calculateAttendance(record) };
};
const saved = (employeeId, over) => {
  const person = PEOPLE.find((item) => item.id === employeeId);
  const written = { recordType: "dailyDetailed", employeeId, date: DATE, day: "Mon", clockIn: "8:00 AM", clockOut: "5:00 PM", attendanceStatus: "Absent", leave: "", hoursSource: "", breakSource: "1", productiveSource: "", ...over };
  return { ...normalizeAttendanceTimes(written, "America/New_York"), id: `${employeeId}_${DATE}`, employeeName: person.name, department: person.department, version: 0 };
};
const fresh = () => ({ records: [saved("EX-1"), saved("EX-2", { clockIn: "", clockOut: "" })], decisions: [], errors: [], refuse: "" });

const install = async (page, state) => {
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
    const reply = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const json = (data) => reply(200, { success: true, data });
    const path = url.pathname;
    const resolve = /^\/api\/attendance\/([A-Za-z0-9_-]+)\/resolve-conflict$/.exec(path);
    if (resolve) {
      const body = request.postDataJSON();
      state.decisions.push(body);
      if (state.refuse) return reply(409, { success: false, message: state.refuse });
      const index = state.records.findIndex((item) => item.id === resolve[1]);
      const current = state.records[index];
      const changed = body.decision === "worked" ? { ...current, ...body.values, attendanceStatus: body.values.attendanceStatus } : current;
      const next = { ...changed, version: 1, conflictReview: { decision: body.decision, reason: body.reason, at: new Date().toISOString(), by: { id: "pw-hr", name: "Test HR" }, date: changed.date, clockIn: changed.clockIn, clockOut: changed.clockOut } };
      state.records[index] = next;
      return json({ ...view(next), payrollEffect: "recalculation_required" });
    }
    if (path === "/api/attendance" || path === "/api/attendance/") return json(state.records.map(view));
    if (path === "/api/attendance/monthly" || path === "/api/attendance/history") return json([]);
    const one = /^\/api\/attendance\/([A-Za-z0-9_-]+)$/.exec(path);
    if (one) return json({ record: view(state.records.find((item) => item.id === one[1])), history: [] });
    if (path === "/api/users/all") return json({ users: PEOPLE, total: PEOPLE.length });
    if (path === "/api/users/photos") return json({});
    return json([]);
  });
};

const open = async (page, state, width = 1366) => {
  await page.setViewportSize({ width, height: 900 });
  await install(page, state);
  await page.goto("/attendance");
  await expect(page.getByTestId("attendance-conflicts")).toBeVisible({ timeout: 20000 });
};
const review = async (page) => {
  await page.getByRole("button", { name: `Review conflict for Quin Clean on ${DATE}` }).click();
  return page.getByTestId("conflict-review");
};

test("the conflict is listed and counted neither as Absent nor as worked", async ({ page }, info) => {
  const state = fresh();
  await open(page, state);
  const list = page.getByTestId("attendance-conflicts");
  await expect(list).toContainText(MESSAGE);
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).toContainText("Quin Clean · 2027-01-04 · Status Absent");
  await expect(list).toContainText("HR review: not reviewed");
  const statuses = page.getByRole("list", { name: "Records by status" });
  await expect(statuses).toContainText("Absent: 1");
  await expect(statuses).toContainText("Unresolved conflict: 1");
  await expect(page.getByTestId("daily-row-EX-1")).toContainText("Unresolved conflict");
  await page.screenshot({ path: info.outputPath("conflict-list.png"), fullPage: true });

  await page.getByRole("tab", { name: "Monthly Attendance" }).click();
  await page.getByLabel("Employee", { exact: true }).selectOption("EX-1");
  await page.getByLabel("Month").fill("2027-01");
  await expect(page.getByTestId("month-conflicts")).toContainText("1 day(s) have an unresolved attendance conflict");
  await expect(page.getByTestId("month-summary").locator("div", { hasText: "Absent Days" }).last()).toContainText("0");
  expect(state.errors).toEqual([]);
});

test("the warning shows every detail, no ordinary edit is offered, and Confirm Absent needs a reason", async ({ page }, info) => {
  const state = fresh();
  await open(page, state);
  const form = await review(page);
  for (const text of [MESSAGE, "Quin Clean · EX-1", DATE, "Absent", "8:00 AM", "5:00 PM", "Unresolved", "Not reviewed"]) await expect(form).toContainText(text);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Delete record" })).toHaveCount(0);
  const record = form.getByRole("button", { name: "Record decision" });
  await expect(record).toBeDisabled();
  await form.getByRole("radio", { name: /Confirm Absent/ }).check();
  await form.getByLabel("Reason (at least 10 characters)").fill("too short");
  await expect(record).toBeDisabled();
  await form.getByLabel("Reason (at least 10 characters)").fill("Checked with the team lead and the door log.");
  await form.screenshot({ path: info.outputPath("conflict-review.png") });
  await record.click();
  await expect(page.getByTestId("attendance-conflicts")).toHaveCount(0);
  expect(state.decisions).toEqual([{ decision: "absent", reason: "Checked with the team lead and the door log.", version: 0 }]);
  await expect(page.getByText("Save this month's payroll again before confirming payment.")).toBeVisible();
  await page.getByRole("button", { name: "View or edit Quin Clean" }).click();
  await expect(page.getByTestId("conflict-decision")).toContainText("Confirmed Absent by Test HR");
  await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
  expect(state.errors).toEqual([]);
});

test("Confirm Worked sends the verified times; a refusal is shown and nothing is closed", async ({ page }, info) => {
  const state = fresh();
  await open(page, state, 390);
  const form = await review(page);
  await form.getByRole("radio", { name: /Confirm Worked/ }).check();
  await form.getByLabel("Reason (at least 10 characters)").fill("Door log and work shows a full day.");
  await form.getByRole("button", { name: "Clear Verified Clock Out" }).click();
  await form.getByRole("button", { name: "Record decision" }).click();
  await expect(form).toContainText("Enter both the verified Clock In and Clock Out");
  expect(state.decisions).toHaveLength(0);
  await form.getByLabel("Verified Clock Out hour").selectOption("6");
  await form.getByLabel("Verified Clock Out minute").selectOption("00");
  await form.getByLabel("Verified Clock Out AM/PM").selectOption("PM");
  await form.getByLabel("Reason (at least 10 characters)").fill("Door log and work shows a full day.");
  await page.screenshot({ path: info.outputPath("conflict-worked-phone.png") });
  state.refuse = "This record was changed by someone else.";
  await form.getByRole("button", { name: "Record decision" }).click();
  await expect(form).toContainText("changed by someone else");
  state.refuse = "";
  await form.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByTestId("attendance-conflicts")).toHaveCount(0);
  expect(state.decisions.at(-1)).toEqual({
    decision: "worked", reason: "Door log and work shows a full day.", version: 0,
    values: { attendanceStatus: "Present", clockIn: "8:00 AM", clockOut: "6:00 PM", breakSource: "1", hoursSource: "" },
  });
  expect(state.errors).toEqual([]);
});

test("the payroll readiness panel lists the open day with a way to review it", async ({ page }, info) => {
  const database = createFakeFirestore({ employees: { "EX-1": { name: "Quin Clean", status: "Active", department: "SEO", joiningDate: "2026-12-01" } } });
  const terms = createSalaryTermService({ database });
  const source = { type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-1", issueDate: "2026-11-05", documentDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "" };
  const created = await terms.create("EX-1", { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR", inclusiveOfAllowances: true, source }, { name: "Test HR" });
  await terms.confirm(created.id, { version: created.version, finalized: true }, { name: "Test HR" });
  database.put("attendanceRecords", "r1", saved("EX-1"));
  const service = createPayrollReadinessService({ database, terms });
  const state = fresh();
  await page.setViewportSize({ width: 1366, height: 900 });
  await install(page, state);
  await page.route((url) => url.host === "localhost:5000" && url.pathname.startsWith("/api/payroll"), async (route) => {
    const url = new URL(route.request().url());
    const data = url.pathname.endsWith("/readiness") ? await service.readiness(url.searchParams.get("period")) : {
      period: url.searchParams.get("period"),
      employees: [{ id: "EX-1", name: "Quin Clean", email: "quin@example.test", department: "SEO", status: "Active", attendanceConflictDates: [DATE], record: { fullDays: 20, halfDays: 0, laggingHours: 0, total: 20000, paymentStatus: "Unpaid", paymentHistory: [] } }],
    };
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
  });
  await page.goto("/payslip");
  await page.getByLabel("Pay period").fill("2027-01");
  await expect(page.getByTestId("hold-EX-1")).toContainText(`Attendance conflict on ${DATE}`);
  await expect(await rowAction(page, "Confirm paid")).toBeDisabled();
  const panel = page.getByTestId("readiness-panel");
  await panel.getByRole("button", { name: "Check readiness" }).click();
  const quin = panel.getByTestId("readiness-EX-1");
  await expect(quin).toContainText("Needs HR action");
  await expect(quin).toContainText(MESSAGE);
  await expect(quin).toContainText("2027-01-04: Absent · Clock In 8:00 AM · Clock Out 5:00 PM");
  await expect(quin).not.toContainText("Estimate");
  await panel.screenshot({ path: info.outputPath("readiness-conflict.png") });
  await quin.getByRole("link", { name: "Review in Attendance" }).click();
  await expect(page).toHaveURL(/\/attendance$/);
  expect(state.errors).toEqual([]);
});
