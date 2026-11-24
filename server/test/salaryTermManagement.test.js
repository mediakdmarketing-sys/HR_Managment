// Phase 3A.3.1: Salary Term management. Service-level tests against an in-memory database; the
// real-route permission tests are in salaryRouteAccess.test.js. Fictional people and figures only.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PAYROLL_BLOCKERS, SIGNED_STATUSES, SOURCE_TYPES, cleanTermInput, createSalaryTermService, effectiveDateOf } from "../services/salaryTermService.js";
import { createSalaryTermService as createBaselineService } from "./fixtures/salaryTermService.baseline.js";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const TODAY = "2026-12-18";
const letter = (over = {}) => ({ type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-2026-001", issueDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "", ...over });
const term = (month, amount, over = {}) => ({ effectiveFromMonth: month, amount, currency: "LKR", inclusiveOfAllowances: true, source: letter(), ...over });
const HR = { name: "Test HR", role: "HR" };

let database;
let service;
let clock;
const make = () => {
  clock = 0;
  database = createFakeFirestore({ employees: { EMP900: { name: "Nila Fictional" }, EMP901: { name: "Other Fictional" } } });
  const proxy = new Proxy({}, { get: (_, key) => database[key] });
  service = createSalaryTermService({ database: proxy, now: () => new Date(Date.UTC(2026, 11, 18, 12, 0, clock++)).toISOString() });
};
beforeEach(make);
const confirmed = async (month, amount, over) => {
  const created = await service.create("EMP900", term(month, amount, over), HR);
  return service.confirm(created.id, { version: created.version, finalized: true }, HR);
};
const check = (month, employee = "EMP900") => service.payrollEligibility(employee, month);
const codes = (result) => result.blockers.map((blocker) => blocker.code);

test("the source describes its document: reference, issue date, effective date and signed status are required and validated", () => {
  const ok = cleanTermInput(term("2026-12", 40000), { today: TODAY });
  assert.equal(ok.source.reference, "OL-2026-001");
  assert.equal(ok.source.issueDate, "2026-11-05");
  assert.equal(ok.source.signedStatus, "signed");
  const bad = (source, pattern) => assert.throws(() => cleanTermInput(term("2026-12", 40000, { source: letter(source) }), { today: TODAY }), pattern);
  bad({ reference: "" }, /reference of the document/);
  bad({ reference: undefined }, /reference of the document/);
  bad({ reference: "x".repeat(201) }, /200 characters/);
  bad({ issueDate: "" }, /date the document was issued/);
  bad({ issueDate: "05/11/2026" }, /Issue date must be a valid date/);
  bad({ issueDate: "2026-12-19" }, /issue date cannot be in the future/);
  bad({ signedOn: "2026-12-19" }, /signed date cannot be in the future/);
  bad({ signedStatus: "" }, /signed, accepted, unsigned or unclear/);
  bad({ signedStatus: "maybe" }, /signed, accepted, unsigned or unclear/);
  bad({ signedStatus: "unsigned" }, /unsigned or unclear cannot have a signed date/);
  bad({ signedStatus: "unclear" }, /unsigned or unclear cannot have a signed date/);
  bad({ effectiveDate: "2026-13-01" }, /Effective date must be a valid date/);
  bad({ effectiveDate: "2027-01-01" }, /fall in the month the salary starts/);
});

test("the signing date is kept apart from the issue date, and each status is accepted", () => {
  const later = cleanTermInput(term("2026-12", 40000, { source: letter({ issueDate: "2026-11-05", signedOn: "2026-12-15" }) }), { today: TODAY });
  assert.equal(later.source.issueDate, "2026-11-05");
  assert.equal(later.source.signedOn, "2026-12-15");
  for (const status of SIGNED_STATUSES) {
    const signedOn = ["signed", "accepted"].includes(status) ? "2026-12-15" : "";
    assert.doesNotThrow(() => cleanTermInput(term("2026-12", 40000, { source: letter({ signedStatus: status, signedOn }) }), { today: TODAY }), status);
  }
});

test("every document type of the plan is accepted, the Phase 2 HR decision still is, and an unknown one is not", () => {
  for (const type of ["offerLetter", "employeeAgreement", "employmentAgreement", "employmentContract", "laterAmendment", "other", "hrDecision"]) {
    assert.ok(SOURCE_TYPES.includes(type), type);
    assert.doesNotThrow(() => cleanTermInput(term("2026-12", 40000, { source: letter({ type }) }), { today: TODAY }), type);
  }
  assert.throws(() => cleanTermInput(term("2026-12", 40000, { source: letter({ type: "verbal" }) }), { today: TODAY }), /type of document/);
});

test("a document that states only a month starts on the 1st; a stated date inside the month is kept", () => {
  assert.equal(cleanTermInput(term("2026-12", 40000), { today: TODAY }).source.effectiveDate, "2026-12-01");
  assert.equal(cleanTermInput(term("2026-12", 40000, { source: letter({ effectiveDate: "2026-12-15" }) }), { today: TODAY }).source.effectiveDate, "2026-12-15");
  assert.equal(effectiveDateOf({ effectiveFromMonth: "2026-12", source: {} }), "2026-12-01", "an older term without the field");
});

test("a candidate is never usable by payroll", async () => {
  await service.create("EMP900", term("2026-12", 40000), HR);
  const result = await check("2026-12");
  assert.equal(result.ok, false);
  assert.deepEqual(codes(result), ["SALARY_PENDING"]);
  assert.equal(result.salary, null);
});

test("a confirmed term is eligible, continues into later months, and maps to basic salary only (no allowance counted twice)", async () => {
  await confirmed("2026-12", 40000);
  for (const month of ["2026-12", "2027-01", "2027-06"]) {
    const result = await check(month);
    assert.equal(result.ok, true, month);
    assert.deepEqual(result.blockers, []);
    assert.equal(result.salary.basicSalary, 40000);
    assert.equal(result.salary.allowance, 0);
    assert.equal(result.salary.incentive, 0);
    assert.equal(result.salary.basicSalary + result.salary.allowance + result.salary.incentive, 40000);
  }
  assert.deepEqual(codes(await check("2026-11")), ["SALARY_MISSING"], "before the first term");
});

test("a newer candidate makes its months SALARY_PENDING while earlier months keep the older term", async () => {
  await confirmed("2026-11", 30000);
  await service.create("EMP900", term("2027-01", 45000), HR);
  assert.equal((await check("2026-12")).salary.amount, 30000);
  assert.deepEqual(codes(await check("2027-01")), ["SALARY_PENDING"]);
  assert.deepEqual(codes(await check("2027-03")), ["SALARY_PENDING"]);
});

// Reading 1 of D13b: the four situations.
test("Reading 1 (a): a newer term withdrawn with no replacement blocks with SALARY_WITHDRAWN and uses no older salary", async () => {
  await confirmed("2026-11", 30000);
  const dec = await confirmed("2026-12", 40000);
  await service.withdraw(dec.id, { version: dec.version, reason: "Entered against the wrong letter" }, HR);
  for (const month of ["2026-12", "2027-01"]) {
    const result = await check(month);
    assert.equal(result.ok, false, month);
    assert.ok(codes(result).includes("SALARY_WITHDRAWN"), month);
    assert.equal(result.salary, null, "no fall-back to the November salary");
  }
  assert.equal((await check("2026-11")).ok, true, "earlier months are unaffected");
});

test("Reading 1 (b): a withdrawn term OLDER than the governing term never blocks", async () => {
  const nov = await confirmed("2026-11", 30000);
  await service.withdraw(nov.id, { version: nov.version, reason: "Replaced by the December letter" }, HR);
  await confirmed("2026-12", 40000);
  const result = await check("2027-01");
  assert.equal(result.ok, true);
  assert.deepEqual(result.blockers, []);
});

test("Reading 1 (c): the only term withdrawn blocks as withdrawn and missing", async () => {
  const dec = await confirmed("2026-12", 40000);
  await service.withdraw(dec.id, { version: dec.version, reason: "Entered against the wrong employee" }, HR);
  const result = await check("2027-01");
  assert.deepEqual(codes(result), ["SALARY_MISSING", "SALARY_WITHDRAWN"]);
  assert.deepEqual(result.blockers[1].months, ["2026-12"]);
});

test("Reading 1 (d): a replacement for the withdrawn month clears the block once it is confirmed (and is pending until then)", async () => {
  await confirmed("2026-11", 30000);
  const dec = await confirmed("2026-12", 40000);
  await service.withdraw(dec.id, { version: dec.version, reason: "Wrong amount typed" }, HR);
  const replacement = await service.create("EMP900", term("2026-12", 41000), HR);
  assert.deepEqual(codes(await check("2026-12")), ["SALARY_PENDING"]);
  await service.confirm(replacement.id, { version: replacement.version, finalized: true }, HR);
  const result = await check("2026-12");
  assert.equal(result.ok, true);
  assert.equal(result.salary.amount, 41000);
});

test("the mid-month check blocks only the month the salary starts in; later months are whole", async () => {
  await confirmed("2026-12", 40000, { source: letter({ effectiveDate: "2026-12-15" }) });
  const december = await check("2026-12");
  assert.deepEqual(codes(december), ["SALARY_CHANGE_MID_MONTH"]);
  assert.equal(december.blockers[0].effectiveDate, "2026-12-15");
  assert.equal(december.salary, null, "no part-month amount is produced");
  assert.equal((await check("2027-01")).ok, true);
  await confirmed("2026-11", 30000, { source: letter({ effectiveDate: "2026-11-01" }) });
  assert.equal((await check("2026-11")).ok, true, "a date on the 1st is not mid-month");
});

test("the all-inclusive check: yes passes, no and unstated each block with their own code", async () => {
  await confirmed("2026-12", 40000, { inclusiveOfAllowances: false });
  assert.deepEqual(codes(await check("2026-12")), ["ALLOWANCES_NOT_ALL_INCLUSIVE"]);
  await confirmed("2027-01", 40000, { inclusiveOfAllowances: null });
  assert.deepEqual(codes(await check("2027-01")), ["SALARY_BREAKDOWN_UNCLEAR"]);
  await confirmed("2027-02", 40000, { inclusiveOfAllowances: true });
  assert.equal((await check("2027-02")).ok, true);
});

test("the currency check: a record whose currency is not a 3-letter code is unusable", async () => {
  const created = await confirmed("2026-12", 40000);
  const stored = database.dump("salaryTerms")[created.id];
  await database.collection("salaryTerms").doc(created.id).set({ ...stored, currency: "" });
  assert.deepEqual(codes(await check("2026-12")), ["SALARY_CURRENCY_UNUSABLE"]);
});

test("a disputed salary (a contract changed after confirmation) blocks with SALARY_DISPUTED and no amount", async () => {
  await confirmed("2026-12", 40000);
  await database.collection("employmentContracts").doc("C1").set({ partyType: "employee", partyId: "EMP900", version: 1, updatedAt: "2026-12-17T00:00:00.000Z", contract: { startDate: "2026-11-05", endDate: "", salaryAmount: "45,000.00", currency: "LKR" } });
  const result = await check("2026-12");
  assert.deepEqual(codes(result), ["SALARY_DISPUTED", "SALARY_DISCREPANCY_UNRESOLVED"]);
  assert.equal(result.salary, null);
});

test("every blocker has its message and where to fix it", async () => {
  for (const [code, info] of Object.entries(PAYROLL_BLOCKERS)) {
    assert.ok(info.message.length > 10 && info.action.length > 5, code);
  }
  const result = await check("2026-12");
  assert.equal(result.blockers[0].code, "SALARY_MISSING");
  assert.ok(result.blockers[0].message && result.blockers[0].action);
});

test("the strict check is read-only: it writes nothing, in any state", async () => {
  await confirmed("2026-11", 30000);
  const dec = await confirmed("2026-12", 40000);
  await service.withdraw(dec.id, { version: dec.version, reason: "Wrong letter entered" }, HR);
  await service.create("EMP900", term("2027-02", 50000), HR);
  const dump = () => JSON.stringify(["salaryTerms", "salaryAuditLog", "employmentContracts", "payrollRecords", "employees"].map((name) => database.dump(name)));
  const before = dump();
  for (const month of ["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]) await check(month);
  assert.equal(dump(), before);
});

test("one employee's salary never affects another's check", async () => {
  await confirmed("2026-12", 40000);
  assert.equal((await check("2026-12")).ok, true);
  assert.deepEqual(codes(await check("2026-12", "EMP901")), ["SALARY_MISSING"]);
  await assert.rejects(() => check("2026-12", "NOBODY"), /not found/);
  await assert.rejects(() => check("2026-13"), /YYYY-MM/);
});

test("confirming a new term leaves the previous term and its audit entries byte-identical", async () => {
  const nov = await confirmed("2026-11", 30000);
  const termsBefore = JSON.stringify(database.dump("salaryTerms")[nov.id]);
  const auditBefore = JSON.stringify(Object.entries(database.dump("salaryAuditLog")).filter(([, entry]) => entry.termId === nov.id));
  await confirmed("2026-12", 40000);
  assert.equal(JSON.stringify(database.dump("salaryTerms")[nov.id]), termsBefore);
  assert.equal(JSON.stringify(Object.entries(database.dump("salaryAuditLog")).filter(([, entry]) => entry.termId === nov.id)), auditBefore);
});

test("every change writes its audit entry with identity, time, status before and after, version and the source document", async () => {
  const created = await service.create("EMP900", term("2026-12", 40000), HR);
  const edited = await service.update(created.id, { ...term("2026-12", 41000), version: created.version }, HR);
  const done = await service.confirm(created.id, { version: edited.version, finalized: true, note: "Final figure from the signed letter" }, HR);
  await service.withdraw(created.id, { version: done.version, reason: "Wrong employee's letter" }, HR);
  const entries = Object.values(database.dump("salaryAuditLog")).sort((a, b) => a.at.localeCompare(b.at));
  assert.deepEqual(entries.map((entry) => entry.action), ["salary.candidate.created", "salary.candidate.edited", "salary.confirmed", "salary.withdrawn"]);
  assert.deepEqual(entries.map((entry) => [entry.previousStatus, entry.newStatus]), [[null, "candidate"], ["candidate", "candidate"], ["candidate", "confirmed"], ["confirmed", "withdrawn"]]);
  assert.deepEqual(entries.map((entry) => entry.version), [1, 2, 3, 4]);
  for (const entry of entries) {
    assert.equal(entry.by, "Test HR");
    assert.ok(Date.parse(entry.at));
    assert.equal(entry.sourceType, "offerLetter");
    assert.equal(entry.sourceReference, "OL-2026-001");
    assert.equal(entry.employeeId, "EMP900");
    assert.equal(entry.termId, created.id);
  }
  assert.equal(entries[1].previousAmount, 40000);
  assert.equal(entries[2].note, "Final figure from the signed letter");
  assert.equal(entries[3].reason, "Wrong employee's letter");
});

test("a Paid month stays protected: the term behind it cannot be withdrawn and nothing in payroll changes", async () => {
  const dec = await confirmed("2026-12", 40000);
  await database.collection("payrollRecords").doc("P1").set({ employeeId: "EMP900", period: "2026-12", paymentStatus: "Paid", netSalary: 40000 });
  const before = JSON.stringify(database.dump("payrollRecords"));
  await assert.rejects(() => service.withdraw(dec.id, { version: dec.version, reason: "Trying to undo a paid month" }, HR), /already been paid/);
  assert.equal(JSON.stringify(database.dump("payrollRecords")), before);
  assert.equal(database.dump("salaryTerms")[dec.id].status, "confirmed");
});

// resolve is unchanged: the new service gives exactly the baseline's answer, on the same data.
test("resolve's answers are identical to the Phase 2 service across a corpus of states (golden comparison)", async () => {
  const baseline = createBaselineService({ database: new Proxy({}, { get: (_, key) => database[key] }) });
  const months = ["2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-06"];
  const scenarios = [
    async () => {},
    async () => { await confirmed("2026-11", 30000); },
    async () => { await confirmed("2026-11", 30000); await confirmed("2026-12", 40000); },
    async () => { await confirmed("2026-11", 30000); await service.create("EMP900", term("2027-01", 45000), HR); },
    async () => { const d = await confirmed("2026-12", 40000); await service.withdraw(d.id, { version: d.version, reason: "Entered in error today" }, HR); },
    async () => { const n = await confirmed("2026-11", 30000); await service.withdraw(n.id, { version: n.version, reason: "Replaced by a newer one" }, HR); await confirmed("2026-12", 40000); },
    async () => { await confirmed("2026-12", 40000, { inclusiveOfAllowances: false }); },
    async () => {
      await confirmed("2026-12", 40000);
      await database.collection("employmentContracts").doc("C1").set({ partyType: "employee", partyId: "EMP900", version: 1, updatedAt: "2026-12-17T00:00:00.000Z", contract: { startDate: "2026-11-05", endDate: "", salaryAmount: "45,000.00", currency: "LKR" } });
    },
    async () => { await confirmed("2026-12", 40000, { source: letter({ effectiveDate: "2026-12-20" }) }); },
  ];
  let compared = 0;
  for (const [index, scenario] of scenarios.entries()) {
    make();
    const base = createBaselineService({ database: new Proxy({}, { get: (_, key) => database[key] }) });
    await scenario();
    for (const month of months) {
      assert.deepEqual(await service.resolve("EMP900", month), await base.resolve("EMP900", month), `scenario ${index} month ${month}`);
      compared++;
    }
  }
  assert.equal(compared, scenarios.length * months.length);
  void baseline;
});

test("the service source still has no write outside the transaction helper and no payroll calculation", () => {
  const source = readFileSync(fileURLToPath(new URL("../services/salaryTermService.js", import.meta.url)), "utf8");
  const eligibility = source.slice(source.indexOf("const payrollEligibility"), source.indexOf("return { listForEmployee"));
  assert.doesNotMatch(eligibility, /\.set\(|\.update\(|\.delete\(|runTransaction|transaction\./, "the strict check must be read-only");
  assert.doesNotMatch(eligibility, /prorat|\/\s*26|workingDays/i, "the strict check calculates nothing");
});

// Withdrawing a candidate that was never confirmed has no effect on payroll.
test("a candidate withdrawn before confirmation never blocks payroll", async () => {
  await confirmed("2026-12", 40000);
  const candidate = await service.create("EMP900", term("2027-02", 45000), HR);
  assert.deepEqual(codes(await check("2027-02")), ["SALARY_PENDING"]);
  await service.withdraw(candidate.id, { version: candidate.version, reason: "Proposal not going ahead" }, HR);
  for (const month of ["2027-01", "2027-02", "2027-03"]) {
    const result = await check(month);
    assert.equal(result.ok, true, month);
    assert.equal(result.salary.amount, 40000, month);
  }
});
