// Correcting attendance and what payroll then does with it: real browser, real server, Firebase
// Emulator, fictional employees only.
import { Buffer } from "node:buffer";
import { test } from "@playwright/test";
import { verifyAttendance } from "../tests/support.payroll.js";
import { API, PASSWORD, api, expect, hrApi, resetData, signInAs, tc, watch } from "./support.js";

test.beforeEach(async () => { await resetData(); });

const M = "Attendance and payroll";
const meta = (feature, scenario, severity = "Critical") => ({ module: M, feature, scenario, severity, role: "HR", pre: "Fictional attendance", steps: scenario, data: "EMP001, EMP002", expected: scenario });
const WHY = "Fictional correction for this test.";
const MONTH = "2026-11";
const DATES = ["2026-11-02", "2026-11-03", "2026-11-04"];
const weekday = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
const day = (employeeId, date, extra = {}) => ({
  recordType: "dailyDetailed", rowNumber: 2, employeeId, date, day: weekday(date),
  clockIn: "8:00 AM", clockOut: "6:00 PM", attendanceStatus: "Present", leave: "", hoursSource: "", breakSource: "1", productiveSource: "", ...extra,
});
const seed = async (...rows) => {
  const reply = await hrApi("POST", "/attendance/import", { records: rows, sourceTimeZone: "America/New_York" });
  expect(reply.status, JSON.stringify(reply.json)).toBe(200);
  return reply.data;
};
const all = async () => (await hrApi("GET", "/attendance")).data;
const mine = async (employeeId = "EMP001") => (await all()).filter((item) => item.employeeId === employeeId && item.date.startsWith(MONTH)).sort((a, b) => a.date.localeCompare(b.date));
const payroll = async (employeeId = "EMP001") => (await hrApi("GET", `/payroll?period=${MONTH}`)).data.employees.find((item) => item.id === employeeId);
const setRate = async () => expect((await hrApi("POST", "/salary/employees/EMP001/pay-rates", { effectiveFromMonth: MONTH, fullDayRate: 900, reason: "Fictional rate for this test" })).status).toBe(201);
// A payroll saved through the API, with every short day classified as HR would.
const savePayroll = async (extra = {}) => {
  const sheet = (await payroll()).attendanceSheet;
  const classifications = Object.fromEntries(sheet.days.filter((item) => item.kind === "short").map((item) => [item.date, "short_day"]));
  const reply = await hrApi("PUT", `/payroll/EMP001/${MONTH}`, { bonus: 0, correctionReason: WHY, verification: { confirmed: true, classifications }, ...extra });
  expect(reply.status, JSON.stringify(reply.json)).toBe(200);
};
const deleteMonth = async () => {
  const records = (await mine()).map(({ id, version = 0 }) => ({ id, version }));
  const reply = await hrApi("POST", "/attendance/delete", { scope: { type: "month", employeeId: "EMP001", month: MONTH }, records, reason: WHY });
  expect(reply.status, JSON.stringify(reply.json)).toBe(200);
};

const HEAD = "Date,Day,Clock In,Clock Out,Status,Leave,Break";
const csv = (rows) => ({ name: "quin.csv", mimeType: "text/csv", buffer: Buffer.from([HEAD, ...rows].join("\r\n")) });
const sheet = (dates, clockOut) => csv(dates.map((date) => `${date},${weekday(date)},8:00 AM,${clockOut},Present,,1`));
const openAttendance = async (page) => {
  await page.goto("/attendance");
  await page.getByRole("tab", { name: "Monthly Attendance" }).click();
  await page.getByLabel("Employee", { exact: true }).selectOption("EMP001");
  await page.getByLabel("Month", { exact: true }).fill(MONTH);
};
const check = async (page, file) => {
  await page.getByLabel("Time zone of the file's times").selectOption("America/New_York");
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByTestId("import-check")).toBeVisible();
};
const importSheet = async (page, clockOut) => {
  await page.getByTestId("month-empty").getByRole("button", { name: "Import Attendance" }).click();
  await check(page, sheet(DATES, clockOut));
  await page.getByRole("button", { name: "Import 3 ready records" }).click();
  await expect(page.getByTestId("import-notice")).toHaveText("Attendance imported successfully.");
};
const openPayroll = async (page) => {
  await page.goto("/payslip");
  await page.getByLabel("Pay period").fill(MONTH);
  await page.getByPlaceholder(/Search by name/).fill("Quin");
  await expect(page.getByTestId("payroll-row-EMP001")).toBeVisible({ timeout: 30000 });
};
const unlock = async (page) => {
  const dialog = page.getByRole("dialog", { name: /Confirm your password/ });
  await dialog.getByLabel("Your password").fill(PASSWORD);
  await dialog.getByRole("button", { name: "Confirm" }).click();
};
const save = async (page) => {
  await verifyAttendance(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog", { name: /payroll/i })).toHaveCount(0, { timeout: 30000 });
};

tc("SYNC-001", meta("Correct attendance, recalculate payroll", "Wrong sheet imported and paid for on screen, deleted, corrected, flagged, recalculated and saved; a paid month then stays unchanged"), async ({ page, shot }) => {
  await setRate();
  await seed(day("EMP002", "2026-11-02"));
  const seen = watch(page);
  await signInAs(page);

  // 1-2. The wrong sheet (4 productive hours a day) and a saved, unpaid payroll made from it.
  await openAttendance(page);
  await importSheet(page, "1:00 PM");
  await openPayroll(page);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await unlock(page);
  await expect(page.getByLabel(/Payable hours/)).toHaveValue("12");
  await save(page);
  await expect(page.getByTestId("payroll-row-EMP001")).toContainText("1,200.00");

  // 3-6. Delete it, import the corrected sheet: the table and its totals show the new values at once.
  await openAttendance(page);
  await page.getByRole("button", { name: "Delete Entire Month" }).click();
  const remove = page.getByRole("dialog", { name: "Delete Entire Month" });
  await expect(remove.getByTestId("payroll-warning")).toContainText("already prepared");
  await remove.getByLabel(/Reason for deleting/).fill(WHY);
  await remove.getByRole("checkbox").check();
  await remove.getByRole("button", { name: "Delete 3 attendance records" }).click();
  await importSheet(page, "6:00 PM");
  await expect(page.getByTestId("attendance-table")).toBeInViewport();
  await expect(page.getByTestId("import-check")).toHaveCount(0);
  await expect(page.getByTestId("month-day-2026-11-04")).toContainText("Full Day");
  await expect(page.getByTestId("month-summary")).toContainText("Recorded working days3");
  await expect(page.getByTestId("month-summary")).toContainText("Productive hours27 h");
  await shot(page, "after-import");

  // 7. Payroll says it is out of date, shows both figures and will not print the old payslip.
  await openPayroll(page);
  await expect(page.getByTestId("hold-EMP001")).toContainText("Attendance changed");
  await expect(page.getByTestId("outdated-EMP001")).toContainText("27 h");
  await expect(page.getByTestId("outdated-EMP001")).toContainText("2,700.00");
  await expect(page.getByRole("button", { name: "View & print" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "WhatsApp" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Confirm paid" })).toBeDisabled();
  expect((await payroll()).record.total).toBe(1200);
  await page.getByRole("button", { name: "View details" }).click();
  const details = page.getByRole("dialog", { name: "Payroll details" });
  await expect(details.getByTestId("details-outdated")).toContainText("2,700.00");
  await details.getByRole("button", { name: "Close" }).first().click();
  await shot(page, "outdated");

  // 8-9. Review, recalculate and save. Nothing was saved before this.
  await page.getByRole("button", { name: "Review & recalculate" }).click();
  await unlock(page);
  const editor = page.getByTestId("recalculation");
  await expect(editor.getByTestId("figures-saved")).toContainText("12 h");
  await expect(editor.getByTestId("figures-saved")).toContainText("1,200.00");
  await expect(editor.getByTestId("figures-latest")).toContainText("27 h");
  await expect(editor.getByTestId("figures-latest")).toContainText("2,700.00");
  await expect(page.getByLabel(/Payable hours/)).toHaveValue("27");
  await shot(page, "recalculate");
  await page.getByLabel(/Reason for this change/).fill(WHY);
  await save(page);
  await expect(page.getByTestId("hold-EMP001")).toHaveCount(0);
  await expect(page.getByTestId("outdated-EMP001")).toHaveCount(0);
  const saved = (await payroll()).record;
  expect([saved.total, saved.payableHours, saved.paymentStatus]).toEqual([2700, 27, "Unpaid"]);

  // 10. The payslip preview and its PDF are built from the new figures.
  await page.getByRole("button", { name: "View & print" }).click();
  const payslip = page.getByRole("dialog", { name: "Payslip preview" });
  await expect(payslip.locator(".ps-sheet")).toContainText("2,700.00");
  await expect(payslip.locator(".ps-sheet")).not.toContainText("1,200.00");
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), payslip.getByRole("button", { name: /Download/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/^Payslip-.*-2026-11\.pdf$/);

  // 11. Paid: attendance changes afterwards are only reported.
  expect((await hrApi("POST", `/payroll/EMP001/${MONTH}/payment`, { confirmActualPayment: true, paymentReference: "FICTIONAL-1" })).status).toBe(200);
  const paid = (await payroll()).record;
  await deleteMonth();
  await seed(...DATES.map((date) => day("EMP001", date, { clockOut: "1:00 PM" })));
  await openPayroll(page);
  await expect(page.getByTestId("paid-changed-EMP001")).toContainText("paid figures are unchanged");
  await expect(page.getByRole("button", { name: "Locked" })).toBeDisabled();
  expect((await payroll()).record).toEqual(paid);
  await shot(page, "paid-changed");
  await page.getByRole("button", { name: "View details" }).click();
  await expect(page.getByTestId("details-paid-changed")).toBeVisible();
  expect((await mine("EMP002"))).toHaveLength(1);
  expect(seen.pageErrors).toEqual([]);
});

tc("SYNC-002", meta("Manual and typed payroll hours", "Hours typed without attendance, or in place of it, are flagged and not carried over once attendance changes"), async ({ page }) => {
  await setRate();
  await savePayroll({ payableHours: 100 });
  expect((await payroll()).attendanceChanged).toBe(false);
  await seed(...DATES.map((date) => day("EMP001", date)));
  expect((await payroll()).attendanceChanged).toBe(true);
  const refused = await hrApi("POST", `/payroll/EMP001/${MONTH}/payment`, { confirmActualPayment: true });
  expect([refused.status, refused.json.message]).toEqual([409, expect.stringContaining("Attendance changed")]);

  await signInAs(page);
  await openPayroll(page);
  await page.getByRole("button", { name: "Review & recalculate" }).click();
  await unlock(page);
  await expect(page.getByTestId("recalculation").getByTestId("figures-saved")).toContainText("100 h");
  await expect(page.getByLabel(/Payable hours/)).toHaveValue("27");
  await page.getByRole("button", { name: "Cancel" }).click();

  // Hours HR typed over attendance are not carried over either.
  await savePayroll({ payableHours: 20 });
  const [first] = await mine();
  expect((await hrApi("PUT", `/attendance/${first.id}`, { values: { clockOut: "5:00 PM" }, version: first.version })).status).toBe(200);
  await openPayroll(page);
  await page.getByRole("button", { name: "Review & recalculate" }).click();
  await unlock(page);
  await expect(page.getByTestId("recalculation").getByTestId("figures-saved")).toContainText("20 h");
  await expect(page.getByLabel(/Payable hours/)).toHaveValue("26");
});

tc("SYNC-003", meta("Changes made elsewhere", "An open Payroll page, an open editor and a shared payslip link all notice attendance changed somewhere else"), async ({ page }) => {
  await setRate();
  await seed(...DATES.map((date) => day("EMP001", date)));
  await savePayroll();
  const share = await hrApi("POST", `/payroll/EMP001/${MONTH}/share`, { pdf: Buffer.from("%PDF-1.4 fictional").toString("base64") });
  expect(share.status, JSON.stringify(share.json)).toBe(201);
  const link = `${API}/payslips/${share.data.token}`;
  expect((await fetch(link)).status).toBe(200);

  await signInAs(page);
  await openPayroll(page);
  await expect(page.getByTestId("outdated-EMP001")).toHaveCount(0);
  const edit = async (clockOut) => {
    const [first] = await mine();
    expect((await hrApi("PUT", `/attendance/${first.id}`, { values: { clockOut }, version: first.version })).status).toBe(200);
  };
  await edit("5:00 PM");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("outdated-EMP001")).toContainText("26 h");
  expect((await fetch(link)).status).toBe(404);

  // Attendance changes while the editor is open: the save is refused and the editor shows the latest.
  await page.getByRole("button", { name: "Review & recalculate" }).click();
  await unlock(page);
  await page.getByLabel(/Reason for this change/).fill(WHY);
  await verifyAttendance(page);
  await edit("4:00 PM");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("The latest figures are shown now.", { exact: false })).toBeVisible({ timeout: 30000 });
  await expect(page.getByLabel(/Payable hours/)).toHaveValue("25");
  expect((await payroll()).record.payableHours).toBe(27);
});

tc("SYNC-004", meta("Consistency after every operation", "Add, edit, apply, delete selected, delete date and delete month keep attendance, totals and payroll in step; old monthly totals are never used", "High"), async ({ page }) => {
  await setRate();
  const legacy = await hrApi("POST", "/attendance/import", { records: [{ recordType: "monthlySummary", employeeId: "EMP001", month: MONTH, department: "SEO", daysPresent: "22", fullDays: "20", halfDays: "2", totalHoursSource: "176", otherHoursSource: "0" }] });
  expect(legacy.data.imported, JSON.stringify(legacy.json)).toBe(1);
  await seed(day("EMP002", "2026-11-02"));
  const consistent = async (step) => {
    const row = await payroll();
    const records = await mine();
    const worked = records.reduce((sum, record) => sum + record.calculation.productiveSeconds, 0);
    expect([row.attendanceSheet.counts.recordedDays, row.attendanceSheet.counts.workedSeconds], step).toEqual([records.length, worked]);
    return row;
  };
  await seed(...DATES.map((date) => day("EMP001", date)));
  await consistent("add");
  await savePayroll();
  const [first, second] = await mine();
  expect((await hrApi("PUT", `/attendance/${first.id}`, { values: { clockOut: "5:00 PM" }, version: 0 })).status).toBe(200);
  expect((await consistent("edit")).attendanceChanged).toBe(true);
  await savePayroll();
  const values = { ...(await mine())[1], clockOut: "4:00 PM" };
  const body = { values: { date: values.date, day: values.day, clockIn: values.clockIn, clockOut: values.clockOut, attendanceStatus: values.attendanceStatus, leave: "", hoursSource: "", breakSource: "1", productiveSource: "" }, version: 0, dates: ["2026-11-05"] };
  const plan = (await hrApi("POST", `/attendance/${second.id}/apply-preview`, body)).data;
  const applied = await hrApi("POST", `/attendance/${second.id}/apply`, { ...body, reason: WHY, overwrite: true, reviewed: plan.targets.map(({ date, version }) => ({ date, version })) });
  expect(applied.status, JSON.stringify(applied.json)).toBe(200);
  expect((await consistent("apply")).attendanceChanged).toBe(true);
  await savePayroll();
  const [one] = await mine();
  expect((await hrApi("POST", "/attendance/delete", { scope: { type: "records" }, records: [{ id: one.id, version: one.version }], reason: WHY })).status).toBe(200);
  expect((await consistent("delete selected")).attendanceChanged).toBe(true);
  await savePayroll();
  const [next] = await mine();
  expect((await hrApi("POST", "/attendance/delete", { scope: { type: "date", employeeId: "EMP001", date: next.date }, records: [{ id: next.id, version: next.version }], reason: WHY })).status).toBe(200);
  expect((await consistent("delete date")).attendanceChanged).toBe(true);
  await savePayroll();
  await deleteMonth();
  expect((await consistent("delete month")).attendanceChanged).toBe(true);

  // The old monthly total is still stored as history, and no screen or figure comes from it.
  expect((await hrApi("GET", "/attendance/monthly")).data).toHaveLength(1);
  expect((await mine("EMP002"))).toHaveLength(1);
  await signInAs(page);
  await openAttendance(page);
  await expect(page.getByTestId("month-empty")).toBeVisible();
  await openPayroll(page);
  await expect(page.getByTestId("outdated-EMP001")).toContainText("0 min");
});

tc("SYNC-005", meta("Import messages", "Partial and failed imports are summarised without a false success, and a batch that fails part way says what was saved", "High"), async ({ page, shot }) => {
  await signInAs(page);
  await openAttendance(page);
  await page.getByTestId("month-empty").getByRole("button", { name: "Import Attendance" }).click();
  await check(page, sheet(DATES.slice(0, 2), "6:00 PM"));
  // A colleague saves one of the two days between the check and the import.
  await seed(day("EMP001", DATES[0]));
  await page.getByRole("button", { name: "Import 2 ready records" }).click();
  await expect(page.getByTestId("import-notice")).toContainText("1 record imported. 1 not imported.");
  await expect(page.getByTestId("import-notice")).toContainText("already has a record");
  await expect(page.getByTestId("import-notice")).not.toContainText("successfully");
  await expect(page.getByTestId("month-day-2026-11-03")).toBeVisible();
  await shot(page, "partial");

  // Nothing saved at all: an error, never a success message.
  await page.getByTestId("attendance-actions").getByRole("button", { name: "Import Attendance" }).click();
  await check(page, sheet([DATES[2]], "6:00 PM"));
  await seed(day("EMP001", DATES[2]));
  await page.getByRole("button", { name: "Import 1 ready record" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "No records were imported." })).toBeVisible();
  await expect(page.getByTestId("import-notice")).toHaveCount(0);

  // 501 rows go in two batches; the second request fails after the first saved its row.
  let real = 0;
  await page.route("**/api/attendance/import", (route) => {
    if (route.request().postDataJSON().dryRun) return route.continue();
    real += 1;
    return real === 1 ? route.continue() : route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ success: false, message: "Could not import attendance records." }) });
  });
  await page.reload();
  await page.getByTestId("attendance-actions").getByRole("button", { name: "Import Attendance" }).click();
  await check(page, csv(Array.from({ length: 501 }, () => "2026-11-05,Thu,8:00 AM,6:00 PM,Present,,1")));
  // Each batch is checked on its own, so the repeated row in the second batch also reads as ready.
  await page.getByRole("button", { name: "Import 2 ready records" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "1 record(s) were saved before the import stopped." })).toBeVisible({ timeout: 60000 });
  await expect(page.getByTestId("month-day-2026-11-05")).toBeVisible();
  await expect(page.getByTestId("import-notice")).toHaveCount(0);
  expect(await mine()).toHaveLength(4);
});

tc("SYNC-006", meta("Daily import and phone", "A daily import on a phone returns to the table with a success message and no sideways scrolling", "Medium"), async ({ page, shot }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await signInAs(page);
  await page.goto("/attendance");
  await page.getByRole("tab", { name: "Daily Attendance" }).click();
  await page.getByLabel("Attendance date").fill("2026-11-02");
  await page.getByTestId("attendance-actions").getByRole("button", { name: "Import Attendance" }).click();
  await expect(page.getByTestId("import-section")).toBeInViewport();
  await page.getByLabel("Time zone of the file's times").selectOption("America/New_York");
  await page.locator('input[type="file"]').setInputFiles({ name: "day.csv", mimeType: "text/csv", buffer: Buffer.from("Employee ID,Date,Day,Clock In,Clock Out,Status,Leave,Break\r\nEMP001,2026-11-02,Mon,8:00 AM,6:00 PM,Present,,1") });
  await page.getByRole("button", { name: "Check records" }).click();
  await page.getByRole("button", { name: "Import 1 ready record" }).click();
  await expect(page.getByTestId("import-notice")).toHaveText("Attendance imported successfully.");
  await expect(page.getByTestId("import-notice")).toBeInViewport();
  await expect(page.getByTestId("daily-row-EMP001")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Import complete|^Import 1/ })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await shot(page, "phone");
  expect((await api("", "GET", "/attendance")).status).toBe(401);
});
