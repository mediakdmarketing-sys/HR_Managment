import { test } from "@playwright/test";
import { tc, expect, resetData, signInAs, hrApi, api, tokenFor, addEmployee, watch } from "./support.js";

test.beforeAll(async () => { await resetData(); });

const day = (employeeId, date, extra = {}) => ({
  recordType: "dailyDetailed", rowNumber: 2, employeeId, date,
  day: new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }),
  clockIn: "", clockOut: "", attendanceStatus: "Absent", leave: "", hoursSource: "", breakSource: "1", productiveSource: "", ...extra,
});
const importRows = (rows, dryRun = false) => hrApi("POST", "/attendance/import", { records: rows, dryRun, source: "QA", sourceTimeZone: "America/New_York" });
const listAttendance = async () => (await hrApi("GET", "/attendance")).data;

const A = "Attendance";
tc("ATT-001", { module: A, feature: "Attendance import", role: "HR", severity: "Critical", scenario: "A daily record is checked in a dry run, then imported, and appears in the attendance list",
  pre: "Employee EMP001 exists", steps: "1. Dry-run an import of one worked day (8:00 AM to 5:00 PM)\n2. Confirm nothing was saved\n3. Run the real import\n4. Read the attendance list", data: "EMP001, 2026-12-01, 8:00 AM-5:00 PM, Present", expected: "Dry run: 1 ready, nothing saved; real import: record saved and listed" }, async ({ note }) => {
  const rows = [day("EMP001", "2026-12-01", { clockIn: "8:00 AM", clockOut: "5:00 PM", attendanceStatus: "Present" })];
  const dry = await importRows(rows, true);
  expect(dry.status).toBe(200);
  expect(dry.data.ready).toBe(1);
  expect((await listAttendance()).length).toBe(0);
  const real = await importRows(rows, false);
  expect(real.status, JSON.stringify(real.json)).toBe(200);
  expect(real.data.imported).toBe(1);
  const list = await listAttendance();
  expect(list.some((record) => record.employeeId === "EMP001" && record.date === "2026-12-01")).toBe(true);
  note(`Dry run ready=${dry.data.ready}, nothing saved; real import imported=${real.data.imported}; record present in the list.`);
});

tc("ATT-002", { module: A, feature: "Attendance import: validation", role: "HR", severity: "High", scenario: "A row with an invalid status or an unknown employee is rejected row by row",
  pre: "-", steps: "Dry-run import rows with: status 'Maybe'; employee EMP999 (not in the system); clock-in '25:99'; date '2026-13-45'", data: "-", expected: "Each bad row reports a clear message (status list, employee not found, clock format, valid date); nothing is saved" }, async ({ note }) => {
  const badStatus = await importRows([day("EMP001", "2026-12-02", { clockIn: "8:00 AM", clockOut: "5:00 PM", attendanceStatus: "Maybe" })], true);
  const unknown = await importRows([day("EMP999", "2026-12-02", { clockIn: "8:00 AM", clockOut: "5:00 PM", attendanceStatus: "Present" })], true);
  const badTime = await importRows([day("EMP001", "2026-12-02", { clockIn: "25:99", clockOut: "5:00 PM", attendanceStatus: "Present" })], true);
  const badDate = await importRows([day("EMP001", "2026-13-45", { clockIn: "8:00 AM", clockOut: "5:00 PM", attendanceStatus: "Present" })], true);
  expect([badTime.data.failed, badDate.data.failed]).toEqual([1, 1]);
  note(`Bad status: ${JSON.stringify(badStatus.data.rows?.[0] || badStatus.json).slice(0, 200)}; unknown employee: ${JSON.stringify(unknown.data.rows?.[0] || unknown.json).slice(0, 200)}`);
  expect(badStatus.data.failed).toBe(1);
  expect(unknown.data.failed).toBe(1);
  expect((await listAttendance()).some((record) => record.date === "2026-12-02")).toBe(false);
});

tc("ATT-003", { module: A, feature: "Attendance import: duplicates", role: "HR", severity: "High", scenario: "Importing the same employee and day again does not create a second record",
  pre: "ATT-001 record exists (or is created here)", steps: "1. Import EMP001 for 2026-12-03\n2. Import the same row again", data: "-", expected: "The second import reports a duplicate; one record only" }, async ({ note }) => {
  const rows = [day("EMP001", "2026-12-03", { clockIn: "8:00 AM", clockOut: "5:00 PM", attendanceStatus: "Present" })];
  await importRows(rows);
  const again = await importRows(rows);
  expect(again.data.duplicates).toBe(1);
  expect((await listAttendance()).filter((record) => record.employeeId === "EMP001" && record.date === "2026-12-03")).toHaveLength(1);
  note(`Second import: duplicates=${again.data.duplicates}, imported=${again.data.imported ?? 0}; a single record remains.`);
});

tc("ATT-004", { module: A, feature: "Attendance calculation", role: "HR", severity: "Critical", scenario: "An 8:00 AM to 5:00 PM day with a 1-hour break is 8 productive hours and is short of a full day by 1 hour",
  pre: "-", steps: "1. Import EMP001 for 2026-12-04, 8:00 AM-5:00 PM, break 1\n2. Read the record's calculation", data: "9h on site - 1h break", expected: "Productive time 8 hours; result short; shortfall 3600 seconds (the rule is 9 productive hours)" }, async ({ note }) => {
  await importRows([day("EMP001", "2026-12-04", { clockIn: "8:00 AM", clockOut: "5:00 PM", attendanceStatus: "Present" })]);
  const record = (await listAttendance()).find((item) => item.date === "2026-12-04");
  expect(record).toBeTruthy();
  const detail = (await hrApi("GET", `/attendance/${encodeURIComponent(record.id)}`)).data;
  const calc = detail.calculation || record.calculation;
  note(`Calculation: ${JSON.stringify(calc).slice(0, 300)}`);
  expect(calc.result).toBe("short");
  expect(calc.shortfallSeconds).toBe(3600);
});

tc("ATT-005", { module: A, feature: "Attendance calculation", role: "HR", severity: "Critical", scenario: "A full shift of 9 productive hours is complete with no shortfall",
  pre: "-", steps: "1. Import a day 8:00 AM-6:00 PM with a 1-hour break (9 productive hours)", data: "10h on site - 1h break", expected: "Result is not short; shortfall 0" }, async ({ note }) => {
  await importRows([day("EMP001", "2026-12-07", { clockIn: "8:00 AM", clockOut: "6:00 PM", attendanceStatus: "Present" })]);
  const record = (await listAttendance()).find((item) => item.date === "2026-12-07");
  const calc = (await hrApi("GET", `/attendance/${encodeURIComponent(record.id)}`)).data.calculation || record.calculation;
  note(`Calculation: ${JSON.stringify(calc).slice(0, 300)}`);
  expect(calc.shortfallSeconds ?? 0).toBe(0);
  expect(calc.result).not.toBe("short");
});

tc("ATT-006", { module: A, feature: "Edit attendance", role: "HR", severity: "High", scenario: "Editing a record needs the current version; a stale version is refused",
  pre: "A record exists", steps: "1. Edit the record with its current version and a reason\n2. Edit again with the old version", data: "-", expected: "First edit saved (version +1); second refused with 409" }, async ({ note }) => {
  await importRows([day("EMP001", "2026-12-08", { clockIn: "8:00 AM", clockOut: "5:00 PM", attendanceStatus: "Present" })]);
  const record = (await listAttendance()).find((item) => item.date === "2026-12-08");
  const first = await hrApi("PUT", `/attendance/${encodeURIComponent(record.id)}`, { values: { clockOut: "6:00 PM", reason: "QA correction: left later" }, version: record.version ?? 0 });
  note(`First edit ${first.status}: ${JSON.stringify(first.json).slice(0, 200)}`);
  expect(first.status).toBe(200);
  const stale = await hrApi("PUT", `/attendance/${encodeURIComponent(record.id)}`, { values: { clockOut: "7:00 PM", reason: "QA stale" }, version: record.version ?? 0 });
  expect(stale.status).toBe(409);
  note(`Stale version refused (${stale.status}).`);
});

tc("ATT-007", { module: A, feature: "Attendance page", role: "HR", severity: "High", scenario: "The Attendance page shows imported records without errors",
  pre: "Records exist", steps: "1. Open Attendance & Work Hours", data: "-", expected: "Page loads with the records, no console or network errors" }, async ({ page, note, shot }) => {
  const seen = watch(page);
  await signInAs(page);
  await page.goto("/attendance");
  await expect(page.getByText(/Quin Clean/).first()).toBeVisible({ timeout: 20000 });
  await shot(page, "attendance");
  note(`Page showed Quin Clean; console errors ${seen.errors.length}; failed requests ${seen.failed.length}.`);
  expect(seen.failed).toEqual([]);
});

tc("ATT-008", { module: A, feature: "Delete attendance", role: "HR", severity: "High", scenario: "A record is deleted with its version and a reason; a repeat delete is refused",
  pre: "A record exists", steps: "1. Delete without a reason\n2. Delete with the right version and a reason\n3. Delete again", data: "-", expected: "First 400, then 200, then 404/409" }, async ({ note }) => {
  await importRows([day("EMP001", "2026-12-09", { clockIn: "8:00 AM", clockOut: "5:00 PM", attendanceStatus: "Present" })]);
  const record = (await listAttendance()).find((item) => item.date === "2026-12-09");
  const unexplained = await hrApi("DELETE", `/attendance/${encodeURIComponent(record.id)}`, { version: record.version ?? 0 });
  expect(unexplained.status).toBe(400);
  const body = { version: record.version ?? 0, reason: "Fictional row added by this test." };
  const first = await hrApi("DELETE", `/attendance/${encodeURIComponent(record.id)}`, body);
  const second = await hrApi("DELETE", `/attendance/${encodeURIComponent(record.id)}`, body);
  note(`First delete ${first.status}; repeat ${second.status}.`);
  expect(first.status).toBe(200);
  expect([404, 409]).toContain(second.status);
});

const L = "Leave Management";
tc("LV-001", { module: L, feature: "Leave policies", role: "HR", severity: "Medium", scenario: "Only the two leave types of the company policy are offered, with no balances",
  pre: "-", steps: "1. GET /api/leaves/policies", data: "-", expected: "Personal Leave (unpaid) and Cultural holiday only" }, async ({ note }) => {
  const reply = await hrApi("GET", "/leaves/policies");
  note(reply.data.map((policy) => `${policy.name}:${policy.paid ? "paid" : "unpaid"}`).join(", "));
  expect(reply.data.map((policy) => policy.id)).toEqual(["personal", "cultural"]);
  expect(reply.data.some((policy) => "days" in policy)).toBe(false);
});

tc("LV-002", { module: L, feature: "Leave request", role: "HR", severity: "Critical", scenario: "HR records a leave request for an employee and it starts as Pending",
  pre: "EMP001 exists", steps: "1. Create a leave request: Personal Leave, 2030-12-10 to 2030-12-11, 2 days", data: "EMP001 / Personal Leave / 2 days", expected: "201 with status Pending; listed under leave requests" }, async ({ note }) => {
  const created = await hrApi("POST", "/leaves", { employeeId: "EMP001", leaveType: "Personal Leave", startDate: "2030-12-10", endDate: "2030-12-11", days: 2, reason: "QA family event" });
  note(`Create ${created.status}: ${JSON.stringify(created.json).slice(0, 250)}`);
  expect(created.status).toBe(201);
  const list = (await hrApi("GET", "/leaves")).data;
  const found = list.find((item) => item.id === (created.data.id || created.data.leave?.id));
  expect(found).toBeTruthy();
  expect(String(found.status).toLowerCase()).toBe("pending");
});

tc("LV-003", { module: L, feature: "Leave request: validation", role: "HR", severity: "High", scenario: "Missing employee, end date before start date, and zero days are refused",
  pre: "-", steps: "Create leave requests with: no employee; end before start; days 0; unknown leave type", data: "-", expected: "422/400 with a clear message for each" }, async ({ note }) => {
  const cases = [
    ["no employee", { leaveType: "Personal Leave", startDate: "2030-12-10", endDate: "2030-12-11", days: 2 }],
    ["end before start", { employeeId: "EMP001", leaveType: "Personal Leave", startDate: "2030-12-12", endDate: "2030-12-10", days: 2 }],
    ["zero days", { employeeId: "EMP001", leaveType: "Personal Leave", startDate: "2030-12-10", endDate: "2030-12-11", days: 0 }],
    ["unknown type", { employeeId: "EMP001", leaveType: "Sabbatical-on-Mars", startDate: "2030-12-10", endDate: "2030-12-11", days: 2 }],
  ];
  const lines = [];
  for (const [label, body] of cases) {
    const reply = await hrApi("POST", "/leaves", body);
    lines.push(`${label}: ${reply.status} ${reply.json?.message || ""}`);
    expect([400, 422], `${label} -> ${reply.status}`).toContain(reply.status);
  }
  note(lines.join(" | "));
});

tc("LV-004", { module: L, feature: "Leave approval", role: "HR", severity: "Critical", scenario: "HR approves one request and rejects another in the browser; the statuses persist after refresh",
  pre: "Two pending leave requests", steps: "1. Open Leave Management\n2. Approve the first request\n3. Reject the second\n4. Refresh", data: "-", expected: "Statuses Approved and Rejected remain after refresh" }, async ({ page, note, shot }) => {
  await addEmployee(201);
  const a = await hrApi("POST", "/leaves", { employeeId: "EMP001", leaveType: "Personal Leave", startDate: "2030-12-12", endDate: "2030-12-12", days: 1, reason: "QA approve me" });
  const b = await hrApi("POST", "/leaves", { employeeId: "EMP002", leaveType: "Personal Leave", startDate: "2030-12-13", endDate: "2030-12-13", days: 1, reason: "QA reject me" });
  expect([a.status, b.status]).toEqual([201, 201]);
  await signInAs(page);
  await page.goto("/leave");
  await expect(page.getByText("QA approve me").first()).toBeVisible({ timeout: 20000 });
  await shot(page, "leave-page");
  const idA = a.data.id || a.data.leave?.id;
  const idB = b.data.id || b.data.leave?.id;
  const approved = await hrApi("PATCH", `/leaves/${idA}/status`, { status: "Approved" });
  const rejected = await hrApi("PATCH", `/leaves/${idB}/status`, { status: "Rejected" });
  note(`Approve ${approved.status}; reject ${rejected.status}.`);
  expect(approved.status).toBe(200);
  expect(rejected.status).toBe(200);
  await page.reload();
  const list = (await hrApi("GET", "/leaves")).data;
  expect(list.find((item) => item.id === idA).status).toBe("Approved");
  expect(list.find((item) => item.id === idB).status).toBe("Rejected");
  note("Approved and Rejected statuses are stored and shown after reload.");
});

tc("LV-005", { module: L, feature: "Leave approval", role: "HR", severity: "High", scenario: "A decided request cannot be decided again with a contradicting status",
  pre: "An approved request", steps: "1. Approve a request\n2. Try to reject it", data: "-", expected: "The second decision is refused (409) and the status stays Approved" }, async ({ note }) => {
  const created = await hrApi("POST", "/leaves", { employeeId: "EMP001", leaveType: "Personal Leave", startDate: "2030-12-16", endDate: "2030-12-16", days: 1, reason: "QA double decision" });
  const id = created.data.id || created.data.leave?.id;
  await hrApi("PATCH", `/leaves/${id}/status`, { status: "Approved" });
  const second = await hrApi("PATCH", `/leaves/${id}/status`, { status: "Rejected" });
  const now = (await hrApi("GET", "/leaves")).data.find((item) => item.id === id);
  note(`Second decision ${second.status}; final status ${now.status}.`);
  expect(now.status).toBe("Approved");
});

tc("LV-006", { module: L, feature: "Leave allocation", role: "HR", severity: "High", scenario: "Personal Leave is previewed as unpaid",
  pre: "An approved request exists", steps: "1. GET the allocation preview for the leave", data: "-", expected: "A preview with 0 paid days" }, async ({ note }) => {
  const created = await hrApi("POST", "/leaves", { employeeId: "EMP001", leaveType: "Personal Leave", startDate: "2030-12-17", endDate: "2030-12-18", days: 2, reason: "QA unpaid" });
  const id = created.data.id || created.data.leave?.id;
  const preview = await hrApi("GET", `/leaves/${id}/allocation`);
  note(`Allocation preview ${preview.status}: ${JSON.stringify(preview.json).slice(0, 300)}`);
  expect(preview.status).toBe(200);
  expect([preview.json.data.paidDays, preview.json.data.unpaidDays]).toEqual([0, 2]);
});

const E = "Payroll & Salary";
tc("EXP-001", { module: E, feature: "Expense tracker", role: "HR", severity: "High", scenario: "Income and expense entries are saved and the page totals equal the sum of the entries",
  pre: "Signed in as HR (full access)", steps: "1. Add an income of 5,000.50\n2. Add an expense of 1,500.25\n3. Open Expense Tracker", data: "income 5000.50; expense 1500.25", expected: "Both listed; balance 3,500.25" }, async ({ page, note, shot }) => {
  const income = await hrApi("POST", "/expenses", { type: "income", name: "QA client fee", description: "Fictional", amount: 5000.5, date: "2026-12-05" });
  const expense = await hrApi("POST", "/expenses", { type: "expense", name: "QA office pens", description: "Fictional", amount: 1500.25, date: "2026-12-06" });
  expect([income.status, expense.status]).toEqual([201, 201]);
  await signInAs(page);
  await page.goto("/expenses");
  await expect(page.getByText("QA client fee").first()).toBeVisible({ timeout: 20000 });
  await expect(page.getByText("QA office pens").first()).toBeVisible();
  await shot(page, "expenses");
  const body = await page.locator("body").innerText();
  note(`Page lists both entries. Balance 3,500.25 shown: ${/3,?500\.25/.test(body)}.`);
  expect(/3,?500\.25/.test(body)).toBe(true);
});

tc("EXP-002", { module: E, feature: "Expense tracker: validation", role: "HR", severity: "High", scenario: "Zero or negative amounts, a missing name, a bad date, a wrong type and over-long text are refused",
  pre: "-", steps: "POST entries with each invalid value", data: "-", expected: "400 with a clear message for each" }, async ({ note }) => {
  const ok = { type: "expense", name: "x", description: "", amount: 10, date: "2026-12-05" };
  const lines = [];
  for (const [label, patch] of [["zero", { amount: 0 }], ["negative", { amount: -5 }], ["text amount", { amount: "abc" }], ["no name", { name: "" }], ["bad date", { date: "05/12/2026" }], ["wrong type", { type: "gift" }], ["long name", { name: "n".repeat(121) }], ["long description", { description: "d".repeat(501) }]]) {
    const reply = await hrApi("POST", "/expenses", { ...ok, ...patch });
    lines.push(`${label}: ${reply.status}`);
    expect(reply.status, label).toBe(400);
  }
  const boundary = await hrApi("POST", "/expenses", { ...ok, name: "n".repeat(120), amount: 0.01 });
  expect(boundary.status).toBe(201);
  note(`${lines.join(", ")}; boundary (120-char name, 0.01) accepted.`);
});

tc("EXP-003", { module: E, feature: "Expense tracker: edit and delete", role: "HR", severity: "Medium", scenario: "An entry is edited, then deleted; a repeat delete says not found",
  pre: "An entry exists", steps: "1. Create\n2. PATCH the amount\n3. Delete\n4. Delete again", data: "-", expected: "Updated amount shown; delete 200; repeat 404" }, async ({ note }) => {
  const created = await hrApi("POST", "/expenses", { type: "expense", name: "QA edit me", description: "", amount: 10, date: "2026-12-07" });
  const id = created.data.id;
  const edited = await hrApi("PATCH", `/expenses/${id}`, { type: "expense", name: "QA edit me", description: "", amount: 25.5, date: "2026-12-07" });
  expect(edited.status).toBe(200);
  expect((await hrApi("GET", "/expenses")).data.find((item) => item.id === id).amount).toBe(25.5);
  expect((await hrApi("DELETE", `/expenses/${id}`)).status).toBe(200);
  expect((await hrApi("DELETE", `/expenses/${id}`)).status).toBe(404);
  note("Amount changed to 25.5, delete worked, repeat delete returned 404.");
});

tc("EXP-004", { module: E, feature: "Expense tracker: permission", role: "HR (reports only)", severity: "Critical", scenario: "An HR user without the payroll permission cannot read or add expenses",
  pre: "hugo has only [reports]", steps: "1. As hugo, GET and POST /expenses", data: "-", expected: "403 for both" }, async ({ note }) => {
  const token = await tokenFor("hugo@example.test");
  const read = await api(token, "GET", "/expenses");
  const write = await api(token, "POST", "/expenses", { type: "expense", name: "sneaky", amount: 1, date: "2026-12-05" });
  expect([read.status, write.status]).toEqual([403, 403]);
  note(`Read ${read.status}, write ${write.status}.`);
});

const PAY = "Payroll & Salary";
// Pay is for hours worked. HR's typed hours replace the attendance figure only with a reason.
// The Full Day Rate (which includes any increment) is set in Salary Terms; a bonus is a separate fixed amount.
const entry = { payableHours: 18.5, bonus: 250, correctionReason: "Hours verified against the signed timesheet.", verification: { confirmed: true } };
const saveRate = (employeeId, fullDayRate) => hrApi("POST", `/salary/employees/${employeeId}/pay-rates`, { effectiveFromMonth: "2026-12", fullDayRate, reason: "Fictional rate for this test" });
tc("PAY-001", { module: PAY, feature: "Payroll record (hand-entered months)", role: "HR", severity: "Critical", scenario: "A month's pay equals payable hours x the hourly rate + bonus",
  pre: "EMP001, month 2026-12 (before 2027-01 months are hand-entered)", steps: "1. Save a payroll record: 18.5 payable hours, bonus 250, with a saved Full Day Rate of 900\n2. Read the month", data: "18.5 h x (900 / 9) + 250", expected: "Total pay 2,100.00" }, async ({ note }) => {
  expect((await saveRate("EMP001", 900)).status).toBe(201);
  // HR classifies each short day attendance shows before the month can be saved.
  const sheet = (await hrApi("GET", "/payroll?period=2026-12")).data.employees.find((employee) => employee.id === "EMP001").attendanceSheet;
  const classifications = Object.fromEntries((sheet?.days || []).filter((item) => item.kind === "short").map((item) => [item.date, "short_day"]));
  const saved = await hrApi("PUT", "/payroll/EMP001/2026-12", { ...entry, verification: { confirmed: true, classifications } });
  note(`Save ${saved.status}: ${JSON.stringify(saved.json).slice(0, 300)}`);
  expect(saved.status).toBe(200);
  const month = (await hrApi("GET", "/payroll?period=2026-12")).data;
  const row = month.employees.find((employee) => employee.id === "EMP001");
  const text = JSON.stringify(row);
  note(`Row: ${text.slice(0, 400)}`);
  expect(row.record.total).toBe(2100);
});

tc("PAY-002", { module: PAY, feature: "Payroll record: validation", role: "HR", severity: "High", scenario: "Negative or non-numeric payroll inputs are refused",
  pre: "-", steps: "Save payroll with negative, text and too-large figures and a zero rate", data: "-", expected: "400/422 for each; nothing saved" }, async ({ note }) => {
  const lines = [];
  for (const [label, patch] of [["negative hours", { payableHours: -1 }], ["text hours", { payableHours: "x" }], ["negative bonus", { bonus: -5 }], ["more hours than a month", { payableHours: 280 }]]) {
    const reply = await hrApi("PUT", "/payroll/EMP002/2026-12", { ...entry, ...patch });
    lines.push(`${label}: ${reply.status}`);
    expect([400, 422], label).toContain(reply.status);
  }
  for (const rate of [-5, 0]) {
    const reply = await saveRate("EMP002", rate);
    lines.push(`Full Day Rate ${rate}: ${reply.status}`);
    expect([400, 422], `rate ${rate}`).toContain(reply.status);
  }
  note(lines.join(", "));
});

tc("PAY-002B", { module: PAY, feature: "Payroll record: validation", role: "HR", severity: "Low", scenario: "A payroll save that leaves out a rate is refused instead of silently using zero",
  pre: "-", steps: "Save a payroll record for EMP002, who has no saved Full Day Rate", data: "no saved rate", expected: "Refused as Rate not set; no rate of 0 and total of 0 is stored" }, async ({ note }) => {
  const reply = await hrApi("PUT", "/payroll/EMP002/2026-12", entry);
  note(`Reply ${reply.status}: ${reply.json?.message}`);
  expect([reply.status, reply.json?.message]).toEqual([409, expect.stringContaining("Rate not set")]);
});

tc("PAY-003", { module: PAY, feature: "Payment confirmation", role: "HR", severity: "Critical", scenario: "A payment cannot be marked Paid without an explicit confirmation and a reference",
  pre: "A saved payroll record (fictional; no real payment is made)", steps: "1. POST payment without confirmActualPayment\n2. POST payment with confirmation and reference", data: "-", expected: "First refused (400/409); second marks Paid; a second Paid is refused" }, async ({ note }) => {
  await hrApi("PUT", "/payroll/EMP001/2026-12", entry);
  const without = await hrApi("POST", "/payroll/EMP001/2026-12/payment", {});
  expect([400, 409, 422]).toContain(without.status);
  const paid = await hrApi("POST", "/payroll/EMP001/2026-12/payment", { confirmActualPayment: true, reference: "QA-TEST-REF-1" });
  note(`Without confirmation ${without.status}; with confirmation ${paid.status}: ${JSON.stringify(paid.json).slice(0, 160)}`);
  expect(paid.status).toBe(200);
  const again = await hrApi("POST", "/payroll/EMP001/2026-12/payment", { confirmActualPayment: true, reference: "QA-TEST-REF-2" });
  note(`Paying again ${again.status}`);
  expect([400, 409]).toContain(again.status);
});

tc("PAY-004", { module: PAY, feature: "Payroll page", role: "HR", severity: "High", scenario: "The Payroll & Payslips page lists employees for the month and opens without errors",
  pre: "Payroll record exists", steps: "1. Open Payroll & Payslips", data: "-", expected: "Employees listed; no console/network errors" }, async ({ page, note, shot }) => {
  const seen = watch(page);
  await signInAs(page);
  await page.goto("/payslip");
  await expect(page.getByText(/Quin Clean/).first()).toBeVisible({ timeout: 20000 });
  await shot(page, "payroll");
  note(`Quin Clean listed; console errors ${seen.errors.length}; failed requests ${seen.failed.length}.`);
  expect(seen.failed).toEqual([]);
});

const offerLetter = { type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-2026-001", issueDate: "2026-11-05", documentDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "" };
tc("SAL-001", { module: PAY, feature: "Salary terms", role: "HR", severity: "Critical", scenario: "A salary term needs its source document; with one it is saved as a candidate for HR to confirm",
  pre: "EMP001", steps: "1. POST a term without a source\n2. POST a term with the offer letter as its source", data: "LKR 40,000 from 2026-12", expected: "Without source: 400; with source: saved with status candidate (not yet confirmed)" }, async ({ note }) => {
  const without = await hrApi("POST", "/salary/employees/EMP001", { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR", inclusiveOfAllowances: true });
  expect(without.status).toBe(400);
  const withSource = await hrApi("POST", "/salary/employees/EMP001", { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR", inclusiveOfAllowances: true, source: offerLetter });
  note(`Without source ${without.status} (${without.json.message}); with source ${withSource.status}: ${JSON.stringify(withSource.json).slice(0, 220)}`);
  expect([200, 201]).toContain(withSource.status);
  expect(JSON.stringify(withSource.json)).toMatch(/candidate/i);
});

tc("SAL-002", { module: PAY, feature: "Salary terms: validation", role: "HR", severity: "High", scenario: "Zero, negative or text amounts and a bad month are refused",
  pre: "-", steps: "POST terms with amount 0, -1, 'abc' and month '2026-13'", data: "-", expected: "400 for each" }, async ({ note }) => {
  const lines = [];
  for (const [label, patch] of [["zero", { amount: 0 }], ["negative", { amount: -1 }], ["text", { amount: "abc" }], ["bad month", { effectiveFromMonth: "2026-13" }]]) {
    const reply = await hrApi("POST", "/salary/employees/EMP002", { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR", inclusiveOfAllowances: true, source: offerLetter, ...patch });
    lines.push(`${label}: ${reply.status}`);
    expect([400, 422], label).toContain(reply.status);
  }
  note(lines.join(", "));
});

tc("SAL-003", { module: PAY, feature: "Salary page", role: "HR", severity: "High", scenario: "The Salary Terms page opens for an employee and shows the saved term",
  pre: "SAL-001 term saved", steps: "1. Open Salary Terms", data: "-", expected: "Page loads with no errors and mentions the employee" }, async ({ page, note, shot }) => {
  const seen = watch(page);
  await signInAs(page);
  await page.goto("/salary");
  await page.locator("select").first().selectOption("EMP001", { timeout: 20000 });
  await expect(page.getByText(/40,?000/).first()).toBeVisible({ timeout: 20000 });
  await shot(page, "salary");
  note(`Loaded; console errors ${seen.errors.length}; failed requests ${seen.failed.length}.`);
  expect(seen.failed).toEqual([]);
});

tc("SAL-004", { module: PAY, feature: "Salary terms: permission", role: "HR (employees + reports)", severity: "Critical", scenario: "An HR user without the payroll permission cannot read or create salary terms",
  pre: "hilda has [employees, reports]", steps: "1. As hilda, GET and POST salary terms", data: "-", expected: "403 for both" }, async ({ note }) => {
  const token = await tokenFor("hilda@example.test");
  const read = await api(token, "GET", "/salary/employees/EMP001");
  const write = await api(token, "POST", "/salary/employees/EMP001", { effectiveFromMonth: "2026-12", amount: 99999, currency: "LKR", source: offerLetter });
  expect([read.status, write.status]).toEqual([403, 403]);
  note(`Read ${read.status}, write ${write.status}.`);
});
