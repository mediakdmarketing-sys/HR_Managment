import { Buffer } from "node:buffer";
import { test, expect } from "@playwright/test";

// Attendance end to end: the real screens, sign-in code, HRMS attendance routes and Firestore
// transactions, against the local Firebase EMULATORS (project "demo-hrms-test"). Fictional people
// only. Every request that is not to this computer is blocked.
//
// Run with: npm run test:e2e:emulator
const API = "http://localhost:5055";
const PASSWORD = "Test-pass-12345";
const state = async () => (await fetch(`${API}/__test/state`)).json();

const open = async (page) => {
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await page.route("**/*", (route) => (["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort()));
  expect((await fetch(`${API}/__test/reset`, { method: "POST" })).ok).toBe(true);
};
const submitLogin = async (page, email) => {
  await page.goto("/login");
  await page.getByPlaceholder("Email Address").fill(email);
  await page.getByPlaceholder("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Login", exact: true }).click();
};

const monthly = async (page) => {
  await page.getByRole("tab", { name: "Monthly Attendance" }).click();
  await page.getByLabel("Employee", { exact: true }).selectOption("EMP001");
  await page.getByLabel("Month", { exact: true }).fill("2026-11");
};
const total = (page, label) => page.getByTestId("month-summary").locator("dt", { hasText: new RegExp(`^${label}$`) }).locator("xpath=following-sibling::dd");
const day = (page, date) => page.getByTestId(`month-day-${date}`);
const contains = async (locator, texts) => { for (const text of texts) await expect(locator).toContainText(text); };

test("HR imports, types, edits and deletes attendance, and what is shown is what is stored", async ({ page }) => {
  test.setTimeout(180000);
  await open(page);
  await submitLogin(page, "hana@example.test");
  await expect(page).toHaveURL(/dashboard/, { timeout: 30000 });
  const payrollBefore = (await state()).payroll;
  await page.goto("/attendance");
  await monthly(page);
  await expect(page.getByRole("heading", { name: "No Attendance Records Found" })).toBeVisible({ timeout: 30000 });

  await page.getByRole("button", { name: "Import Attendance" }).click();
  // Without the file's time zone the rows are saved flagged and not calculated.
  await page.getByLabel("Time zone of the file's times").selectOption("America/New_York");
  const sheet = [
    "Date,Day,Clock In,Clock Out,Status,Hours,Break,Productive",
    "02-11-26,Mon,8:00 AM,6:00 PM,Present,10.00,1.00,9.00",
    "03-11-26,Tue,7:08 AM,1:21 PM,Half day,6.22,0.63,5.58",
    "08-11-26,Sun,8:00 AM,12:00 PM,Present,4.00,0.00,4.00",
  ];
  await page.locator('input[type="file"]').setInputFiles({ name: "november.csv", mimeType: "text/csv", buffer: Buffer.from(sheet.join("\r\n")) });
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByTestId("import-check")).toContainText("Nothing has been saved yet");
  expect(Object.keys((await state()).attendanceDocs)).toEqual(["EMP002_2027-01-04"]);
  await page.getByRole("button", { name: "Import 3 ready records" }).click();
  await contains(day(page, "2026-11-02"), ["Full Day", "9 h", "0 min"]);
  await contains(day(page, "2026-11-03"), ["Half day", "Short", "5 h 34 min 48 s", "3 h 25 min 12 s"]);
  await contains(day(page, "2026-11-08"), ["(holiday)", "Not calculated", "4 h"]);

  // One more day, typed in.
  await expect(page.getByText("Attendance imported successfully.")).toBeVisible();
  await page.getByRole("tab", { name: "Enter records manually" }).click();
  await page.getByLabel("Row 2 Date").fill("2026-11-04");
  await page.getByLabel("Row 2 Status").selectOption("Present");
  for (const [name, hour, period] of [["Clock In", "8", "AM"], ["Clock Out", "5", "PM"]]) {
    await page.getByLabel(`Row 2 ${name} hour`).selectOption(hour);
    await page.getByLabel(`Row 2 ${name} minute`).selectOption("00");
    await page.getByLabel(`Row 2 ${name} AM/PM`).selectOption(period);
  }
  await page.getByLabel("Row 2 Break", { exact: true }).fill("1");
  await page.getByRole("button", { name: "Check records" }).click();
  await page.getByRole("button", { name: "Import 1 ready record" }).click();
  await contains(day(page, "2026-11-04"), ["Short", "8 h", "1 h"]);
  await expect(total(page, "Recorded working days")).toHaveText("3");
  await expect(total(page, "Shortfall hours")).toHaveText("4 h 25 min 12 s");

  // Edit: the result follows the new values, and the first saved values stay.
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "View or edit 2026-11-02" }).click();
  await dialog.getByLabel("Edit Clock Out hour").selectOption("5");
  await dialog.getByLabel("Edit Hours").fill("9.00");
  await dialog.getByLabel("Edit Productivity").fill("8.00");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toHaveCount(0);
  await contains(day(page, "2026-11-02"), ["Short", "8 h", "1 h"]);
  await expect(total(page, "Shortfall hours")).toHaveText("5 h 25 min 12 s");

  let saved = await state();
  const edited = saved.attendanceDocs["EMP001_2026-11-02"];
  expect([edited.clockOut, edited.productiveSource, edited.original.clockOut, edited.calculation.result, edited.calculation.shortfallHours]).toEqual(["5:00 PM", "8.00", "6:00 PM", "short", 1]);
  const half = saved.attendanceDocs["EMP001_2026-11-03"];
  expect([half.attendanceStatus, half.hoursSource, half.breakSource, half.productiveSource]).toEqual(["Half day", "6.22", "0.63", "5.58"]);

  await page.getByRole("button", { name: "View or edit 2026-11-03" }).click();
  await dialog.getByRole("button", { name: "Delete record" }).click();
  const removal = page.getByRole("dialog", { name: "Delete Selected Records" });
  await removal.getByLabel(/Reason for deleting/).fill("Imported on the wrong day");
  await removal.getByRole("checkbox").check();
  await removal.getByRole("button", { name: "Delete 1 attendance record" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(day(page, "2026-11-03")).toHaveCount(0);

  // After a reload the stored records give the same results, in both sections.
  await page.reload();
  await page.getByRole("tab", { name: "Daily Attendance" }).click();
  await page.getByLabel("Attendance date").fill("2026-11-02");
  await contains(page.getByTestId("daily-row-EMP001"), ["Quin Clean", "Short", "8 h", "1 h"]);
  await monthly(page);
  await expect(page.getByTestId(/^month-day-/)).toHaveCount(3);

  saved = await state();
  expect(saved.attendanceAudit.map((entry) => entry.action).sort()).toEqual(["created", "created", "created", "created", "deleted", "updated"]);
  expect(new Set(saved.attendanceAudit.map((entry) => entry.by.id))).toEqual(new Set(["HR1"]));
  expect(saved.payroll).toEqual(payrollBefore);
  expect(page.errors).toEqual([]);
});

test("an employee cannot sign in to HRMS, and their sign-in token is refused by the Attendance API", async ({ page }) => {
  test.setTimeout(120000);
  await open(page);
  await submitLogin(page, "quin@example.test");
  await expect(page.getByText("This account does not have access to the HR system.")).toBeVisible({ timeout: 30000 });
  await page.goto("/attendance");
  await expect(page).toHaveURL(/login/);

  // A genuine Emulator token for the same person, sent straight to the API.
  const reply = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "quin@example.test", password: PASSWORD, returnSecureToken: true }),
  });
  const { idToken } = await reply.json();
  expect(idToken).toBeTruthy();
  for (const [method, route] of [["GET", ""], ["GET", "/EMP002_2027-01-04"], ["PUT", "/EMP002_2027-01-04"], ["DELETE", "/EMP002_2027-01-04"]]) {
    const response = await fetch(`${API}/api/attendance${route}`, { method, headers: { Authorization: `Bearer ${idToken}` } });
    expect(response.status, `${method} ${route}`).toBe(403);
  }
  expect(Object.keys((await state()).attendanceDocs)).toEqual(["EMP002_2027-01-04"]);
});
