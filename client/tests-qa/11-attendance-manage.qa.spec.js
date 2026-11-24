// Correcting attendance: delete and import again, apply an edit to other dates, delete a date or a
// month. Real browser, real server, Firebase Emulator, fictional employees only.
import { Buffer } from "node:buffer";
import { test } from "@playwright/test";
import { tc, expect, resetData, signInAs, hrApi, api, idTokenFor, watch } from "./support.js";

test.beforeAll(async () => { await resetData(); });

const M = "Attendance";
const meta = (feature, scenario, severity = "High") => ({ module: M, feature, scenario, severity, role: "HR", pre: "Fictional attendance", steps: scenario, data: "EMP001, EMP002", expected: scenario });
const weekday = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
const day = (employeeId, date, extra = {}) => ({
  recordType: "dailyDetailed", rowNumber: 2, employeeId, date, day: weekday(date),
  clockIn: "8:00 AM", clockOut: "6:00 PM", attendanceStatus: "Present", leave: "", hoursSource: "", breakSource: "1", productiveSource: "", ...extra,
});
const seed = async (...rows) => {
  const reply = await hrApi("POST", "/attendance/import", { records: rows, sourceTimeZone: "America/New_York" });
  expect(reply.status).toBe(200);
  return reply.data;
};
const all = async () => (await hrApi("GET", "/attendance")).data;
const mine = async (employeeId, month) => (await all()).filter((item) => item.employeeId === employeeId && item.date.startsWith(month)).sort((a, b) => a.date.localeCompare(b.date));
const WHY = "Fictional correction for this test.";

const openMonth = async (page, employee, month) => {
  await page.goto("/attendance");
  await page.getByRole("tab", { name: "Monthly Attendance" }).click();
  await page.getByLabel("Employee", { exact: true }).selectOption(employee);
  await page.getByLabel("Month", { exact: true }).fill(month);
};
const HEAD = "Date,Day,Clock In,Clock Out,Status,Leave,Break";
const sheet = (dates, clockOut) => ({
  name: "quin.csv", mimeType: "text/csv",
  buffer: Buffer.from([HEAD, ...dates.map((date) => `${date},${weekday(date)},8:00 AM,${clockOut},Present,,1`)].join("\r\n")),
});
const uploadAndCheck = async (page, file) => {
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByTestId("import-check")).toBeVisible();
};
const confirmIn = async (dialog, count) => {
  await dialog.getByLabel(/Reason for deleting/).fill(WHY);
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: `Delete ${count} attendance record${count === 1 ? "" : "s"}` }).click();
  await expect(dialog).toHaveCount(0);
};
const DATES = ["2026-11-02", "2026-11-03", "2026-11-04"];

tc("ATM-001", meta("Delete entire month", "A wrong monthly sheet is imported, the month is deleted (and Cancel changes nothing), and the corrected sheet is imported without a refresh", "Critical"), async ({ page, shot }) => {
  await seed(day("EMP002", "2026-11-02"), day("EMP001", "2026-10-30"));
  const seen = watch(page);
  await signInAs(page);
  await openMonth(page, "EMP001", "2026-11");
  await page.getByTestId("month-empty").getByRole("button", { name: "Import Attendance" }).click();
  await expect(page.getByTestId("import-section")).toBeInViewport();
  await page.getByLabel("Time zone of the file's times").selectOption("America/New_York");
  await uploadAndCheck(page, sheet(DATES, "1:00 PM"));
  await page.getByRole("button", { name: "Import 3 ready records" }).click();
  await expect(page.getByTestId("month-day-2026-11-04")).toContainText("Short");
  await expect(page.getByTestId("month-summary")).toContainText("Recorded working days3");
  await expect(page.getByTestId("import-notice")).toHaveText("Attendance imported successfully.");

  const before = await all();
  const dialog = page.getByRole("dialog", { name: "Delete Entire Month" });
  await page.getByRole("button", { name: "Delete Entire Month" }).click();
  await expect(dialog.getByTestId("delete-scope")).toContainText("Quin Clean · EMP001 · November 2026: 3 attendance records will be deleted.");
  await expect(dialog.getByRole("button", { name: "Delete 3 attendance records" })).toBeDisabled();
  await shot(page, "month-confirm");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  const discard = page.getByRole("alertdialog");
  if (await discard.isVisible().catch(() => false)) await discard.getByRole("button").last().click();
  await expect(dialog).toHaveCount(0);
  expect(await all()).toEqual(before);

  await page.getByRole("button", { name: "Delete Entire Month" }).click();
  await confirmIn(dialog, 3);
  await expect(page.getByTestId("month-empty")).toBeVisible();
  expect((await all()).map((item) => `${item.employeeId} ${item.date}`).sort()).toEqual(["EMP001 2026-10-30", "EMP002 2026-11-02"]);

  await page.getByTestId("month-empty").getByRole("button", { name: "Import Attendance" }).click();
  await page.getByLabel("Time zone of the file's times").selectOption("America/New_York");
  await uploadAndCheck(page, sheet(DATES, "6:00 PM"));
  await expect(page.getByTestId("import-check")).toContainText("Ready to import3");
  await page.getByRole("button", { name: "Import 3 ready records" }).click();
  await expect(page.getByTestId("month-day-2026-11-04")).toContainText("Full Day");
  await page.reload();
  await expect(page.getByTestId("month-day-2026-11-04")).toContainText("Full Day");
  expect(seen.pageErrors).toEqual([]);
  expect(seen.failed).toEqual([]);
});

tc("ATM-002", meta("Check records stays current", "A row reported as duplicate becomes ready once its record is deleted, without refreshing", "Critical"), async ({ page }) => {
  await resetData();
  await seed(day("EMP001", "2026-11-02", { clockOut: "1:00 PM" }), day("EMP001", "2026-11-03"));
  await signInAs(page);
  await openMonth(page, "EMP001", "2026-11");
  await page.getByTestId("attendance-actions").getByRole("button", { name: "Import Attendance" }).click();
  await page.getByLabel("Time zone of the file's times").selectOption("America/New_York");
  await uploadAndCheck(page, sheet(["2026-11-02"], "6:00 PM"));
  await expect(page.getByTestId("import-check")).toContainText("Duplicate (skipped)1");
  await expect(page.getByTestId("import-check")).toContainText("already has a record");

  await page.getByRole("checkbox", { name: "Select 2026-11-02" }).check();
  await page.getByRole("button", { name: "Delete selected (1)" }).click();
  await confirmIn(page.getByRole("dialog", { name: "Delete Selected Records" }), 1);
  await expect(page.getByTestId("month-day-2026-11-02")).toHaveCount(0);
  await expect(page.getByTestId("month-day-2026-11-03")).toBeVisible();
  // The old check is gone: checking again reads what is saved now.
  await expect(page.getByTestId("import-check")).toHaveCount(0);
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByTestId("import-check")).toContainText("Ready to import1");
  await page.getByRole("button", { name: "Import 1 ready record" }).click();
  await expect(page.getByTestId("month-day-2026-11-02")).toContainText("Full Day");
  await expect(page.getByTestId("month-summary")).toContainText("Recorded working days2");
});

tc("ATM-003", meta("Import scrolling", "Import Attendance brings the import section into view on desktop and phone", "Medium"), async ({ page, shot }) => {
  await resetData();
  await seed(...Array.from({ length: 20 }, (_, index) => day("EMP001", `2026-11-${String(index + 2).padStart(2, "0")}`)));
  await signInAs(page);
  for (const [name, size] of [["desktop", { width: 1366, height: 633 }], ["phone", { width: 390, height: 844 }]]) {
    await page.setViewportSize(size);
    await openMonth(page, "EMP001", "2026-11");
    const section = page.getByTestId("import-section");
    await expect(section).not.toBeInViewport();
    await page.getByTestId("attendance-actions").getByRole("button", { name: "Import Attendance" }).click();
    await expect.poll(async () => (await section.boundingBox()).y, { message: name }).toBeLessThan(160);
    expect((await section.boundingBox()).y).toBeGreaterThanOrEqual(0);
    await shot(page, `import-${name}`);
  }
});

tc("ATM-004", meta("Apply changes to other dates", "An ordinary edit changes one day; the optional apply changes only the chosen dates after review", "Critical"), async ({ page, shot }) => {
  await resetData();
  await seed(day("EMP001", "2026-11-02"), day("EMP001", "2026-11-03"), day("EMP001", "2026-11-04"), day("EMP001", "2026-11-05"), day("EMP002", "2026-11-03"));
  await signInAs(page);
  await openMonth(page, "EMP001", "2026-11");
  const dialog = page.getByRole("dialog", { name: "Edit Attendance" });
  await page.getByRole("button", { name: "View or edit 2026-11-05" }).click();
  await expect(dialog.getByLabel("Apply this change to other dates too")).not.toBeChecked();
  await dialog.getByLabel("Edit Clock Out hour").selectOption("5");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toHaveCount(0);
  expect((await mine("EMP001", "2026-11")).map((item) => item.clockOut)).toEqual(["6:00 PM", "6:00 PM", "6:00 PM", "5:00 PM"]);

  await page.getByRole("button", { name: "View or edit 2026-11-02" }).click();
  await dialog.getByLabel("Edit Clock Out hour").selectOption("1");
  await dialog.getByLabel("Apply this change to other dates too").check();
  await dialog.getByRole("button", { name: "2026-11-03, has a saved record" }).click();
  await dialog.getByRole("button", { name: "2026-11-06, no record" }).click();
  await expect(dialog.getByTestId("apply-chosen")).toContainText("2 date(s) selected: 2026-11-03, 2026-11-06");
  await dialog.getByRole("button", { name: "Review changes" }).click();
  const review = dialog.getByTestId("apply-review");
  await expect(review).toContainText("2026-11-03 · Update saved record");
  await expect(review).toContainText("Clock Out: 6:00 PM → 1:00 PM");
  await expect(review).toContainText("2026-11-06 · New record");
  const apply = dialog.getByRole("button", { name: "Apply Changes to Other Dates" });
  await dialog.getByLabel(/Reason for this change/).fill(WHY);
  await expect(apply).toBeDisabled();
  await dialog.getByLabel(/Overwrite the 1 saved record/).check();
  await shot(page, "apply-review");
  await apply.click();
  await expect(dialog).toHaveCount(0);

  const after = await mine("EMP001", "2026-11");
  expect(after.map((item) => `${item.date.slice(8)} ${item.clockOut}`)).toEqual(["02 1:00 PM", "03 1:00 PM", "04 6:00 PM", "05 5:00 PM", "06 1:00 PM"]);
  expect((await mine("EMP002", "2026-11"))[0].clockOut).toBe("6:00 PM");
  await expect(page.getByTestId("month-day-2026-11-06")).toContainText("1:00 PM");
  await expect(page.getByTestId("month-summary")).toContainText("Recorded working days5");
  const history = (await hrApi("GET", "/attendance/history?employeeId=EMP001&month=2026-11")).data.filter((entry) => entry.batch?.operation === "bulk_edit");
  expect(history.map((entry) => entry.date).sort()).toEqual(["2026-11-02", "2026-11-03", "2026-11-06"]);
  expect(history.every((entry) => entry.reason === WHY && entry.by.id === "HR1" && entry.batch.recordsAffected === 3)).toBe(true);
});

tc("ATM-005", meta("Delete selected date, audit and payroll", "Deleting one date warns about saved payroll, is audited, and does not change the payroll record", "Critical"), async ({ page, shot }) => {
  await resetData();
  await seed(day("EMP001", "2026-12-01"), day("EMP001", "2026-12-02"), day("EMP002", "2026-12-01"));
  expect((await hrApi("POST", "/salary/employees/EMP001/pay-rates", { effectiveFromMonth: "2026-12", fullDayRate: 900, reason: "Fictional rate for this test" })).status).toBe(201);
  const sheetDays = (await hrApi("GET", "/payroll?period=2026-12")).data.employees.find((item) => item.id === "EMP001").attendanceSheet.days;
  const classifications = Object.fromEntries(sheetDays.filter((item) => item.kind === "short").map((item) => [item.date, "short_day"]));
  expect((await hrApi("PUT", "/payroll/EMP001/2026-12", { payableHours: 18, bonus: 0, correctionReason: WHY, verification: { confirmed: true, classifications } })).status).toBe(200);
  const payroll = async () => (await hrApi("GET", "/payroll?period=2026-12")).data.employees.find((item) => item.id === "EMP001").record;
  const saved = await payroll();

  await signInAs(page);
  await openMonth(page, "EMP001", "2026-12");
  await page.getByRole("button", { name: "Delete Selected Date" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete Selected Date" });
  await dialog.getByLabel("Date", { exact: true }).fill("2026-12-05");
  await expect(dialog.getByTestId("delete-none")).toBeVisible();
  await dialog.getByLabel("Date", { exact: true }).fill("2026-12-02");
  await expect(dialog.getByTestId("delete-scope")).toContainText("2026-12-02: 1 attendance record will be deleted.");
  await expect(dialog.getByTestId("payroll-warning")).toContainText("already prepared");
  await shot(page, "date-confirm");
  await confirmIn(dialog, 1);
  await expect(page.getByTestId("month-day-2026-12-02")).toHaveCount(0);
  await expect(page.getByTestId("month-summary")).toContainText("Recorded working days1");
  expect((await all()).map((item) => `${item.employeeId} ${item.date}`).sort()).toEqual(["EMP001 2026-12-01", "EMP002 2026-12-01"]);

  const now = await payroll();
  expect([now.total, now.payableHours, now.paymentStatus, now.updatedAt]).toEqual([saved.total, saved.payableHours, saved.paymentStatus, saved.updatedAt]);
  const payment = await hrApi("POST", "/payroll/EMP001/2026-12/payment", { confirmActualPayment: true, paymentReference: "FICTIONAL-1" });
  expect([payment.status, payment.json.message]).toEqual([409, expect.stringContaining("Attendance changed")]);
  const entry = (await hrApi("GET", "/attendance/history?employeeId=EMP001&month=2026-12")).data.find((item) => item.action === "deleted");
  expect([entry.by.id, entry.by.name, entry.employeeId, entry.date, entry.reason, entry.before.clockOut, entry.batch.operation, entry.batch.recordsAffected]).toEqual(["HR1", "Hana Admin", "EMP001", "2026-12-02", WHY, "6:00 PM", "delete_date", 1]);
});

tc("ATM-006", meta("Permissions and server checks", "Signed-out and employee requests are refused, and an incomplete delete changes nothing", "Critical"), async () => {
  await resetData();
  await seed(day("EMP001", "2026-11-02"));
  const scope = { type: "month", employeeId: "EMP001", month: "2026-11" };
  const employee = await idTokenFor("quin@example.test");
  for (const route of ["/attendance/delete-preview", "/attendance/delete", "/attendance/EMP001_2026-11-02/apply-preview", "/attendance/EMP001_2026-11-02/apply"]) {
    expect((await api("", "POST", route, { scope })).status, route).toBe(401);
    expect([401, 403], route).toContain((await api(employee, "POST", route, { scope })).status);
  }
  const records = [{ id: "EMP001_2026-11-02", version: 0 }];
  expect((await hrApi("POST", "/attendance/delete", { scope, records })).status).toBe(400);
  expect((await hrApi("POST", "/attendance/delete", { scope: { ...scope, month: "2026-99" }, records, reason: WHY })).status).toBe(400);
  expect((await hrApi("POST", "/attendance/delete", { scope: { ...scope, employeeId: "EMP002" }, records, reason: WHY })).status).toBe(409);
  expect(await all()).toHaveLength(1);
});

tc("ATM-007", meta("Failed requests", "A delete or import that fails says so and leaves the screen and the data as they were", "High"), async ({ page }) => {
  await resetData();
  await seed(day("EMP001", "2026-11-02"));
  await signInAs(page);
  await openMonth(page, "EMP001", "2026-11");
  await page.route("**/api/attendance/delete", (route) => route.abort());
  await page.getByRole("button", { name: "Delete Entire Month" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete Entire Month" });
  await dialog.getByLabel(/Reason for deleting/).fill(WHY);
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Delete 1 attendance record" }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "None were deleted" })).toBeVisible();
  expect(await all()).toHaveLength(1);
  await page.reload();
  await page.route("**/api/attendance/import", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ success: false, message: "Could not import attendance records." }) }));
  await page.getByTestId("attendance-actions").getByRole("button", { name: "Import Attendance" }).click();
  await uploadAndCheck(page, sheet(["2026-11-03"], "6:00 PM")).catch(() => {});
  await expect(page.getByRole("alert").filter({ hasText: "Could not import attendance records." })).toBeVisible();
  await expect(page.getByTestId("month-day-2026-11-02")).toBeVisible();
  expect(await all()).toHaveLength(1);
});

tc("ATM-008", meta("Responsive dialogs", "The new actions and dialogs fit desktop and phone without sideways scrolling", "Medium"), async ({ page, shot }) => {
  await resetData();
  await seed(...DATES.map((date) => day("EMP001", date)));
  const seen = watch(page);
  await signInAs(page);
  for (const [name, size] of [["desktop", { width: 1366, height: 633 }], ["phone", { width: 390, height: 700 }]]) {
    await page.setViewportSize(size);
    const noSideways = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), name).toBeLessThanOrEqual(1);
    await openMonth(page, "EMP001", "2026-11");
    await page.getByRole("checkbox", { name: "Select all 3 shown records" }).check();
    await noSideways();
    await shot(page, `list-${name}`);
    await page.getByRole("button", { name: "Delete selected (3)" }).click();
    const remove = page.getByRole("dialog", { name: "Delete Selected Records" });
    await expect(remove.getByTestId("delete-list")).toContainText("2026-11-04");
    await expect(remove.getByRole("button", { name: "Cancel" })).toBeInViewport();
    await noSideways();
    await page.waitForTimeout(300);
    await shot(page, `delete-${name}`);
    await remove.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "View or edit 2026-11-02" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Attendance" });
    await edit.getByLabel("Apply this change to other dates too").check();
    await edit.getByTestId("apply-dates").scrollIntoViewIfNeeded();
    await expect(edit.getByRole("button", { name: "Review changes" })).toBeInViewport();
    await noSideways();
    await page.waitForTimeout(300);
    await shot(page, `apply-${name}`);
  }
  expect(seen.pageErrors).toEqual([]);
});
