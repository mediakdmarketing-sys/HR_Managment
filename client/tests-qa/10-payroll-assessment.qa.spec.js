// Payroll from daily attendance with password-protected edits, the questionnaire screens and the scores on
// the candidate page: real browser, the whole server, Firebase emulators, fictional people only.
import process from "node:process";
import { test } from "@playwright/test";
import { verifyAttendance } from "../tests/support.payroll.js";
import { tc, expect, resetData, signInAs, hrApi, api, tokenFor, idTokenFor, watch, PASSWORD } from "./support.js";

test.beforeAll(async () => { await resetData(); });

const APP = `http://localhost:${process.env.QA_APP_PORT || "5199"}`;
// 25 Monday-to-Saturday days of November 2026: the first 16 with 9 productive hours, 9 with 8.
const DATES = Array.from({ length: 30 }, (_, index) => `2026-11-${String(index + 1).padStart(2, "0")}`).filter((date) => new Date(`${date}T00:00:00Z`).getUTCDay() !== 0).slice(0, 25);
const payrollRow = async () => (await hrApi("GET", "/payroll?period=2026-11")).data.employees.find((item) => item.id === "EMP001");
const attendance = async () => (await hrApi("GET", "/attendance")).data.filter((item) => item.employeeId === "EMP001").sort((a, b) => a.date.localeCompare(b.date));
const confirmWith = async (page, password) => {
  const dialog = page.getByRole("dialog", { name: /Confirm your password/ });
  await dialog.getByLabel("Your password").fill(password);
  await dialog.getByRole("button", { name: "Confirm" }).click();
};
const openPayroll = async (page) => {
  await page.goto("/payslip");
  await page.getByLabel("Pay period").fill("2026-11");
  await page.getByPlaceholder(/Search by name/).fill("Quin");
};

const M = "Payroll and assessments";

tc("PAY-101", { module: M, feature: "Payroll from attendance", role: "HR", severity: "Critical", scenario: "25 recorded days give 216 payable hours and no amount without a configured rate", pre: "25 fictional days", steps: "Import attendance, open November payroll and View details", data: "EMP001", expected: "216 h, 9 h short, rate not set; nothing saved" }, async ({ page, shot }) => {
  const rows = DATES.map((date, index) => ({ recordType: "dailyDetailed", employeeId: "EMP001", date, day: new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }), leave: "", attendanceStatus: "Present", clockIn: "8:00 AM", clockOut: index < 16 ? "6:00 PM" : "5:00 PM", breakSource: "1.00" }));
  const imported = await hrApi("POST", "/attendance/import", { records: rows, dryRun: false, source: "QA", sourceTimeZone: "America/New_York" });
  expect(imported.data?.imported, JSON.stringify(imported.json).slice(0, 400)).toBe(25);
  const seen = watch(page);
  await signInAs(page);
  await openPayroll(page);
  await expect(page.getByTestId("draft-hours-EMP001")).toHaveText("216 h", { timeout: 30000 });
  await expect(page.getByTestId("draft-total-EMP001")).toContainText("Rate not set");
  await page.getByRole("button", { name: "View details" }).click();
  const dialog = page.getByRole("dialog", { name: "Payroll details" });
  await expect(dialog.getByTestId("figure-required")).toHaveText("225 h");
  await expect(dialog.getByTestId("figure-shortfall")).toHaveText("9 h");
  await expect(dialog.getByTestId("figure-amount")).toHaveText("Not set");
  expect((await payrollRow()).record).toBeNull();
  await shot(page, "details");
  expect(seen.pageErrors).toEqual([]);
});

tc("PAY-102", { module: M, feature: "Password re-verification", role: "HR", severity: "Critical", scenario: "A wrong password keeps the editor shut; the right one opens it; HR confirms the rate and saves", pre: "PAY-101", steps: "Add, wrong password, right password, enter rate, save, view payslip", data: "-", expected: "216 h x 111.11 = LKR 24,000; attendance unchanged; history recorded; concise payslip" }, async ({ page, shot }) => {
  const rate = await hrApi("POST", "/salary/employees/EMP001/pay-rates", { effectiveFromMonth: "2026-11", fullDayRate: 1000, reason: "Fictional rate for this test" });
  expect(rate.status, JSON.stringify(rate.json)).toBe(201);
  const before = JSON.stringify(await attendance());
  await signInAs(page);
  await openPayroll(page);
  await page.getByRole("button", { name: "Add", exact: true }).click({ timeout: 30000 });
  await confirmWith(page, "not-the-password");
  await expect(page.getByText("Incorrect password. Please try again.")).toBeVisible({ timeout: 20000 });
  await expect(page.getByLabel(/Payable hours/)).toHaveCount(0);
  await confirmWith(page, PASSWORD);
  await expect(page.getByLabel(/Payable hours/)).toHaveValue("216", { timeout: 20000 });
  await expect(page.getByTestId("configured-rate")).toContainText("1,000.00");
  await expect(page.getByTestId("figure-amount")).toContainText("24,000.00");
  await shot(page, "editor");
  await verifyAttendance(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/Payroll saved for/)).toBeVisible({ timeout: 30000 });
  const row = await payrollRow();
  expect([row.record.total, row.record.payableHours, row.record.shortfallSeconds / 3600]).toEqual([24000, 216, 9]);
  expect(JSON.stringify(await attendance())).toBe(before);
  const history = (await hrApi("GET", "/payroll/EMP001/2026-11/history")).data;
  expect(history).toHaveLength(1);
  expect(history[0].by).toBeTruthy();
  await page.getByRole("button", { name: "View & print" }).click();
  const payslip = page.getByRole("dialog", { name: "Payslip preview" });
  await expect(payslip.locator(".ps-sheet")).toContainText("24,000.00");
  await expect(payslip.locator(".ps-sheet")).not.toContainText(/hour|Attendance|Shortfall/i);
  await shot(page, "payslip");
});

tc("PAY-103", { module: M, feature: "Unauthorised edits", role: "Various", severity: "Critical", scenario: "Signed-out, unpermitted and stale sign-ins cannot change payroll", pre: "PAY-102", steps: "PUT with no token, an HR without payroll permission, an employee, and a token whose password check is old", data: "-", expected: "401, 403, refused, 403 REAUTH_REQUIRED; record unchanged" }, async ({ note }) => {
  const body = { correctionReason: "Unauthorised attempt." };
  const none = await api(null, "PUT", "/payroll/EMP001/2026-11", body);
  expect(none.status).toBe(401);
  const limited = await api(await tokenFor("hugo@example.test"), "PUT", "/payroll/EMP001/2026-11", body);
  expect(limited.status).toBe(403);
  // A real sign-in token whose password check is more than five minutes old: wait for it to age.
  test.setTimeout(420000);
  const token = await idTokenFor("hana@example.test");
  await new Promise((resolve) => setTimeout(resolve, 305000));
  const stale = await api(token, "PUT", "/payroll/EMP001/2026-11", body);
  expect(stale.status, JSON.stringify(stale.json)).toBe(403);
  expect(stale.json.code).toBe("REAUTH_REQUIRED");
  expect((await payrollRow()).record.total).toBe(24000);
  note(`No token ${none.status}; HR without payroll ${limited.status}; old password check ${stale.status} ${stale.json.code}.`);
});

tc("PAY-104", { module: M, feature: "Attendance changes", role: "HR", severity: "Critical", scenario: "Editing attendance after saving holds payment until HR reviews and saves again", pre: "PAY-102", steps: "Edit one full day to 8 hours, reload payroll, save again", data: "-", expected: "Hold shown; figures not rewritten; a second save with a reason clears it" }, async ({ page, shot }) => {
  const record = (await attendance())[0];
  const edit = await hrApi("PUT", `/attendance/${encodeURIComponent(record.id)}`, { values: { clockOut: "5:00 PM" }, version: record.version ?? 0 });
  expect(edit.status, JSON.stringify(edit.json)).toBe(200);
  let row = await payrollRow();
  expect([row.attendanceChanged, row.record.payableHours, row.attendanceSheet.counts.payableSeconds / 3600]).toEqual([true, 216, 215]);
  const pay = await hrApi("POST", "/payroll/EMP001/2026-11/payment", { confirmActualPayment: true });
  expect(pay.status).toBe(409);
  await signInAs(page);
  await openPayroll(page);
  await expect(page.getByTestId("hold-EMP001")).toContainText("Attendance changed", { timeout: 30000 });
  await shot(page, "hold");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await confirmWith(page, PASSWORD);
  await expect(page.getByLabel(/Payable hours/)).toHaveValue("215");
  await page.getByText("Change history").click();
  await expect(page.getByTestId("payroll-history")).toContainText("Payable hours");
  await page.getByLabel(/Reason for this change/).fill("Attendance corrected for the first day.");
  await verifyAttendance(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("hold-EMP001")).toHaveCount(0, { timeout: 30000 });
  row = await payrollRow();
  expect([row.attendanceChanged, row.record.payableHours, row.record.total]).toEqual([false, 215, 23888.89]);
});

const names = "Fictional screening";

tc("QNR-101", { module: M, feature: "Questionnaire create, preview, edit, publish", role: "HR", severity: "Critical", scenario: "HR writes, previews, saves, reopens, edits and publishes a questionnaire", pre: "-", steps: "New questionnaire with one choice and one written question", data: names, expected: "Saved as draft, edited, published v1" }, async ({ page, shot }) => {
  const seen = watch(page);
  await signInAs(page);
  await page.goto("/recruitment/assessments?tab=questionnaires");
  await page.getByRole("button", { name: "New questionnaire" }).click({ timeout: 30000 });
  await page.getByLabel("Questionnaire name").fill(names);
  await page.getByLabel("Department", { exact: true }).fill("SEO");
  await page.getByRole("button", { name: "Multiple choice (one answer)" }).click();
  await page.getByLabel("Question 1 text").fill("Which tag names a page?");
  await page.getByLabel("Question 1 option 1", { exact: true }).fill("title");
  await page.getByLabel("Question 1 option 2", { exact: true }).fill("footer");
  await page.getByLabel("Question 1 option 1 is correct").check();
  await page.getByLabel("Question 1 marks").fill("4");
  await page.getByRole("button", { name: "Written answer" }).click();
  await page.getByLabel("Question 2 text").fill("Describe an audit.");
  await page.getByLabel("Question 2 marks").fill("6");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByTestId("questionnaire-preview")).toContainText("Which tag names a page?");
  await expect(page.getByTestId("questionnaire-preview")).not.toContainText("correct");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: "Back to the list" }).click();
  await page.getByRole("button", { name: `Edit ${names}` }).click();
  await page.getByLabel("Question 2 text").fill("Describe how you audit a page.");
  await page.getByRole("button", { name: "Back to the list" }).click();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await shot(page, "editor");
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Published", { exact: true }).first()).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(page.getByTestId("questionnaire-row")).toContainText("Published v1");
  await shot(page, "list");
  expect(seen.pageErrors).toEqual([]);
});

tc("CAN-101", { module: M, feature: "Scores on the candidate page", role: "HR + Candidate", severity: "Critical", scenario: "Pending, awaiting marking and completed are told apart and the score matches the saved submission", pre: "QNR-101", steps: "Assign, open the candidate page, candidate submits, HR marks, open detailed results", data: "Fictional candidate", expected: "No score before submission; 4 + 5 = 9 / 10 (90%) after marking" }, async ({ page, browser, shot }) => {
  const job = await hrApi("POST", "/recruitment/data/recruitmentJobs", { title: "Fictional SEO Role", department: "SEO", description: "Fictional", requirements: "Fictional", status: "Open" });
  const cand = await hrApi("POST", "/recruitment/data/recruitmentCandidates", { name: "Score Person", email: "score.person@example.test", source: "Email", status: "New" });
  const app = await hrApi("POST", "/recruitment/data/recruitmentApplications", { candidateId: cand.data.id, jobId: job.data.id, status: "Pending", source: "Email", appliedAt: new Date().toISOString() });
  const assigned = await hrApi("POST", `/recruitment/assessments/applications/${app.data.id}/assign`, {});
  expect(assigned.status, JSON.stringify(assigned.json)).toBe(200);
  const token = (await hrApi("POST", `/recruitment/assessments/applications/${app.data.id}/link`)).data.url.split("#t=")[1];

  await signInAs(page);
  const candidatePage = `/recruitment/candidates/${cand.data.id}`;
  const card = page.getByTestId(`candidate-assessment-${app.data.id}`);
  await page.goto(candidatePage);
  await expect(card).toContainText("Pending: not started", { timeout: 30000 });
  await expect(card.getByTestId("assessment-score")).toHaveText("No score yet");
  await expect(card.getByRole("button", { name: "View detailed results" })).toHaveCount(0);

  const guest = await browser.newContext({ baseURL: APP });
  const candidate = await guest.newPage();
  await candidate.goto(`/assessment#t=${token}`);
  await candidate.getByRole("button", { name: "Start assessment" }).click({ timeout: 30000 });
  await expect(candidate.getByTestId("question-2")).toBeVisible({ timeout: 20000 });
  await page.reload();
  await expect(card).toContainText("Incomplete: not submitted", { timeout: 30000 });
  await candidate.getByTestId("question-1").getByLabel("title").check();
  await candidate.getByTestId("question-2").getByLabel("Answer to question 2").fill("Check titles, headings and speed.");
  await candidate.getByRole("button", { name: "Submit assessment" }).click();
  await candidate.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(candidate.getByTestId("assessment-submitted")).toBeVisible({ timeout: 30000 });
  await guest.close();

  await page.reload();
  await expect(card).toContainText("Completed: awaiting marking", { timeout: 30000 });
  await expect(card.getByTestId("assessment-score")).toHaveText("Waiting for written marks");
  await card.getByRole("link", { name: "Open assessment" }).click();
  await page.getByLabel("Marks for question 2").fill("5", { timeout: 30000 });
  await page.getByLabel("Assessment result").selectOption("Passed");
  await shot(page, "assessment-edit");
  await page.getByRole("button", { name: "Save review" }).click();
  await expect(page.getByText("Review saved", { exact: true })).toBeVisible({ timeout: 20000 });

  await page.goto(candidatePage);
  await expect(card.getByTestId("assessment-score")).toHaveText("9 / 10", { timeout: 30000 });
  await expect(card.getByTestId("assessment-percent")).toHaveText("90%");
  await shot(page, "candidate-score");
  await card.getByRole("button", { name: "View detailed results" }).click();
  const dialog = page.getByRole("dialog", { name: names });
  await expect(dialog.getByTestId("result-totals")).toContainText("9 / 10");
  await expect(dialog.getByTestId("result-1")).toContainText("Correct answer");
  await expect(dialog.getByTestId("result-1")).toContainText("Marks: 4 of 4");
  await expect(dialog.getByTestId("result-2")).toContainText("Check titles, headings and speed.");
  await expect(dialog.getByTestId("result-2")).toContainText("Marks: 5 of 6");
  await shot(page, "results");
  const saved = (await hrApi("GET", `/recruitment/assessments/applications/${app.data.id}`)).data.assessment;
  expect([saved.grade.total, saved.grade.max]).toEqual([9, 10]);
});

tc("UI-101", { module: M, feature: "Responsive layout", role: "HR", severity: "Medium", scenario: "Questionnaires, the editor, the candidate page and payroll fit a phone", pre: "QNR-101", steps: "Open at 390 px", data: "-", expected: "No sideways page scroll" }, async ({ page, shot }) => {
  await signInAs(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = async (name) => {
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await shot(page, name);
    expect(extra, `${name} scrolls sideways by ${extra}px`).toBeLessThanOrEqual(1);
  };
  await page.goto("/recruitment/assessments?tab=questionnaires");
  await expect(page.getByTestId("questionnaire-row")).toBeVisible({ timeout: 30000 });
  await fits("phone-list");
  await page.getByRole("button", { name: `Edit ${names}` }).click();
  await expect(page.getByTestId("questionnaire-editor")).toBeVisible();
  await fits("phone-editor");
  await openPayroll(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 30000 });
  await confirmWith(page, PASSWORD);
  await expect(page.getByTestId("figure-amount")).toBeVisible();
  const cell = await page.getByTestId(`day-${DATES[19]}`).locator("td").last().boundingBox();
  expect(cell.x + cell.width, "the day result is fully on screen").toBeLessThanOrEqual(390);
  await fits("phone-payroll");
});
