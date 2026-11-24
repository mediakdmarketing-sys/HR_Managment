import { test, expect } from "@playwright/test";
import { calculateAttendance } from "../../server/utils/attendanceCalculation.js";
import { normalizeAttendanceTimes } from "../../server/utils/attendanceTime.js";

// Attendance in New York time with a switch to show times in Sri Lanka time, the import's source
// time zone, and a record whose zone was never confirmed. A fake API stands in for the server; the
// placement and the calculation are the server's own code. All data is fictional.

const PEOPLE = [
  { id: "EX-1", name: "Quin Clean", email: "quin@example.test", department: "SEO" },
  { id: "EX-2", name: "Nila Fictional", email: "nila@example.test", department: "CSR" },
  { id: "EX-3", name: "Omar Placeholder", email: "omar@example.test", department: "CSR" },
];
const DATE = "2026-12-01";
const written = (employeeId, extra = {}) => ({
  recordType: "dailyDetailed", employeeId, date: DATE, day: "Tue", clockIn: "6:30 PM", clockOut: "4:30 AM",
  attendanceStatus: "Present", leave: "", hoursSource: "10", breakSource: "1", productiveSource: "", ...extra,
});
const saved = (employeeId, record) => {
  const person = PEOPLE.find((item) => item.id === employeeId);
  return { ...record, id: `${employeeId}_${record.date}`, employeeId, employeeName: person.name, department: person.department, version: 0, historyId: `${employeeId}_${record.date}`, calculation: calculateAttendance(record) };
};
const records = () => [
  // A Sri Lanka sheet, placed in New York time: 8:00 AM to 6:00 PM on the working day.
  saved("EX-1", normalizeAttendanceTimes(written("EX-1"), "Asia/Colombo")),
  // A sheet with no stated zone: kept as written and flagged.
  saved("EX-2", normalizeAttendanceTimes(written("EX-2"), null)),
  // A record from before time zones were recorded.
  saved("EX-3", written("EX-3", { clockIn: "8:00 AM", clockOut: "6:00 PM" })),
];

const fresh = () => ({ records: records(), requests: [], imports: [], puts: [], errors: [], zone: undefined });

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
    const path = url.pathname;
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    // The account keeps the chosen time zone, as the server does.
    if (path === "/api/auth/me/time-zone") { state.zone = request.postDataJSON().timeZone; return json({ timeZone: state.zone }); }
    if (path === "/api/auth/me") return json({ user: { id: "pw-hr", name: "Test HR", role: "HR", timeZone: state.zone } });
    if (path.startsWith("/api/attendance")) state.requests.push(`${request.method()} ${path}`);
    if (path === "/api/attendance/import") {
      const body = request.postDataJSON();
      state.imports.push(body);
      const rows = body.records.map((record) => ({ rowNumber: record.rowNumber, status: "ready", message: `${record.employeeId}, ${record.date}` }));
      return json({ ready: rows.length, duplicates: 0, failed: 0, skipped: 0, rows });
    }
    if (path === "/api/attendance" || path === "/api/attendance/") return json(state.records);
    if (path === "/api/attendance/monthly") return json([]);
    const one = /^\/api\/attendance\/([A-Za-z0-9_-]+)$/.exec(path);
    if (one) {
      const record = state.records.find((item) => item.id === one[1]);
      if (request.method() === "GET") return json({ record, history: [] });
      state.puts.push(request.postDataJSON());
      return json({ ...record, version: 1 });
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
  await page.getByLabel("Attendance date").fill(DATE);
};
const row = (page, id) => page.getByTestId(`daily-row-${id}`);

test("the same record shows the converted time in each zone, and nothing saved changes", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  const display = page.getByLabel("Show times in");
  await expect(display).toHaveValue("America/New_York");
  await expect(page.getByTestId("time-zone-note").first()).toContainText("New York working days. Times are shown in New York time.");

  // New York: the official zone.
  for (const text of ["8:00 AM", "6:00 PM", "Full Day", "9 h"]) await expect(row(page, "EX-1")).toContainText(text);

  // Sri Lanka: the same moments, 6:30 PM to 4:30 AM the next morning.
  await display.selectOption("Asia/Colombo");
  await expect(page.getByTestId("time-zone-note").first()).toContainText("Times are shown in Sri Lanka time.");
  for (const text of ["6:30 PM", "4:30 AM", "(2 Dec)"]) await expect(row(page, "EX-1")).toContainText(text);
  // The working date, status and result do not move with the display zone.
  for (const text of ["2026-12-01", "Present", "Full Day", "9 h", "No issues"]) await expect(row(page, "EX-1")).toContainText(text);

  // A record with no confirmed zone, and an older one, are shown as saved in either zone.
  for (const zone of ["Asia/Colombo", "America/New_York"]) {
    await display.selectOption(zone);
    for (const text of ["6:30 PM", "4:30 AM", "Zone not confirmed", "Not calculated", "Needs HR review"]) await expect(row(page, "EX-2")).toContainText(text);
    for (const text of ["8:00 AM", "6:00 PM", "Full Day"]) await expect(row(page, "EX-3")).toContainText(text);
  }
  await display.selectOption("America/New_York");
  await expect(row(page, "EX-1")).toContainText("8:00 AM");

  // Switching only changes the display: nothing was written, and the records were not reloaded.
  expect(state.requests.filter((request) => !request.startsWith("GET"))).toEqual([]);
  expect(state.errors).toEqual([]);
});

test("the display choice is saved to the account and is there after a reload", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await page.getByLabel("Show times in").selectOption("Asia/Colombo");
  await page.reload();
  await expect(page.getByLabel("Attendance date")).toBeVisible({ timeout: 20000 });
  await expect(page.getByLabel("Show times in")).toHaveValue("Asia/Colombo");
});

test("an import is checked only after HR states the file's time zone, and never guesses", async ({ page }) => {
  const state = fresh();
  state.records = [];
  await open(page, state);
  const zone = page.getByLabel(/Time zone of the file/);
  await expect(zone).toHaveValue("");

  const sheet = (name) => ({ name, mimeType: "text/csv", buffer: Buffer.from(["Employee ID,Date,Day,Clock In,Clock Out,Status,Leave,Hours,Break,Productivity", "EX-1,01-12-26,Tue,6:30 PM,4:30 AM,Present,,10,1,"].join("\r\n")) });
  await page.locator('input[type="file"]').setInputFiles(sheet("a.csv"));
  await expect(page.getByRole("button", { name: "Check records" })).toBeDisabled();
  await zone.selectOption("unknown");
  await expect(page.getByTestId("source-time-zone")).toContainText("flagged for HR review and not calculated");
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByTestId("import-check")).toContainText("Nothing has been saved yet");
  expect(state.imports.at(-1).sourceTimeZone).toBe("unknown");
  expect(state.imports.at(-1).dryRun).toBe(true);

  // Another zone drops the earlier check (the file stays), so it can never be applied to another zone.
  await zone.selectOption("Asia/Colombo");
  await expect(page.getByTestId("source-time-zone")).toContainText("placed in New York time");
  await expect(page.getByTestId("import-check")).toHaveCount(0);
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByTestId("import-check")).toContainText("Nothing has been saved yet");
  expect(state.imports.at(-1).sourceTimeZone).toBe("Asia/Colombo");
  expect(state.errors).toEqual([]);
});

test("a record with no confirmed zone says so, and HR can state the zone", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await page.getByRole("button", { name: "View or edit Nila Fictional" }).click();
  const info = page.getByTestId("time-zone-info");
  await expect(info).toContainText("Time zone not confirmed");
  await expect(info).toContainText("HR to confirm the time zone");
  const confirm = page.getByTestId("confirm-time-zone");
  await expect(confirm).toHaveValue("");
  await confirm.selectOption("Asia/Colombo");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => state.puts.length).toBe(1);
  expect(state.puts[0].values.confirmTimeZone).toBe("Asia/Colombo");
  expect(state.puts[0].values.clockIn).toBe("6:30 PM");
  expect(state.errors).toEqual([]);
});

test("a record placed in New York time shows its original sheet and is edited in New York time", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await page.getByLabel("Show times in").selectOption("Asia/Colombo");
  await page.getByRole("button", { name: "View or edit Quin Clean" }).click();
  const info = page.getByTestId("time-zone-info");
  await expect(info).toContainText("Saved in New York time, the official time zone");
  await expect(info).toContainText("In Sri Lanka time: Clock In 6:30 PM, Clock Out 4:30 AM (2 Dec)");
  await expect(info).toContainText("Original sheet (Sri Lanka time): 2026-12-01 6:30 PM to 4:30 AM");
  await expect(page.getByText("Edit the date and times in New York time")).toBeVisible();
  await expect(page.getByTestId("confirm-time-zone")).toHaveCount(0);
  // The saved values (New York time) are what is edited, whichever zone is displayed.
  await expect(page.getByTestId("saved-values")).toContainText("8:00 AM");
  expect(state.errors).toEqual([]);
});
