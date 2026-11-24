import fs from "node:fs";
import { test, expect } from "@playwright/test";
import { buildXlsx } from "../src/utils/tableExport.js";
import { calculateAttendance } from "../../server/utils/attendanceCalculation.js";
import { validateAttendanceRecord } from "../../server/utils/attendanceValidation.js";

// Daily and Monthly Attendance against a fake API that applies the server's own validation and
// working-hours rule; saving and duplicate handling are covered by server tests. All fictional.

const NINE = "Date,Day,Clock In,Clock Out,Status,Leave,Hours,Break,Productivity";
const PEOPLE = [
  { id: "EX-1", name: "Quin Clean", email: "quin@example.test", department: "SEO" },
  { id: "EX-2", name: "Nila Fictional", email: "nila@example.test", department: "CSR" },
  { id: "EX-3", name: "Omar Placeholder", email: "omar@example.test", department: "CSR" },
];

const stored = (employeeId, record) => {
  const person = PEOPLE.find((item) => item.id === employeeId);
  const full = { recordType: "dailyDetailed", clockIn: "", clockOut: "", leave: "", hoursSource: "", breakSource: "", productiveSource: "", ...record };
  return { ...full, id: employeeId + "_" + full.date, employeeId, employeeName: person.name, department: person.department, calculation: calculateAttendance(full) };
};

const fresh = () => ({ records: [], summaries: [], checks: 0, saves: [], sources: [], requests: [], history: [], refuse: "", errors: [] });

const HR = { id: "pw-hr", name: "Test HR" };
const valuesOf = (record) => Object.fromEntries(["date", "day", "clockIn", "clockOut", "attendanceStatus", "leave", "hoursSource", "breakSource", "productiveSource"].map((field) => [field, record[field] ?? ""]));
const log = (state, action, record, before, after) => state.history.push({ id: "h" + state.history.length, action, historyId: record.historyId || record.id, employeeId: record.employeeId, date: record.date, at: new Date().toISOString(), by: HR, before, after });

const importRecords = (state, { records, dryRun, source }) => {
  const claimed = new Set();
  state.sources.push(source || "import");
  const rows = records.map((record) => {
    const { value, error } = validateAttendanceRecord(record, { requireClocks: source === "manual" });
    const person = value && PEOPLE.find((item) => (value.employeeId ? item.id === value.employeeId : item.email === value.email));
    if (error || !person) return { rowNumber: record.rowNumber, status: "failed", message: error || "Employee was not found." };
    const key = person.id + "_" + value.date;
    if (claimed.has(key) || state.records.some((item) => item.id === key)) {
      const message = person.name + " already has a record. It is kept and not overwritten.";
      return { rowNumber: record.rowNumber, status: "duplicate", message, reason: message };
    }
    claimed.add(key);
    if (!dryRun) {
      const saved = stored(person.id, value);
      state.records.push(saved);
      log(state, "created", saved, null, valuesOf(saved));
    }
    return { rowNumber: record.rowNumber, status: dryRun ? "ready" : "imported", message: person.name + ", " + value.date };
  });
  const count = (status) => rows.filter((row) => row.status === status).length;
  if (dryRun) {
    state.checks += 1;
    return { ready: count("ready"), duplicates: count("duplicate"), failed: count("failed"), skipped: 0, rows };
  }
  state.saves.push(records);
  return { imported: count("imported"), duplicates: count("duplicate"), skipped: count("failed"), failed: 0, results: rows };
};

// One saved record, as the server's record endpoints behave.
const recordRequest = (state, method, id, body) => {
  const index = state.records.findIndex((item) => item.id === id);
  if (index < 0) return [404, "That attendance record was not found."];
  const record = state.records[index];
  const history = () => state.history.filter((entry) => entry.historyId === (record.historyId || record.id));
  if (method === "GET") return [200, { record, history: history() }];
  if (state.refuse) return [500, state.refuse];
  if (Number(body.version ?? 0) !== Number(record.version ?? 0)) return [409, "This record was changed by someone else."];
  if (method === "DELETE") {
    log(state, "deleted", record, valuesOf(record), null);
    state.records.splice(index, 1);
    return [200, { id }];
  }
  const { value, error } = validateAttendanceRecord({ ...body.values, recordType: "dailyDetailed", employeeId: record.employeeId }, { requireClocks: true });
  if (error) return [400, error];
  const nextId = record.employeeId + "_" + value.date;
  if (nextId !== id && state.records.some((item) => item.id === nextId)) return [409, "This employee already has a record for " + value.date + ". It was not changed."];
  const next = { ...stored(record.employeeId, value), historyId: record.historyId || id, version: Number(record.version || 0) + 1, original: record.original || valuesOf(record) };
  state.records[index] = next;
  log(state, "updated", next, valuesOf(record), valuesOf(next));
  return [200, next];
};

const install = async (page, state, role = "HR") => {
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(message.text())) state.errors.push(message.text()); });
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.addInitScript((userRole) => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: userRole }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  }, role);
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const path = url.pathname;
    if (path.startsWith("/api/attendance")) state.requests.push(request.method() + " " + path);
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (path === "/api/attendance/import") return json(importRecords(state, request.postDataJSON()));
    if (path === "/api/attendance" || path === "/api/attendance/") return json(state.records);
    if (path === "/api/attendance/monthly") return json(state.summaries);
    if (path === "/api/attendance/history") {
      return json(state.history.filter((entry) => entry.employeeId === url.searchParams.get("employeeId") && entry.date.startsWith(url.searchParams.get("month"))).reverse());
    }
    // The reviewed delete: the list first, then exactly that list, with a reason.
    if (path === "/api/attendance/delete-preview") {
      const found = state.records.filter((record) => request.postDataJSON().ids.includes(record.id));
      return json({ count: found.length, records: found.map((record) => ({ ...record, version: record.version ?? 0 })), payroll: [] });
    }
    if (path === "/api/attendance/delete") {
      const items = request.postDataJSON().records;
      for (const item of items) {
        const [status, result] = recordRequest(state, "DELETE", item.id, { version: item.version });
        if (status !== 200) return route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ success: false, message: result }) });
      }
      return json({ deleted: items.length, payroll: [] });
    }
    const one = /^\/api\/attendance\/([A-Za-z0-9_-]+)$/.exec(path);
    if (one) {
      const [status, result] = recordRequest(state, request.method(), one[1], request.method() === "GET" ? {} : request.postDataJSON());
      return status === 200 ? json(result) : route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ success: false, message: result }) });
    }
    if (path === "/api/users/all") return json({ users: PEOPLE, total: PEOPLE.length });
    if (path === "/api/users/photos") return json({});
    return json([]);
  });
};

const open = async (page, state) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await install(page, state);
  await page.goto("/attendance");
  await expect(page.getByLabel("Attendance date")).toBeVisible({ timeout: 20000 });
};
const section = (page, name) => page.getByRole("tab", { name: name + " Attendance" }).click();
const daily = (page, date = "2026-11-02") => page.getByLabel("Attendance date").fill(date);
const monthly = async (page, employee = "EX-1", month = "2026-11") => {
  await section(page, "Monthly");
  await page.getByLabel("Employee", { exact: true }).selectOption(employee);
  await page.getByLabel("Month", { exact: true }).fill(month);
};
const csv = (name, lines) => ({ name, mimeType: "text/csv", buffer: Buffer.from(lines.join("\r\n")) });
// A file is checked only after HR says which time zone it was exported in.
const upload = async (page, file) => {
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.getByLabel(/Time zone of the file/).selectOption("unknown");
};
const templateButton = (page) => page.getByRole("button", { name: /Download .*Template/ });
const download = async (page) => {
  const [file] = await Promise.all([page.waitForEvent("download"), templateButton(page).click()]);
  return { name: file.suggestedFilename(), path: await file.path() };
};
const firstLine = (path) => fs.readFileSync(path, "utf8").split("\r\n")[0];
const check = (page) => page.getByRole("button", { name: "Check records" });

const DAY_SHEET = [
  "Employee ID," + NINE,
  "EX-1,02-11-26,Mon,8:00 AM,6:00 PM,Present,,10.00,0.75,9.25",
  "EX-2,02-11-26,Mon,8:00 AM,6:00 PM,present,,,2,",
  "EX-3,02-11-26,Mon,,,No clock out,,,,",
];

test("there are two sections only, each with one template button for HR's columns", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await expect(page.getByRole("tablist", { name: "Attendance section" }).getByRole("tab")).toHaveText(["Daily Attendance", "Monthly Attendance"]);
  await expect(page.getByText(/Payroll Monthly Summary|CSV document format|Previously imported monthly totals/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Export/ })).toHaveCount(0);
  await expect(page.getByText(/8 hours|Required Work|Clock In Now/i)).toHaveCount(0);
  await page.getByText(/Rules waiting for HR confirmation/).click();
  // Overnight shifts are no longer a waiting rule (New York time decides the working day).
  await expect(page.getByTestId("pending-decisions").getByRole("listitem")).toHaveCount(1);

  await daily(page);
  await expect(templateButton(page)).toHaveText(/Download Daily Attendance Template/);
  const day = await download(page);
  expect(day.name).toBe("daily-attendance-template.csv");
  expect(firstLine(day.path)).toBe("Employee ID," + NINE);

  await monthly(page);
  // An empty month shows the import once HR asks for it.
  await page.getByRole("button", { name: "Import Attendance" }).click();
  await expect(templateButton(page)).toHaveCount(1);
  const month = await download(page);
  expect(month.name).toBe("monthly-attendance-template.csv");
  expect(firstLine(month.path)).toBe(NINE);
  await page.getByLabel("Template file type").selectOption("xlsx");
  expect((await download(page)).name).toBe("monthly-attendance-template.xlsx");
  expect(state.errors).toEqual([]);
});

test("Daily: a sheet for several employees is checked, confirmed, then shown with Full Day and lagging", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await daily(page);
  await upload(page, csv("monday.csv", DAY_SHEET));
  await expect(page.getByText("Selected: monday.csv")).toBeVisible();
  await check(page).click();
  await expect(page.getByTestId("import-check")).toContainText("Nothing has been saved yet");
  await expect(page.getByTestId("import-check")).toContainText("Row 2: ready — Quin Clean, 2026-11-02");
  expect(state.records).toHaveLength(0);

  await page.getByRole("button", { name: "Import 3 ready records" }).click();
  await expect(page.getByTestId("import-notice")).toHaveText("Attendance imported successfully.");
  await expect(page.getByTestId("daily-row-EX-1")).toContainText("Full Day");
  await expect(page.getByTestId("daily-row-EX-1")).toContainText("9 h 15 min");
  await expect(page.getByTestId("daily-row-EX-1")).toContainText("No issues");
  for (const text of ["Short", "8 h", "1 h"]) await expect(page.getByTestId("daily-row-EX-2")).toContainText(text);
  for (const text of ["Not calculated", "No clock out", "Needs HR review", "Clock Out is missing"]) await expect(page.getByTestId("daily-row-EX-3")).toContainText(text);
  await expect(page.getByRole("table").filter({ has: page.getByTestId("daily-row-EX-1") }).getByRole("columnheader")).toHaveText(["Employee", "Date", "Clock In", "Clock Out", "HR Status", "Hours", "Break", "Productive Hours", "Result", "Shortfall", "Review Status", "Actions"]);
  await expect(page.getByRole("list", { name: "Records by status" })).toContainText("Present: 2");
  await expect(page.getByRole("list", { name: "Records by status" })).toContainText("No clock out: 1");

  // The same sheet again: every row is shown as already saved, and nothing can be imported.
  // The panel cleared itself after the import.
  await expect(page.getByTestId("import-check")).toHaveCount(0);
  await upload(page, csv("monday-again.csv", DAY_SHEET));
  await check(page).click();
  await expect(page.getByTestId("import-check")).toContainText("Row 2: duplicate — Quin Clean already has a record");
  await expect(page.getByRole("button", { name: "Import 0 ready records" })).toBeDisabled();
  expect(state.records).toHaveLength(3);
  expect(state.errors).toEqual([]);
});

test("Daily: wrong files and bad rows are explained with row numbers, and Close starts again", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await daily(page);
  const messages = page.getByTestId("import-validation");

  await upload(page, csv("totals.csv", ["Employee,Email,Department,Month,Days Present,Total Hours,Full Days,Half Days,Other Hours", "A,a@example.test,SEO,2026-11,1,9,1,0,0"]));
  await expect(messages).toContainText("monthly totals file");
  await upload(page, csv("no-id.csv", [NINE, "02-11-26,Mon,,,Absent,,,,"]));
  await expect(messages).toContainText("no Employee ID or Email column");
  await upload(page, csv("extra.csv", ["Employee ID," + NINE + ",Overtime", "EX-1,02-11-26,Mon,,,Absent,,,,,1"]));
  await expect(messages).toContainText("Unexpected column(s): Overtime");
  await upload(page, csv("twice.csv", ["Employee ID," + NINE + ",Productive", "EX-1,02-11-26,Mon,,,Absent,,,,,"]));
  await expect(messages).toContainText("More than one column means the same thing: Productive");

  await upload(page, csv("bad.csv", ["Employee ID," + NINE, "EX-1,03-11-26,Tue,,,Absent,,,,", "EX-2,02-11-26,Tue,25:00,,Late,,x,,"]));
  await expect(messages).toContainText("Row 2: The date 2026-11-03 is not the selected date 2026-11-02.");
  await expect(messages).toContainText('Row 3: Day "Tue" does not match');
  await expect(messages).toContainText("Row 3: Status must be one of");
  await expect(messages).toContainText("Row 3: Clock In must be a time");
  await expect(check(page)).toBeDisabled();
  expect(state.checks).toBe(0);

  await page.getByRole("button", { name: "Remove file and start over" }).click();
  await expect(messages).toHaveCount(0);
  await expect(page.getByText("Editable data preview")).toHaveCount(0);
  await upload(page, csv("good.csv", DAY_SHEET));
  await expect(messages).toHaveCount(0);
  await check(page).click();
  await expect(page.getByTestId("import-check")).toBeVisible();
  expect(state.saves).toEqual([]);
});

const work = (date, day, extra) => ({ date, day, clockIn: "8:00 AM", clockOut: "6:00 PM", breakSource: "1", attendanceStatus: "Present", ...extra });
const total = (page, label) => page.getByTestId("month-summary").locator("dt", { hasText: new RegExp("^" + label + "$") }).locator("xpath=following-sibling::dd");
const rows = (page) => page.getByTestId(/^month-day-/);

test("Monthly: a few records show totals, only the recorded days and a short list of missing dates", async ({ page }) => {
  const state = fresh();
  state.records.push(
    stored("EX-1", work("2026-11-02", "Mon")),
    stored("EX-1", work("2026-11-03", "Tue", { breakSource: "2" })),
    stored("EX-1", work("2026-11-04", "Wed", { attendanceStatus: "Half day", clockOut: "12:30 PM", breakSource: "0.5" })),
    stored("EX-1", { date: "2026-11-05", day: "Thu", attendanceStatus: "Absent" }),
    stored("EX-1", { date: "2026-11-06", day: "Fri", attendanceStatus: "Leave", leave: "Annual leave" }),
    stored("EX-1", work("2026-11-09", "Mon", { clockOut: "", attendanceStatus: "No clock out" })),
    stored("EX-1", work("2026-11-10", "Tue", { breakSource: "" })),
    stored("EX-2", { date: "2026-11-11", day: "Wed", attendanceStatus: "Absent" }),
    stored("EX-1", work("2026-10-30", "Fri")),
  );
  await open(page, state);
  await monthly(page);
  await expect(rows(page)).toHaveCount(7);
  await expect(page.getByText("No record", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("month-day-2026-11-02")).toContainText("Full Day");
  for (const text of ["Short", "8 h", "1 h"]) await expect(page.getByTestId("month-day-2026-11-03")).toContainText(text);
  for (const text of ["Half day", "Short", "4 h", "5 h"]) await expect(page.getByTestId("month-day-2026-11-04")).toContainText(text);
  await expect(page.getByTestId("month-day-2026-11-10")).toContainText("Break is not recorded");
  for (const [label, value] of [["Recorded working days", "7"], ["Full Days", "1"], ["Short Days", "2"], ["Productive hours", "21 h"], ["Break hours", "4.50 h"], ["Shortfall hours", "6 h"], ["Absent Days", "1"], ["Leave Days", "19"], ["No Clock Out Days", "1"], ["Needs HR review", "2"]]) {
    await expect(total(page, label)).toHaveText(value);
  }
  await expect(page.getByTestId("missing-dates")).toContainText("working date(s) have No record and count as unpaid Leave Days (not Absent; no attendance is created): 7, 11–14, 16–21, 23–28, 30");
  await expect(page.getByTestId("month-summary")).toContainText("HR marked 1 day(s) as Half day");

  // Switching month and employee shows that selection only. Hour totals are hidden when there are none.
  await page.getByLabel("Month", { exact: true }).fill("2026-10");
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByTestId("month-day-2026-10-30")).toContainText("Full Day");
  await page.getByLabel("Month", { exact: true }).fill("2026-11");
  await page.getByLabel("Search employee").fill("nila");
  await page.getByLabel("Employee", { exact: true }).selectOption("EX-2");
  await expect(rows(page)).toHaveCount(1);
  await expect(total(page, "Absent Days")).toHaveText("1");
  await expect(total(page, "Productive hours")).toHaveText("—");
  expect(state.errors).toEqual([]);
});

test("Monthly: a complete month lists every day and has nothing missing", async ({ page }) => {
  const state = fresh();
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  for (let number = 1; number <= 30; number += 1) {
    const date = "2026-11-" + String(number).padStart(2, "0");
    state.records.push(stored("EX-1", work(date, names[new Date(date + "T00:00:00Z").getUTCDay()])));
  }
  await open(page, state);
  await monthly(page);
  await expect(rows(page)).toHaveCount(30);
  await expect(page.getByTestId("missing-dates")).toHaveCount(0);
  // November 2026 has five Sundays: holidays, with their hours shown but no result.
  await expect(total(page, "Recorded working days")).toHaveText("25");
  await expect(total(page, "Full Days")).toHaveText("25");
  await expect(total(page, "Short Days")).toHaveText("0");
  await expect(total(page, "Shortfall hours")).toHaveText("0 min");
  await expect(page.getByTestId("month-summary")).toContainText("Productive hours include 45 h worked on Sunday");
  for (const text of ["(holiday)", "Not calculated", "Sunday is a holiday", "9 h"]) await expect(page.getByTestId("month-day-2026-11-08")).toContainText(text);
  expect(state.errors).toEqual([]);
});

test("Monthly: an empty month explains itself and offers import or manual entry", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await monthly(page);
  const empty = page.getByTestId("month-empty");
  await expect(empty.getByRole("heading", { name: "No Attendance Records Found" })).toBeVisible();
  await expect(empty).toContainText("Quin Clean · EX-1 · November 2026");
  await expect(empty).toContainText("No attendance records are available for the selected employee in the selected month. You can import this employee's attendance sheet or add attendance records manually.");
  await expect(page.getByTestId("month-summary")).toHaveCount(0);
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);

  await empty.getByRole("button", { name: "Import Attendance" }).click();
  await expect(page.locator('input[type="file"]')).toHaveCount(1);
  await upload(page, csv("day.csv", [NINE, "02-11-26,Mon,8:00 AM,6:00 PM,Present,,,1,"]));
  await check(page).click();
  await page.getByRole("button", { name: "Import 1 ready record" }).click();
  // The first record of the month appears, with the success message above the table.
  await expect(page.getByTestId("month-day-2026-11-02")).toContainText("Full Day");
  await expect(page.getByTestId("import-notice")).toHaveText("Attendance imported successfully.");
  await expect(empty).toHaveCount(0);

  await page.getByLabel("Month", { exact: true }).fill("2026-09");
  await empty.getByRole("button", { name: "Add Attendance Manually" }).click();
  await expect(page.getByLabel("Row 2 Date")).toBeVisible();
  expect(state.errors).toEqual([]);
});

const HR_SAMPLE = ["Date,Day,Clock In,Clock Out,Status,Hours,Break,Productive", "01-12-26,Tue,7:08 AM,1:21 PM,Half day,6.22,0.63,5.58", "02-12-26,Wed,7:01 AM,12:45 PM,Half day,5.72,0.50,5.22"];

test("HR's original sample imports as supplied, with its values kept and half days left to HR", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await monthly(page, "EX-1", "2026-12");
  await page.getByRole("button", { name: "Import Attendance" }).click();
  await upload(page, csv("hr-sample.csv", HR_SAMPLE));
  await expect(page.getByTestId("import-header-note")).toHaveText(['The "Productive" column is read as Productivity.', "There is no Leave column, so Leave is left blank."]);
  await expect(page.getByTestId("import-validation")).toHaveCount(0);
  await check(page).click();
  await page.getByRole("button", { name: "Import 2 ready records" }).click();
  const first = page.getByTestId("month-day-2026-12-01");
  for (const text of ["7:08 AM", "1:21 PM", "Half day", "6.22", "0.63", "5 h 34 min 48 s", "Short", "3 h 25 min 12 s"]) await expect(first).toContainText(text);
  await expect(page.getByTestId("month-day-2026-12-02")).toContainText("3 h 46 min 48 s");
  expect(state.saves.at(-1)[0]).toMatchObject({ date: "2026-12-01", leave: "", hoursSource: "6.22", breakSource: "0.63", productiveSource: "5.58" });
  expect(state.errors).toEqual([]);
});

test("manual entry: calendar date, automatic day, time pickers, add and remove rows, check before saving", async ({ page }) => {
  const state = fresh();
  await page.addInitScript(() => {
    window.pickerOpened = 0;
    HTMLInputElement.prototype.showPicker = () => { window.pickerOpened += 1; };
  });
  await open(page, state);
  await monthly(page);
  await page.getByRole("button", { name: "Add Attendance Manually" }).click();
  const time = async (row, name, hour, minute, period) => {
    await page.getByLabel(`Row ${row} ${name} hour`).selectOption(hour);
    await page.getByLabel(`Row ${row} ${name} minute`).selectOption(minute);
    await page.getByLabel(`Row ${row} ${name} AM/PM`).selectOption(period);
  };

  const date = page.getByLabel("Row 2 Date");
  await expect(date).toHaveAttribute("type", "date");
  await expect(date).toHaveAttribute("min", "2026-11-01");
  await expect(date).toHaveAttribute("max", "2026-11-30");
  await date.click();
  expect(await page.evaluate(() => window.pickerOpened)).toBeGreaterThan(0);
  await date.fill("2026-11-02");
  await expect(page.getByLabel("Row 2 Day")).toHaveValue("Mon");
  await expect(page.getByLabel("Row 2 Day")).toHaveAttribute("readonly", "");
  await page.getByLabel("Row 2 Status").selectOption("Present");
  await time(2, "Clock In", "8", "00", "AM");
  // Nothing is filled in on HR's behalf.
  for (const name of ["Row 2 Leave", "Row 2 Hours", "Row 2 Break", "Row 2 Productivity"]) await expect(page.getByLabel(name, { exact: true })).toHaveValue("");
  const messages = page.getByTestId("import-validation");
  await expect(messages).toContainText("Row 2: Clock In and Clock Out are required for Present.");
  await page.getByLabel("Row 2 Clock Out hour").selectOption("6");
  await expect(messages).toContainText("Row 2: Clock Out must be a time");
  await time(2, "Clock Out", "6", "00", "PM");
  await page.getByLabel("Row 2 Break", { exact: true }).fill("1");
  await expect(messages).toHaveCount(0);

  await page.getByRole("button", { name: "Add row" }).first().click();
  await expect(page.getByLabel("Row 3 Date")).toHaveAttribute("type", "date");
  await expect(page.getByLabel("Row 3 Clock In hour")).toBeVisible();
  await page.getByLabel("Row 3 Date").fill("2026-11-02");
  await page.getByLabel("Row 3 Status").selectOption("Absent");
  await check(page).click();
  await expect(page.getByTestId("import-check")).toContainText("Row 3: duplicate");
  expect(state.records).toHaveLength(0);

  await page.getByLabel("Row 3 Date").fill("2026-11-03");
  await page.getByRole("button", { name: "Add row" }).first().click();
  await expect(page.getByLabel("Row 4 Date")).toBeVisible();
  await page.getByRole("button", { name: /Remove row 4|Delete row 4/ }).click();
  await expect(page.getByLabel("Row 4 Date")).toHaveCount(0);
  await check(page).click();
  await expect(page.getByTestId("import-check")).toContainText("Nothing has been saved yet");
  expect(state.records).toHaveLength(0);
  await page.getByRole("button", { name: "Import 2 ready records" }).click();

  await expect(page.getByTestId("month-day-2026-11-02")).toContainText("Full Day");
  await expect(page.getByTestId("month-day-2026-11-03")).toContainText("Absent");
  expect(state.sources.every((source) => source === "manual")).toBe(true);
  expect(state.saves.at(-1)[0]).toMatchObject({ clockIn: "8:00 AM", clockOut: "6:00 PM", hoursSource: "", productiveSource: "" });
  expect(state.errors).toEqual([]);
});

test("Monthly: one employee's sheet imports with only the required columns and Leave, as CSV or Excel", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await monthly(page);
  await page.getByRole("button", { name: "Import Attendance" }).click();
  const SIX = "Date,Day,Clock In,Clock Out,Status,Leave";
  await upload(page, csv("six.csv", [SIX, "02-11-26,Mon,8:00 AM,5:00 PM,Present,", "01-12-26,Tue,,,Absent,"]));
  await expect(page.getByTestId("import-validation")).toContainText("Row 3: The date 2026-12-01 is not in the selected month 2026-11.");

  // Times as Excel stores them (fraction of a day) and hours as numbers.
  const workbook = buildXlsx(NINE.split(","), [["03-11-26", "Tue", (7 * 60 + 8) / 1440, (18 * 60 + 21) / 1440, "Present", "", 11.22, 0.63, 10.58]], "Attendance");
  await upload(page, { name: "november.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(workbook) });
  await expect(page.getByLabel("Row 2 Clock In", { exact: true })).toHaveValue("7:08 AM");
  await check(page).click();
  await page.getByRole("button", { name: "Import 1 ready record" }).click();
  await expect(page.getByTestId("month-day-2026-11-03")).toContainText("Full Day");

  // A different month is a new attempt.
  await page.getByLabel("Month", { exact: true }).fill("2026-10");
  await expect(page.getByText("Editable data preview")).toHaveCount(0);
  await page.getByLabel("Month", { exact: true }).fill("2026-11");

  await upload(page, csv("six.csv", [SIX, "02-11-26,Mon,8:00 AM,5:00 PM,Present,"]));
  await check(page).click();
  await page.getByRole("button", { name: "Import 1 ready record" }).click();
  for (const text of ["Not calculated", "Break not recorded", "Needs HR review"]) await expect(page.getByTestId("month-day-2026-11-02")).toContainText(text);
  expect(state.saves.at(-1)[0]).toMatchObject({ employeeId: "EX-1", date: "2026-11-02", hoursSource: "", breakSource: "", productiveSource: "" });
  expect(state.errors).toEqual([]);
});

test("a saved record can be viewed, edited and deleted, and a failure keeps it", async ({ page }) => {
  const state = fresh();
  state.records.push(stored("EX-1", work("2026-11-02", "Mon", { hoursSource: "10.00" })), stored("EX-1", work("2026-11-03", "Tue")));
  await open(page, state);
  await monthly(page);
  const view = page.getByRole("button", { name: "View or edit 2026-11-02" });
  const dialog = page.getByRole("dialog");
  await view.click();
  await expect(dialog).toContainText("Quin Clean · EX-1");
  for (const text of ["2026-11-02", "8:00 AM", "6:00 PM", "Present", "10.00"]) await expect(dialog.getByTestId("saved-values")).toContainText(text);
  await expect(dialog.getByLabel("Edit Clock Out hour")).toHaveValue("6");

  // Moving onto a day that already has a record is refused, and nothing changes.
  await dialog.getByLabel("Edit Date").fill("2026-11-03");
  await expect(dialog.getByLabel("Edit Day")).toHaveValue("Tue");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog.getByRole("alert")).toContainText("already has a record for 2026-11-03");
  await dialog.getByLabel("Edit Date").fill("2026-11-02");

  state.refuse = "The record could not be saved. The record is unchanged.";
  await dialog.getByLabel("Edit Clock Out hour").selectOption("5");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog.getByRole("alert")).toContainText("unchanged");
  expect(state.records[0].clockOut).toBe("6:00 PM");

  state.refuse = "";
  await dialog.getByLabel("Edit Hours").fill("");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("month-day-2026-11-02")).toContainText("1 h");
  await expect(page.getByTestId("month-day-2026-11-02")).toContainText("Short");

  await view.click();
  await expect(dialog.getByTestId("original-values")).toContainText("6:00 PM");
  await expect(dialog.getByTestId("saved-values")).toContainText("5:00 PM");
  await expect(dialog.getByTestId("record-history")).toContainText("Clock Out: 6:00 PM → 5:00 PM");

  // Deleting lists what will go, and needs a reason and a confirmation.
  const remove = page.getByRole("dialog", { name: "Delete Selected Records" });
  const confirmDelete = remove.getByRole("button", { name: "Delete 1 attendance record" });
  await dialog.getByRole("button", { name: "Delete record" }).click();
  await expect(remove.getByTestId("delete-list")).toContainText("2026-11-02");
  await expect(remove.getByTestId("delete-list")).toContainText("Quin Clean");
  await expect(confirmDelete).toBeDisabled();
  await remove.getByRole("button", { name: "Cancel" }).click();
  await expect(remove).toHaveCount(0);
  expect(state.records).toHaveLength(2);

  state.refuse = "The record could not be deleted. It is unchanged.";
  await dialog.getByRole("button", { name: "Delete record" }).click();
  await remove.getByLabel(/Reason for deleting/).fill("Wrong sheet imported for this day.");
  await remove.getByRole("checkbox").check();
  await confirmDelete.click();
  await expect(remove.getByRole("alert")).toContainText("unchanged");
  expect(state.records).toHaveLength(2);

  state.refuse = "";
  await remove.getByRole("checkbox").check();
  await confirmDelete.click();
  await expect(dialog).toHaveCount(0);
  await expect(rows(page)).toHaveCount(1);
  await page.getByText("Change history for this month").click();
  await expect(page.getByTestId("record-history")).toContainText("Deleted 2026-11-02 by Test HR");
  expect(state.errors.filter((error) => !/status of (409|500)/.test(error))).toEqual([]);
});

test("Daily and Monthly show the same result for a record, and say why one cannot be calculated", async ({ page }) => {
  const state = fresh();
  state.records.push(
    stored("EX-1", work("2026-11-02", "Mon", { attendanceStatus: "Half day", clockOut: "2:00 PM", hoursSource: "6.00", breakSource: "1.00", productiveSource: "5.00" })),
    stored("EX-2", work("2026-11-02", "Mon", { hoursSource: "10.00", productiveSource: "7.50" })),
  );
  await open(page, state);
  await daily(page);
  const cells = ["Half day", "6.00", "1.00", "5 h", "Short", "4 h", "No issues"];
  for (const text of cells) await expect(page.getByTestId("daily-row-EX-1")).toContainText(text);
  const conflict = page.getByTestId("daily-row-EX-2");
  for (const text of ["Not calculated", "Reported 7.50", "Needs HR review", "Productivity 7.50 does not match"]) await expect(conflict).toContainText(text);
  await monthly(page);
  for (const text of cells) await expect(page.getByTestId("month-day-2026-11-02")).toContainText(text);
  expect(state.errors).toEqual([]);
});

test("the result is visible without sideways scrolling on desktop, tablet and phone", async ({ page }) => {
  const state = fresh();
  state.records.push(stored("EX-1", work("2026-11-02", "Mon", { clockOut: "2:00 PM" })), stored("EX-1", work("2026-11-03", "Tue", { productiveSource: "7.50" })));
  await open(page, state);
  await monthly(page);
  const row = page.getByTestId("month-day-2026-11-02");
  // At desktop width every column fits, so the pinned Actions column covers nothing.
  await page.setViewportSize({ width: 1366, height: 900 });
  const hidden = () => row.evaluate((element) => { const box = element.closest("table").parentElement; return box.scrollWidth - box.clientWidth; });
  await expect.poll(hidden).toBeLessThanOrEqual(1);
  await expect(row.getByTestId("compact-result")).toBeHidden();
  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(row.getByTestId("compact-result")).toContainText("Short");
    await expect(row.getByTestId("compact-result")).toContainText("4 h short");
    await expect(page.getByTestId("month-day-2026-11-03").getByTestId("compact-result")).toContainText("Needs HR review");
    await row.scrollIntoViewIfNeeded();
    await expect(row.getByTestId("compact-result")).toBeInViewport();
  }
  await page.setViewportSize({ width: 1366, height: 900 });
  await section(page, "Daily");
  await daily(page);
  const dailyHidden = () => page.getByTestId("daily-row-EX-1").evaluate((element) => { const box = element.closest("table").parentElement; return box.scrollWidth - box.clientWidth; });
  await expect.poll(dailyHidden).toBeLessThanOrEqual(1);
  expect(state.errors).toEqual([]);
});

test("someone who is not HR is turned away and no attendance is requested", async ({ page }) => {
  const state = fresh();
  await install(page, state, "Employee");
  await page.goto("/attendance");
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 20000 });
  expect(state.requests).toEqual([]);
});

test("both sections fit a phone screen in dark mode", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await daily(page);
  await upload(page, csv("monday.csv", DAY_SHEET));
  await check(page).click();
  await expect(page.getByTestId("import-check")).toBeVisible();
  expect(await sideways()).toBeLessThanOrEqual(1);
  await monthly(page);
  await expect(page.getByTestId("month-empty")).toBeVisible();
  expect(await sideways()).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Add Attendance Manually" }).click();
  await expect(page.getByLabel("Row 2 Date")).toBeVisible();
  expect(await sideways()).toBeLessThanOrEqual(1);

  state.records.push(stored("EX-1", work("2026-10-02", "Fri")));
  await page.reload();
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await monthly(page, "EX-1", "2026-10");
  await expect(page.getByTestId("month-summary")).toBeVisible();
  expect(await sideways()).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "View or edit 2026-10-02" }).click();
  await expect(page.getByRole("dialog").getByTestId("saved-values")).toBeVisible();
  expect(await sideways()).toBeLessThanOrEqual(1);
  expect(state.errors).toEqual([]);
});
