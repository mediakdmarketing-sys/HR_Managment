import { rowAction } from "./support/rowAction.js";
import { test, expect } from "@playwright/test";
import { confirmWithPassword, fakePasswordCheck, verifyAttendance } from "./support.payroll.js";

// The calculated month on the Payroll screen: review, corrections with reasons, blockers and the two-stage
// leave conflict, against a fake API. All data is made up.

const calculation = {
  salary: "26000.00", currency: "LKR", workingDays: 26, absentDays: 1, unpaidLeaveDays: 0, shortSeconds: 0, netPay: "25000.00",
  deductions: { absence: "1000.00", unpaidLeave: "0.00", shortTime: "0.00", total: "1000.00" },
  salarySource: { document: { reference: "OL-TEST-1" } },
  days: [{ date: "2027-01-04", effect: "absent", shortSeconds: 0, leave: "", reason: "" }, { date: "2027-01-06", effect: "none", shortSeconds: 0, leave: "", reason: "" }],
};
const conflict = { date: "2027-01-05", requestId: "l1", leaveType: "Annual Leave", paidLeave: true, evidenceKey: "key-1", attendance: [{ status: "Present", clockIn: "9:00 AM", clockOut: "7:00 PM" }], stage1: null, stage2: null, state: "open" };

const install = async (page, { record = null, blocked = false } = {}) => {
  const state = { saved: [], decisions: [], conflict: { ...conflict }, blocked };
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
    const at = url.pathname.replace(/^\/api/, "");
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (at.endsWith("/calculation")) {
      if (request.method() === "POST") {
        state.saved.push(request.postDataJSON());
        return json({ source: "system" });
      }
      return json({
        employeeId: "e1", period: "2027-01", state: state.blocked ? "needs_action" : "ready",
        blockers: state.blocked ? [{ code: "ATTENDANCE_LEAVE_CONFLICT", message: "Approved leave and recorded work disagree.", action: "Decide it below.", dates: ["2027-01-05"] }] : [],
        warnings: [], notes: [], leaveConflicts: blocked ? [state.conflict] : [], calculation, adjustments: record?.adjustments || [], netPay: "25000.00",
        record, manualRecord: Boolean(record) && record.source !== "system", changedSinceSaved: false,
      });
    }
    if (at.includes("/leave-conflicts/")) {
      const body = request.postDataJSON();
      state.decisions.push(body);
      if (body.stage === 1) state.conflict = { ...state.conflict, state: "verified", stage1: { by: "Test HR", finding: body.finding, reason: body.reason } };
      else {
        state.conflict = { ...state.conflict, state: "resolved", stage2: { by: "Test HR", outcome: body.outcome, reason: body.reason } };
        state.blocked = false;
      }
      return json({});
    }
    if (at === "/payroll") {
      return json({ period: "2027-01", employees: [{ id: "e1", name: "Test One", email: "one@example.test", department: "Design", status: "Active", record, payslipNumber: "", suggested: { fullDayRate: 1000, halfDayRate: 500, laggingHourRate: 100, increment: 0 } }] });
    }
    return json([]);
  });
  await fakePasswordCheck(page);
  return state;
};

const open = async (page) => {
  await page.goto("/payslip");
  await page.getByLabel("Pay period").fill("2027-01");
};

test("HR reviews the figures and a correction cannot be saved without a reason", async ({ page }) => {
  const state = await install(page);
  await open(page);
  await page.getByRole("button", { name: "Calculate", exact: true }).click({ timeout: 25000 });
  const dialog = page.getByRole("dialog", { name: "Payroll calculation for Test One" });
  await expect(dialog.getByTestId("calc-salary")).toContainText("26,000.00");
  await expect(dialog.getByTestId("calc-absence")).toContainText("1,000.00");
  await expect(dialog.getByTestId("calc-net")).toContainText("25,000.00");
  await expect(dialog.getByTestId("calc-unrecorded")).toContainText("1");
  await dialog.getByRole("button", { name: "Add correction" }).click();
  await dialog.getByLabel("Correction 1", { exact: true }).fill("Project bonus");
  await dialog.getByLabel("Amount 1").fill("500");
  await expect(dialog.getByRole("button", { name: "Save payroll" })).toBeDisabled();
  await dialog.getByLabel("Reason for correction 1").fill("Approved by the manager");
  await expect(dialog.getByTestId("calc-net")).toContainText("25,500.00");
  await verifyAttendance(dialog);
  await dialog.getByRole("button", { name: "Save payroll" }).click();
  await confirmWithPassword(page);
  await expect.poll(() => state.saved.length).toBe(1);
  expect(state.saved[0].adjustments).toEqual([{ label: "Project bonus", type: "add", amount: "500", reason: "Approved by the manager" }]);
});

test("replacing a hand-entered record needs a reason", async ({ page }) => {
  const state = await install(page, { record: { period: "2027-01", total: 20000, fullDays: 20, halfDays: 0, laggingHours: 0, paymentStatus: "Unpaid", legacyCurrency: "LKR", payslipNumber: "T-1" } });
  await open(page);
  await (await rowAction(page, "Review")).click();
  const dialog = page.getByRole("dialog", { name: "Payroll calculation for Test One" });
  await expect(dialog.getByText("A hand-entered record of")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save payroll" })).toBeDisabled();
  await dialog.getByLabel("Reason for changing the saved payroll (at least 10 characters)").fill("Replace with the calculation");
  await verifyAttendance(dialog);
  await dialog.getByRole("button", { name: "Save payroll" }).click();
  await confirmWithPassword(page);
  await expect.poll(() => state.saved[0]?.changeReason).toBe("Replace with the calculation");
});

test("an open leave conflict blocks saving until both stages are recorded with reasons", async ({ page }) => {
  const state = await install(page, { blocked: true });
  await open(page);
  await page.getByRole("button", { name: "Calculate", exact: true }).click({ timeout: 25000 });
  const dialog = page.getByRole("dialog", { name: "Payroll calculation for Test One" });
  await expect(dialog.getByTestId("calculation-blockers")).toContainText("Approved leave and recorded work disagree.");
  await expect(dialog.getByRole("button", { name: "Save payroll" })).toBeDisabled();
  await expect(dialog.getByTestId("calc-net")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Record stage 1" })).toBeDisabled();
  await dialog.getByLabel("Reason for 2027-01-05 (at least 10 characters)").fill("Checked the door log");
  await dialog.getByRole("button", { name: "Record stage 1" }).click();
  await dialog.getByLabel("Stage 2: what the day finally was").selectOption("worked");
  await dialog.getByLabel("Reason for 2027-01-05 (at least 10 characters)").fill("Team lead confirmed the work");
  await dialog.getByRole("button", { name: "Record stage 2" }).click();
  await verifyAttendance(dialog);
  await expect(dialog.getByRole("button", { name: "Save payroll" })).toBeEnabled();
  expect(state.decisions.map((item) => [item.stage, item.finding || item.outcome, item.evidenceKey])).toEqual([[1, "attendance_genuine", "key-1"], [2, "worked", "key-1"]]);
});
