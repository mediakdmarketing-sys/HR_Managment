// Salary confirmation against the Firebase EMULATORS: the statement comes from the saved payroll, payment
// waits for the employee's answer, and nothing in payroll or attendance is changed by it. Fictional data only.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EMULATOR_PROJECT, assertEmulatorOnly, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const payroll = await import("../../services/payrollService.js");
const { createSalaryConfirmation, STATUS } = await import("../../services/salaryConfirmationService.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const HR = { id: "HR1", name: "Hana Admin" };
const sent = { links: [], codes: [] };
const clock = { time: Date.now() };
const service = createSalaryConfirmation({
  database: { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) },
  source: payroll.confirmationSource,
  mail: { link: async (mail) => sent.links.push(mail), code: async (mail) => sent.codes.push(mail) },
  linkBase: () => "https://app.example.test",
  now: () => clock.time,
});
const record = async () => (await firestore.collection("payrollRecords").doc("EX1_2026-11").get()).data();
const save = (bonus, correctionReason) => payroll.saveRecord("EX1", "2026-11", { bonus, payableHours: 18 }, HR, { correctionReason });
const pay = () => payroll.confirmPayment({ employeeId: "EX1", period: "2026-11", user: HR });
const answer = async (decision, comment) => {
  const token = sent.links.at(-1).link.split("#t=")[1];
  clock.time += 120_000;
  await service.requestCode(token);
  const { session } = await service.verify(token, sent.codes.at(-1).code);
  const view = await service.overview(session);
  await service.respond(session, { decision, comment });
  return view;
};

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("employees").doc("EX1").set({ name: "Quin Clean", email: "quin@example.test", department: "SEO", status: "Active", countryCode: "LK", bankName: "Test Bank", accountHolderName: "Quin Clean" });
  await firestore.collection("payRates").add({ employeeId: "EX1", effectiveFromMonth: "2026-11", fullDayRate: 900, increment: 0, currency: "LKR", createdAt: "2026-11-01T00:00:00.000Z" });
});

test("[emulator] payment waits for the answer, a dispute holds it, and payroll is never changed by either", async () => {
  await assert.rejects(service.generate("EX1", "2026-11", "HR"), { statusCode: 409 });
  await save(0, "Signed paper timesheet.");
  const saved = await record();
  const draft = await service.generate("EX1", "2026-11", "HR");
  assert.equal(draft.confirmation.statement.salary.netPay, saved.total);
  await service.send("EX1", "2026-11", "HR", "");
  await assert.rejects(pay(), { statusCode: 409, message: /has not answered/ });
  const [row] = await payroll.listPayroll("2026-11");
  assert.equal(row.confirmation.status, STATUS.pending);
  assert.match(row.paymentHold, /has not answered/);
  const [bank] = await payroll.prepareBankExport({ period: "2026-11", countryCode: "LK" });
  assert.equal(bank.amount, "");

  const view = await answer("dispute", "The hours look short");
  assert.equal(view.statement.salary.netPay, saved.total);
  await assert.rejects(pay(), { statusCode: 409, message: /disputed/ });
  assert.deepEqual(await record(), saved);

  await service.act("EX1", "2026-11", "startReview", "HR");
  await service.act("EX1", "2026-11", "resolve", "HR", "Bonus added after checking the sheet");
  clock.time += 1000;
  await save(100, "Bonus agreed after the dispute.");
  await assert.rejects(pay(), { statusCode: 409, message: /saved again/ });
  await service.generate("EX1", "2026-11", "HR");
  await service.send("EX1", "2026-11", "HR", "");
  await answer("confirm");
  await service.act("EX1", "2026-11", "markReady", "HR");
  const paid = await pay();
  assert.equal(paid.paymentStatus, "Paid");
  await assert.rejects(service.generate("EX1", "2026-11", "HR"), { statusCode: 409, message: /already paid/ });
});

test("[emulator] a month with no statement is paid as before", async () => {
  await save(0, "Signed paper timesheet.");
  assert.equal((await pay()).paymentStatus, "Paid");
});
