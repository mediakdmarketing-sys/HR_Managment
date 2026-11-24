// The ten payroll scenarios of the attendance review and confirmed salary work. In-memory Firestore, made-up data.
import assert from "node:assert/strict";
import { before, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";
import { workingDatesInMonth } from "../utils/payrollPeriod.js";

const MONTH = "2026-11";
const DATES = workingDatesInMonth(MONTH); // 25 Monday-to-Saturday days
const person = (name) => ({ name, email: `${name.toLowerCase()}@example.test`, department: "Design", status: "Active" });
const IDS = ["full", "shorts", "halves", "missing", "personal", "cultural", "open", "salary", "raise", "norate"];
const day = (employeeId, date, over = {}) => ({ employeeId, date, recordType: "dailyDetailed", attendanceStatus: "Present", clockIn: "8:00 AM", clockOut: "6:00 PM", leave: "", hoursSource: "", breakSource: "1.00", productiveSource: "", ...over });
const attendance = {};
const put = (id, date, over) => { attendance[`${id}_${date}`] = day(id, date, over); };
for (const id of IDS) for (const date of DATES) put(id, date);
// Two short days (8 productive hours), three for the half-day employee.
for (const date of DATES.slice(1, 3)) put("shorts", date, { clockOut: "5:00 PM" });
for (const date of DATES.slice(1, 4)) put("halves", date, { clockOut: "1:00 PM", breakSource: "0.00" });
delete attendance[`missing_${DATES[4]}`];
delete attendance[`personal_${DATES[5]}`];
delete attendance[`cultural_${DATES[6]}`];
put("open", DATES[7], { clockOut: "" });

const leave = (employeeId, type, date) => ({ employeeId, type, startDate: date, endDate: date, days: 1, status: "Approved", reviewedAt: "2026-10-01T00:00:00Z" });
const term = (employeeId, amount, effectiveFromMonth) => ({
  employeeId, amount, currency: "LKR", effectiveFromMonth, status: "confirmed", inclusiveOfAllowances: true, version: 1,
  source: { type: "offerLetter", reference: "TEST-1", signedStatus: "signed", effectiveDate: `${effectiveFromMonth}-01` }, confirmedAt: "2026-09-01T00:00:00Z", confirmedBy: "HR Tester", createdAt: `${effectiveFromMonth}-01T00:00:00Z`,
});
const database = createFakeFirestore({
  employees: Object.fromEntries(IDS.map((id) => [id, { ...person(id), joiningDate: "2026-01-05" }])),
  payRates: Object.fromEntries(IDS.filter((id) => id !== "norate").map((id) => [id, { employeeId: id, effectiveFromMonth: "2026-10", fullDayRate: 900, increment: 0, createdAt: "2026-10-01T00:00:00Z" }])),
  attendanceRecords: attendance,
  leaveRequests: { l1: leave("personal", "Personal Leave", DATES[5]), l2: leave("cultural", "Cultural holiday", DATES[6]) },
  salaryTerms: { s1: term("salary", 50000, "2026-09"), s2: term("raise", 30000, "2026-09"), s3: term("raise", 40000, "2026-12") },
});
mock.module("../config/firebase.js", { namedExports: { firestore: database, firebaseAuth: {} } });

let payroll;
before(async () => { payroll = await import("../services/payrollService.js"); });

const HR = { id: "hr-1", name: "HR Tester" };
const rowsOf = async (period = MONTH, options = { includeSalary: true }) => new Map((await payroll.listPayroll(period, options)).map((row) => [row.id, row]));
const shortDates = (row) => row.attendanceSheet.days.filter((item) => item.kind === "short").map((item) => item.date);
// What the editor sends: every short day classified, and the automatic counts unless HR changed them.
const checked = (row, kind = "short_day", over = {}) => ({ confirmed: true, classifications: Object.fromEntries(shortDates(row).map((date) => [date, kind])), ...over });
const save = async (id, over, options = {}) => {
  const row = (await rowsOf()).get(id);
  return payroll.saveRecord(id, MONTH, { bonus: 0 }, HR, { verification: checked(row, "short_day", over), attendanceFingerprint: row.attendanceSheet.fingerprint, ...options });
};

test("1. all full days: counted from attendance, paid in full, saved as checked by HR", async () => {
  const row = (await rowsOf()).get("full");
  assert.deepEqual([row.attendanceSheet.counts.fullDays, row.attendanceSheet.counts.shortDays, row.draftPay.total], [25, 0, 22500]);
  const saved = await save("full");
  assert.deepEqual([saved.total, saved.verification.fullDays, saved.verification.halfDays, saved.verification.confirmedBy], [22500, 25, 0, "HR Tester"]);
});

test("2. short days are shown for review and never turned into half days by themselves", async () => {
  const row = (await rowsOf()).get("shorts");
  assert.deepEqual([row.attendanceSheet.counts.fullDays, shortDates(row)], [23, DATES.slice(1, 3)]);
  await assert.rejects(payroll.saveRecord("shorts", MONTH, { bonus: 0 }, HR, { verification: { confirmed: true } }), { statusCode: 400, message: /Classify every short day/ });
  await assert.rejects(payroll.saveRecord("shorts", MONTH, { bonus: 0 }, HR, { verification: { confirmed: false } }), { statusCode: 400, message: /Confirm that you have checked/ });
  const saved = await save("shorts");
  assert.deepEqual([saved.verification.halfDays, saved.total], [0, 22300]); // 225 h less 2 h, at 100 an hour
});

test("3. HR's half days are counted, and the pay stays the verified hours", async () => {
  const row = (await rowsOf()).get("halves");
  const before_ = row.draftPay.total;
  const saved = await payroll.saveRecord("halves", MONTH, { bonus: 0 }, HR, { verification: checked(row, "half_day") });
  assert.deepEqual([saved.verification.fullDays, saved.verification.halfDays, saved.total, before_], [22, 3, 21300, 21300]);
  // HR may correct a count, with a reason; the correction is stored and audited, the amount is unchanged.
  const edited = checked(row, "half_day", { fullDays: 23, halfDays: 2 });
  await assert.rejects(payroll.saveRecord("halves", MONTH, { bonus: 0 }, HR, { verification: edited }), { statusCode: 400, message: /counts that differ/ });
  const corrected = await payroll.saveRecord("halves", MONTH, { bonus: 0 }, HR, { verification: edited, correctionReason: "One half day was a full day on paper." });
  assert.deepEqual([corrected.verification.fullDays, corrected.verification.halfDays, corrected.verification.autoFullDays, corrected.total], [23, 2, 22, 21300]);
  const [latest] = await payroll.payrollHistory("halves", MONTH);
  assert.deepEqual([latest.verification.fullDays, latest.reason], [23, "One half day was a full day on paper."]);
});

test("4. a missing day is an unpaid Leave Day and no record is created for it", async () => {
  const count = Object.keys(database.dump("attendanceRecords")).length;
  const row = (await rowsOf()).get("missing");
  assert.deepEqual([row.attendanceSheet.counts.missingDays, row.draftPay.total], [1, 21600]);
  assert.equal((await save("missing")).total, 21600);
  assert.equal(Object.keys(database.dump("attendanceRecords")).length, count);
});

test("5. approved Personal Leave is unpaid; 6. an approved Cultural holiday is paid", async () => {
  const rows = await rowsOf();
  const dayOf = (id, date) => rows.get(id).attendanceSheet.days.find((item) => item.date === date);
  assert.deepEqual([dayOf("personal", DATES[5]).payableSeconds, rows.get("personal").draftPay.total], [0, 21600]);
  assert.deepEqual([dayOf("cultural", DATES[6]).kind, rows.get("cultural").draftPay.total], ["paid_leave", 22500]);
});

test("7. a day with no clock-out is unverified and pays nothing", async () => {
  const row = (await rowsOf()).get("open");
  const open = row.attendanceSheet.days.find((item) => item.date === DATES[7]);
  assert.deepEqual([open.kind, open.payableSeconds, row.draftPay.total], ["unverified", 0, 21600]);
});

test("8. a confirmed salary is shown with its start month; without one nothing is invented", async () => {
  const rows = await rowsOf();
  assert.deepEqual(rows.get("salary").confirmedSalary, { confirmed: true, amount: 50000, currency: "LKR", effectiveFromMonth: "2026-09", note: "" });
  assert.equal(rows.get("full").confirmedSalary.confirmed, false);
  assert.equal(rows.get("full").confirmedSalary.amount, undefined);
  // It never replaces the Full Day Rate before January 2027.
  assert.equal(rows.get("salary").draftPay.total, 22500);
  // Without HR access to salaries, none is sent.
  assert.equal((await rowsOf(MONTH, {})).get("salary").confirmedSalary, null);
});

test("9. a new salary applies from its own month, and a paid record is left as it was", async () => {
  assert.equal((await rowsOf("2026-11")).get("raise").confirmedSalary.amount, 30000);
  assert.equal((await rowsOf("2026-12")).get("raise").confirmedSalary.amount, 40000);
  const paid = { employeeId: "raise", period: "2026-09", paymentStatus: "Paid", total: 1234 };
  database.put("payrollRecords", "raise_2026-09", paid);
  await assert.rejects(payroll.saveRecord("raise", "2026-09", { bonus: 0 }, HR, { verification: { confirmed: true } }), { statusCode: 409 });
  assert.deepEqual(database.dump("payrollRecords")["raise_2026-09"], paid);
});

test("10. without a Full Day Rate there is no amount and nothing is saved", async () => {
  const row = (await rowsOf()).get("norate");
  assert.deepEqual([row.suggested.fullDayRate, row.draftPay.total], [null, null]);
  await assert.rejects(save("norate"), { statusCode: 409, message: /Rate not set/ });
  assert.equal(database.dump("payrollRecords")["norate_2026-11"], undefined);
});

test("classifications for days that are not short, and impossible counts, are refused", async () => {
  const bad = [{ confirmed: true, classifications: { [DATES[0]]: "half_day" } }, { confirmed: true, fullDays: -1 }, { confirmed: true, halfDays: 1.5 }, { confirmed: true, fullDays: 40 }, null];
  for (const verification of bad) await assert.rejects(payroll.saveRecord("salary", MONTH, { bonus: 0 }, HR, { verification }), { statusCode: 400 }, JSON.stringify(verification));
});

test("a confirmed salary that does not say whether allowances are included is still shown as confirmed, with why", async () => {
  database.put("salaryTerms", "s4", { ...term("norate", 60000, "2026-09"), inclusiveOfAllowances: null });
  const shown = (await rowsOf()).get("norate").confirmedSalary;
  assert.deepEqual([shown.confirmed, shown.amount, shown.effectiveFromMonth], [true, 60000, "2026-09"]);
  assert.match(shown.note, /allowances/);
});
