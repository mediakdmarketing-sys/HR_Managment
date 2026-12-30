// Salary confirmation: statement, link, code, answer, HR steps and the payment hold. Fictional people; nothing is sent.
import test from "node:test";
import assert from "node:assert/strict";
import { createFakeFirestore } from "./support/fakeFirestore.js";
import { createSalaryConfirmation, confirmationHold, STATUS, CODE_REQUESTED } from "../services/salaryConfirmationService.js";
import { buildStatement, statementProblem } from "../utils/salaryStatement.js";
import { attendanceSheetOf } from "../utils/payrollAttendanceSheet.js";

const employee = { id: "EX1", name: "Nila Fictional", email: "nila@example.test", status: "Active", department: "SEO" };
const record = { employeeId: "EX1", period: "2026-12", payBasis: "hours-v2", fullDayRate: 900, hourlyRate: 100, payableHours: 17, hoursAmount: 1700, bonus: 50, total: 1750, paymentStatus: "Unpaid", updatedAt: "v1", legacyCurrency: "LKR" };
const attendance = [
  { recordType: "dailyDetailed", date: "2026-12-01", clockIn: "08:00", clockOut: "18:00", breakSource: "1", attendanceStatus: "Present" },
  { recordType: "dailyDetailed", date: "2026-12-02", clockIn: "08:00", clockOut: "17:00", breakSource: "1", attendanceStatus: "Half day" },
];
const sheet = () => attendanceSheetOf(attendance, "2026-12", { today: "2026-12-04", startDate: "2025-01-01" });

const setup = () => {
  const database = createFakeFirestore({});
  const state = { record: { ...record }, employee: { ...employee }, hold: "" };
  const sent = { links: [], codes: [] };
  const mailFails = { on: false };
  const clock = { time: Date.parse("2027-01-02T15:00:00Z") };
  const service = createSalaryConfirmation({
    database,
    source: async (_id, period) => ({ employee: state.employee, record: state.record, hold: state.hold, statement: buildStatement({ employee: state.employee, period, record: state.record, sheet: sheet() }) }),
    mail: { link: async (mail) => { if (mailFails.on) throw new Error("offline"); sent.links.push(mail); }, code: async (mail) => sent.codes.push(mail) },
    linkBase: () => "https://app.example.test",
    now: () => clock.time,
  });
  const token = () => sent.links.at(-1).link.split("#t=")[1];
  const wait = (minutes) => { clock.time += minutes * 60_000; };
  const signIn = async () => {
    wait(2);
    await service.requestCode(token());
    return (await service.verify(token(), sent.codes.at(-1).code)).session;
  };
  const send = async () => { await service.generate("EX1", "2026-12", "HR"); return service.send("EX1", "2026-12", "HR", ""); };
  const stored = () => database.collection("salaryConfirmations").doc("EX1_2026-12").get().then((doc) => doc.data());
  return { database, service, state, sent, mailFails, clock, token, wait, signIn, send, stored };
};

test("the statement copies the saved figures and the attendance, and calls no short day a half day", () => {
  const statement = buildStatement({ employee, period: "2026-12", record, sheet: sheet() });
  assert.equal(statement.salary.netPay, 1750);
  assert.equal(statement.salary.totalEarnings, 1750);
  assert.deepEqual(statement.salary.deductions, []);
  assert.equal(statement.attendance.fullDays, 1);
  assert.equal(statement.attendance.shortDays, 1);
  assert.equal(statement.attendance.halfDays, 1);
  assert.equal(statement.attendance.missingDays, 1);
  assert.equal(statement.days[0].day, "Tuesday");
  assert.match(statement.days[2].result, /Missing attendance/);
});

test("a system month shows its saved calculation, corrections and deductions", () => {
  const statement = buildStatement({
    employee, period: "2027-01", sheet: sheet(),
    record: { source: "system", currency: "LKR", netPay: 39000, adjustments: [{ type: "deduct", label: "Advance", amount: 500 }, { type: "bonus", label: "Target", amount: 1000 }], calculation: { salary: 40000, hourlyRate: 170, payableSeconds: 3600, deductions: { absence: 1500, unpaidLeave: 0, shortTime: 0, unverified: 0 } } },
  });
  assert.equal(statement.salary.netPay, 39000);
  assert.equal(statement.salary.totalEarnings - statement.salary.totalDeductions, 39000);
  assert.deepEqual(statement.salary.deductions.map((item) => item.label), ["Absence", "Advance"]);
});

test("no statement without a saved, unpaid, current payroll", async () => {
  assert.match(statementProblem(null), /Save this employee's payroll/);
  assert.match(statementProblem({ ...record, paymentStatus: "Paid" }), /already paid/);
  const { service, state } = setup();
  state.hold = "Attendance changed";
  await assert.rejects(service.generate("EX1", "2026-12", "HR"), { statusCode: 409 });
});

test("generating sends nothing; sending emails one link and only its hash is stored", async () => {
  const { service, sent, stored, token } = setup();
  const draft = await service.generate("EX1", "2026-12", "HR");
  assert.equal(draft.confirmation.status, STATUS.draft);
  assert.equal(sent.links.length, 0);
  const result = await service.send("EX1", "2026-12", "HR", "");
  assert.equal(result.confirmation.status, STATUS.pending);
  assert.equal(sent.links[0].to, "nila@example.test");
  assert.ok(!JSON.stringify(result).includes(token()));
  assert.ok(!JSON.stringify(await stored()).includes(token()));
});

test("a failed email leaves the statement a draft", async () => {
  const { service, mailFails, stored } = setup();
  await service.generate("EX1", "2026-12", "HR");
  mailFails.on = true;
  await assert.rejects(service.send("EX1", "2026-12", "HR", ""), { statusCode: 502 });
  assert.equal((await stored()).status, STATUS.draft);
});

test("the employee confirms after the code, once", async () => {
  const { service, signIn, send, stored, state } = setup();
  await send();
  assert.match(confirmationHold(await stored(), state.record), /has not answered/);
  const session = await signIn();
  const view = await service.overview(session);
  assert.equal(view.canRespond, true);
  assert.equal(view.statement.salary.netPay, 1750);
  assert.doesNotMatch(JSON.stringify(view), /tokenHash|nila@example/);
  await service.respond(session, { decision: "confirm" });
  const saved = await stored();
  assert.equal(saved.status, STATUS.confirmed);
  assert.equal(saved.response.employeeId, "EX1");
  assert.equal(confirmationHold(saved, state.record), "");
  await assert.rejects(service.respond(session, { decision: "dispute", comment: "Changed my mind" }), { statusCode: 409 });
  await service.act("EX1", "2026-12", "markReady", "HR");
  assert.equal((await stored()).status, STATUS.ready);
});

test("a dispute holds payment until HR reviews and resolves it, and changes no payroll", async () => {
  const { service, signIn, send, stored, state } = setup();
  await send();
  const session = await signIn();
  await assert.rejects(service.respond(session, { decision: "dispute", comment: "" }), { statusCode: 400 });
  await service.respond(session, { decision: "dispute", comment: "2 December should be a full day" });
  assert.deepEqual(state.record, record);
  assert.match(confirmationHold(await stored(), state.record), /disputed/);
  await assert.rejects(service.generate("EX1", "2026-12", "HR"), { statusCode: 409 });
  await assert.rejects(service.act("EX1", "2026-12", "resolve", "HR", "Checked the sheet"), { statusCode: 409 });
  await service.act("EX1", "2026-12", "startReview", "HR");
  await assert.rejects(service.act("EX1", "2026-12", "resolve", "HR", "short"), { statusCode: 400 });
  await service.act("EX1", "2026-12", "resolve", "HR", "Clock out corrected on 2 December");
  assert.equal(confirmationHold(await stored(), state.record), "");
  // After the correction HR saves payroll again, so the old answer no longer counts.
  state.record = { ...state.record, updatedAt: "v2" };
  assert.match(confirmationHold(await stored(), state.record), /saved again/);
  await assert.rejects(service.act("EX1", "2026-12", "markReady", "HR"), { statusCode: 409 });
  const again = await service.generate("EX1", "2026-12", "HR");
  assert.equal(again.confirmation.version, 2);
  assert.equal(again.confirmation.status, STATUS.draft);
  assert.deepEqual(again.history.map((entry) => entry.action).includes("disputed_by_employee"), true);
});

test("cancelling, expiry and a changed payroll all stop the employee's link", async () => {
  const first = setup();
  await first.send();
  const session = await first.signIn();
  await first.service.act("EX1", "2026-12", "cancel", "HR");
  await assert.rejects(first.service.overview(session), { code: "SESSION_ENDED" });

  const second = setup();
  await second.send();
  second.wait(8 * 24 * 60);
  assert.deepEqual(await second.service.requestCode(second.token()), { message: CODE_REQUESTED });
  assert.equal(second.sent.codes.length, 0);

  const third = setup();
  await third.send();
  const open = await third.signIn();
  third.state.record = { ...third.state.record, updatedAt: "v2" };
  assert.equal((await third.service.overview(open)).canRespond, false);
  await assert.rejects(third.service.respond(open, { decision: "confirm" }), { statusCode: 409 });
});

test("wrong codes and unknown links reveal nothing; archived people get nothing", async () => {
  const { service, sent, send, token, wait, state } = setup();
  await send();
  assert.deepEqual(await service.requestCode("x".repeat(43)), { message: CODE_REQUESTED });
  wait(2);
  await service.requestCode(token());
  const good = sent.codes[0].code;
  for (let attempt = 0; attempt < 5; attempt += 1) await assert.rejects(service.verify(token(), good === "000000" ? "000001" : "000000"), { statusCode: 401 });
  await assert.rejects(service.verify(token(), good), { statusCode: 401 });
  state.employee = { ...state.employee, status: "Archived" };
  wait(2);
  await service.requestCode(token());
  assert.equal(sent.codes.length, 1);
});
