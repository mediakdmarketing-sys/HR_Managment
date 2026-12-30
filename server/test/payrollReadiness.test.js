// Phase 3A.4: read-only payroll readiness on an in-memory database with the real Salary Terms service.
// Fictional people and figures only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPayrollReadinessService, startDateOf } from "../services/payrollReadinessService.js";
import { createSalaryTermService } from "../services/salaryTermService.js";
import { calculateAttendance } from "../utils/attendanceCalculation.js";
import { workingDatesInMonth } from "../utils/payrollPeriod.js";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const HR = { name: "Test HR" };
const JAN = workingDatesInMonth("2027-01");
const COLLECTIONS = ["employees", "salaryTerms", "salaryAuditLog", "salaryDocuments", "employmentContracts", "payrollRecords", "attendanceRecords", "attendanceAuditLog", "attendanceMonthlySummaries", "leaveRequests", "leaveTerms", "leaveAttendanceDecisions"];
const source = { type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-1", issueDate: "2026-11-05", documentDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "" };
const person = (name, over = {}) => ({ name, role: "Employee", status: "Active", department: "SEO", joiningDate: "2026-12-01", ...over });
const daily = (employeeId, date, over = {}) => {
  const record = { employeeId, recordType: "dailyDetailed", date, attendanceStatus: "Present", clockIn: "09:00", clockOut: "19:00", breakSource: "1:00", ...over };
  return { ...record, calculation: calculateAttendance(record) };
};

const setup = async (people, { salaries = Object.keys(people) } = {}) => {
  const database = createFakeFirestore({ employees: people });
  const terms = createSalaryTermService({ database });
  for (const id of salaries) {
    const created = await terms.create(id, { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR", inclusiveOfAllowances: true, source }, HR);
    await terms.confirm(created.id, { version: created.version, finalized: true }, HR);
  }
  const service = createPayrollReadinessService({ database, terms, today: () => "2026-12" });
  const snapshot = () => JSON.stringify(COLLECTIONS.map((name) => [name, database.dump(name)]));
  const of = async (id, period = "2027-01") => (await service.readiness(period)).employees.find((item) => item.id === id);
  return { database, terms, service, snapshot, of };
};
const codes = (items) => items.map((item) => item.code);

test("a ready employee gets a preview; nothing at all is written", async () => {
  const world = await setup({ A: person("Ada") });
  world.database.put("attendanceRecords", "r1", daily("A", JAN[0]));
  world.database.put("attendanceRecords", "r2", daily("A", JAN[1], { attendanceStatus: "Absent", clockIn: "", clockOut: "", breakSource: "" }));
  const before = world.snapshot();
  const answer = await world.service.readiness("2027-01");
  assert.equal(world.snapshot(), before, "readiness is read-only");
  assert.deepEqual([answer.systemMonth, answer.workingDays, answer.leaveIncluded, answer.counts], [true, 26, true, { ready: 1 }]);
  const ada = answer.employees[0];
  assert.deepEqual([ada.state, ada.preview.absentDays, ada.preview.netPay], ["ready", 1, "1538.46"]);
  assert.equal(ada.preview.days, undefined);
  assert.match(answer.notices.join(" "), /nothing is saved/i);
});

test("months before the cut-over are never calculated; an invalid period is refused", async () => {
  const world = await setup({ A: person("Ada") });
  const december = await world.service.readiness("2026-12");
  assert.deepEqual([december.systemMonth, december.employees], [false, []]);
  await assert.rejects(() => world.service.readiness("2027-1"), (error) => error.statusCode === 400);
  await assert.rejects(() => world.service.readiness(""), (error) => error.statusCode === 400);
});

test("start date: missing, conflicting, partway through the month, later than the month", async () => {
  const world = await setup({
    missing: person("Missing", { joiningDate: "" }),
    conflict: person("Conflict", { joiningDate: "2026-12-07" }),
    part: person("Part", { joiningDate: "2027-01-12" }),
    later: person("Later", { joiningDate: "2027-02-01" }),
  });
  world.database.put("employmentContracts", "c1", { partyType: "employee", partyId: "conflict", contract: { startDate: "2026-12-01", salaryAmount: "40,000.00", currency: "LKR" } });
  assert.deepEqual(codes((await world.of("missing")).blockers), ["START_DATE_MISSING"]);
  assert.deepEqual(codes((await world.of("conflict")).blockers), ["START_DATE_CONFLICT"]);
  assert.deepEqual(codes((await world.of("part")).blockers), ["PART_MONTH"]);
  assert.equal((await world.of("part")).preview, null, "a blocked month shows no amount");
  const later = await world.of("later");
  assert.deepEqual([later.state, codes(later.notes), later.blockers], ["not_employed", ["STARTS_LATER"], []]);
});

test("the start date comes from the records and is never picked between disagreeing ones", () => {
  const contract = (startDate) => ({ contract: { startDate } });
  assert.deepEqual(startDateOf({ joiningDate: "2026-11-05" }, [contract("2026-11-05"), contract("2027-11-05")]), { state: "known", date: "2026-11-05" }, "a later contract is a renewal");
  assert.equal(startDateOf({}, [contract("2026-11-05")]).date, "2026-11-05");
  assert.equal(startDateOf({}, [contract("2026-11-05"), contract("2027-11-05")]).state, "conflict");
  assert.equal(startDateOf({ joiningDate: "2026-11-06" }, [contract("2026-11-05")]).state, "conflict");
  assert.equal(startDateOf({ joiningDate: "soon" }, []).state, "missing");
});

test("T7, example 35: a leaver with no records afterwards is warned about, never marked absent, prorated or blocked", async () => {
  const world = await setup({ L: person("Leaver", { lastWorkingDate: "2027-01-15" }) });
  for (const [index, date] of JAN.filter((item) => item <= "2027-01-15").entries()) world.database.put("attendanceRecords", `r${index}`, daily("L", date));
  const before = world.snapshot();
  const leaver = await world.of("L");
  assert.equal(world.snapshot(), before);
  assert.deepEqual([leaver.state, leaver.preview.netPay, leaver.preview.absentDays, codes(leaver.warnings), leaver.blockers], ["ready", "20000.00", 0, ["LASTWORKINGDATE_WARNING", "MONTH_NOT_ENDED"], []]);
  assert.equal(leaver.employmentStatus, "Active", "no status changed");
});

test("T12, T14, example 49: Not Active is information only and never changes an amount", async () => {
  const world = await setup({ N: person("Gone", { status: "Not Active", lastWorkingDate: "2027-01-15" }) });
  const gone = await world.of("N");
  assert.deepEqual([gone.state, gone.preview.netPay, codes(gone.notes), codes(gone.warnings)], ["ready", "0.00", ["EMPLOYMENT_NOT_ACTIVE_NOTE"], ["LASTWORKINGDATE_WARNING", "MONTH_NOT_ENDED"]]);
});

test("salary controls come from the existing strict check, and one employee's blocker never stops the others", async () => {
  const people = Object.fromEntries(Array.from({ length: 21 }, (_, index) => [`E${String(index).padStart(2, "0")}`, person(`Person ${String(index).padStart(2, "0")}`)]));
  const world = await setup(people, { salaries: Object.keys(people).slice(1) });
  world.database.put("attendanceRecords", "bad", { employeeId: "E05", recordType: "dailyDetailed", date: JAN[0] });
  const answer = await world.service.readiness("2027-01");
  assert.deepEqual(answer.counts, { needs_action: 1, ready: 20 });
  assert.deepEqual(codes(answer.employees[0].blockers), ["SALARY_MISSING"]);
  const salary = await world.terms.payrollEligibility("E00", "2027-01");
  assert.deepEqual(answer.employees[0].blockers, salary.blockers, "the same answer, not a copy of the rules");
});

test("example 8 and 25: a salary that is not all-inclusive blocks; a December term continues into January", async () => {
  const world = await setup({ A: person("Ada"), B: person("Bo") }, { salaries: ["A"] });
  const created = await world.terms.create("B", { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR", inclusiveOfAllowances: false, source }, HR);
  await world.terms.confirm(created.id, { version: created.version, finalized: true }, HR);
  assert.equal((await world.of("A")).preview.salary, "40000.00");
  assert.deepEqual(codes((await world.of("B")).blockers), ["ALLOWANCES_NOT_ALL_INCLUSIVE"]);
});

test("payroll records: a Paid one is left alone; an unpaid hand-entered one blocks until HR supersedes it", async () => {
  const world = await setup({ A: person("Ada"), B: person("Bo") });
  world.database.put("payrollRecords", "A_2027-01", { employeeId: "A", period: "2027-01", paymentStatus: "Paid", total: 1 });
  world.database.put("payrollRecords", "B_2027-01", { employeeId: "B", period: "2027-01", paymentStatus: "Unpaid", total: 1 });
  const before = world.snapshot();
  const [ada, bo] = [await world.of("A"), await world.of("B")];
  assert.deepEqual([ada.state, codes(ada.notes), ada.preview], ["paid", ["PAYROLL_ALREADY_PAID"], null]);
  assert.deepEqual([bo.state, codes(bo.blockers)], ["needs_action", ["LEGACY_RECORD_EXISTS"]]);
  assert.equal(world.snapshot(), before);
});

test("T8: leave requests are not read, so a Pending request neither blocks nor deducts", async () => {
  const world = await setup({ A: person("Ada") });
  world.database.put("leaveRequests", "l1", { employeeId: "A", status: "Pending", startDate: JAN[5], endDate: JAN[6] });
  const ada = await world.of("A");
  assert.deepEqual([ada.state, ada.preview.netPay, ada.preview.unpaidLeaveDays], ["ready", "0.00", 0]);
});

test("an archived record without any salary term is not listed", async () => {
  const world = await setup({ A: person("Ada"), Z: person("Old", { status: "Archived" }) }, { salaries: ["A"] });
  assert.deepEqual((await world.service.readiness("2027-01")).employees.map((item) => item.id), ["A"]);
});

// ---------- scans over the code (T2, T13, D2b, D21e) ----------
const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
const sources = () => ["../services", "../controllers", "../routes", "../utils"].flatMap((folder) => readdirSync(fileURLToPath(new URL(folder, import.meta.url))).filter((name) => name.endsWith(".js")).map((name) => [`${folder}/${name}`, read(`${folder}/${name}`)]));

test("T2 and T13: nothing generates attendance, and no Blocked payment status or field exists", () => {
  for (const [path, text] of sources()) {
    assert.doesNotMatch(text, /generate(Missing|Expected)|expectedAttendance|missingAttendanceRecord|MISSING_ATTENDANCE/i, path);
    assert.doesNotMatch(text, /paymentStatus\s*[:=]\s*["']Blocked["']|status\s*:\s*["']Blocked["']|PAYMENT_BLOCKED/, path);
  }
  for (const path of ["../services/payrollReadinessService.js", "../services/payrollEngine.js", "../controllers/payrollReadiness.controller.js"]) {
    assert.doesNotMatch(read(path), /\.set\(\s*\{|\.create\(|\.update\(|\.delete\(|runTransaction|batch\(|sendMail|sendMessage|whatsapp/i, path);
  }
});

// Leave: paid only where the company leave policy grants it; renewals never change the start date.
const leaveRequest = (employeeId, date, type, over = {}) => ({ employeeId, type, startDate: date, endDate: date, days: 1, status: "Approved", ...over });
const offerTerms = (employeeId, over = {}) => ({
  employeeId, status: "active", effectiveFrom: "2026-12-01", eligibleAfterMonths: 0, createdAt: "2026-12-01T00:00:00Z",
  document: { type: "offerLetter", reference: "OL-1" }, fixedHolidays: [{ name: "New Year", monthDay: "01-01" }], paidLeave: [{ leaveType: "Cultural holiday", daysPerYear: 1 }], ...over,
});

test("only the company policy pays leave; approval alone, default balances and recorded terms do not", async () => {
  const world = await setup({ A: person("Ada", { joiningDate: "2026-09-01" }) });
  const before = { reviewedAt: "2026-12-20T15:00:00Z" };
  world.database.put("leaveRequests", "l1", leaveRequest("A", "2027-01-04", "Annual leave", before));
  world.database.put("leaveRequests", "l2", leaveRequest("A", "2027-01-05", "Cultural holiday", before));
  // Approved on the day, and with no approval time recorded: neither was approved beforehand.
  world.database.put("leaveRequests", "l3", leaveRequest("A", "2027-01-06", "Cultural holiday", { reviewedAt: "2027-01-06T15:00:00Z" }));
  world.database.put("leaveRequests", "l4", leaveRequest("A", "2027-01-07", "Cultural holiday"));
  world.database.put("leaveRequests", "l5", leaveRequest("A", "2027-01-08", "Casual leave", { status: "Pending" }));
  world.database.put("leaveTerms", "t1", offerTerms("A", { paidLeave: [{ leaveType: "Annual leave", daysPerYear: 20 }] }));
  const result = await world.of("A");
  // Paid: 1 January and the one cultural day approved beforehand.
  assert.deepEqual([result.preview.unpaidLeaveDays, result.preview.netPay], [3, "3076.93"]);
});

test("within the first three completed months no leave or holiday is paid", async () => {
  const world = await setup({ A: person("Ada", { joiningDate: "2026-11-05" }) });
  world.database.put("leaveRequests", "l1", leaveRequest("A", "2027-01-05", "Cultural holiday", { reviewedAt: "2026-12-20T15:00:00Z" }));
  const result = await world.of("A");
  assert.deepEqual([result.preview.unpaidLeaveDays, result.preview.netPay], [1, "0.00"]);
});

test("approved leave with recorded work blocks payroll until both stages are done on the same evidence", async () => {
  const world = await setup({ A: person("Ada") });
  world.database.put("leaveRequests", "l1", leaveRequest("A", "2027-01-04", "Annual leave"));
  world.database.put("attendanceRecords", "r1", daily("A", "2027-01-04", { updatedAt: "2027-01-04T20:00:00Z" }));
  const blocked = await world.service.evaluate({ id: "A", ...person("Ada") }, "2027-01");
  assert.deepEqual([blocked.state, codes(blocked.blockers), blocked.leaveConflicts[0].state], ["needs_action", ["ATTENDANCE_LEAVE_CONFLICT"], "open"]);
  const { evidenceKey } = blocked.leaveConflicts[0];
  const stage = { reason: "Door log checked", by: "Test HR", at: "2027-01-05T00:00:00Z" };
  world.database.put("leaveAttendanceDecisions", "A_2027-01-04", { employeeId: "A", date: "2027-01-04", evidenceKey, stage1: { ...stage, finding: "attendance_genuine" } });
  assert.equal((await world.of("A")).state, "needs_action", "one stage is not enough");
  world.database.put("leaveAttendanceDecisions", "A_2027-01-04", { employeeId: "A", date: "2027-01-04", evidenceKey, stage1: { ...stage, finding: "attendance_genuine" }, stage2: { ...stage, outcome: "worked" } });
  assert.deepEqual([(await world.of("A")).state, (await world.of("A")).preview.unpaidLeaveDays], ["ready", 0]);
  world.database.put("attendanceRecords", "r1", daily("A", "2027-01-04", { clockOut: "18:00", updatedAt: "2027-01-06T00:00:00Z" }));
  assert.equal((await world.of("A")).state, "needs_action", "changed evidence re-opens the question");
});

test("a saved contract renewal never changes or contradicts the joining date", async () => {
  const world = await setup({ A: person("Ada") });
  world.database.put("contractRenewals", "renewal1", { partyType: "employee", partyId: "A", version: 1, contract: { startDate: "2027-12-01", salaryAmount: "40000", currency: "LKR" } });
  const ada = await world.of("A");
  assert.deepEqual([ada.state, codes(ada.blockers)], ["ready", []]);
});
