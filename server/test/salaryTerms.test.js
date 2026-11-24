// Effective-dated salary terms: service and HTTP handling against an in-memory database.
// Fictional person and figures only. The candidate figures (30,000 until November 2026, 40,000 from
// December 2026) are used here as test data and are never applied to any real record.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import express from "express";
import authorize from "../middleware/roleMiddleware.js";
import requirePermission from "../middleware/permissionMiddleware.js";
import { createSalaryController } from "../controllers/salary.controller.js";
import { acknowledgementOf, cleanTermInput, compareWithContracts, createSalaryTermService, parseMoney, standingOf } from "../services/salaryTermService.js";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const seed = () => ({
  employees: { EMP900: { name: "Nila Fictional", role: "Employee" }, EMP901: { name: "Other Fictional", role: "Employee" } },
});
const offerLetter = { type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-2026-001", issueDate: "2026-11-05", documentDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "" };
const novTerm = { effectiveFromMonth: "2026-11", amount: 30000, currency: "LKR", inclusiveOfAllowances: true, source: offerLetter };
const decTerm = { effectiveFromMonth: "2026-12", amount: "40,000.00", currency: "LKR", inclusiveOfAllowances: true, source: offerLetter };
const contractRecord = (over = {}, version = 1) => ({
  partyType: "employee", partyId: "EMP900", version, updatedAt: "2026-12-01T00:00:00.000Z",
  contract: { fullName: "Nila Fictional", startDate: "2026-11-05", endDate: "", salaryAmount: "40,000.00", currency: "LKR", ...over },
});

let database;
let server;
let base;
let role = "HR";
let permissions; // undefined = all HR permissions
const call = async (method, path, body) => {
  const response = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, json: await response.json() };
};
const addTerm = async (term) => { const r = await call("POST", "/salary/employees/EMP900", term); assert.equal(r.status, 201, JSON.stringify(r.json)); return r.json.data; };
const confirmTerm = (term, extra = {}) => call("POST", `/salary/terms/${term.id}/confirm`, { version: term.version, finalized: true, ...extra });
const resolve = async (month, employee = "EMP900") => (await call("GET", `/salary/employees/${employee}/resolve?month=${month}`)).json.data;

before(async () => {
  database = createFakeFirestore(seed());
  const controller = createSalaryController(createSalaryTermService({ database: new Proxy({}, { get: (_, key) => database[key] }) }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { name: "Test HR", role, ...(permissions ? { permissions } : {}) }; next(); }, authorize("HR"), requirePermission("payroll"));
  app.get("/salary/employees/:employeeId", controller.listForEmployee);
  app.get("/salary/employees/:employeeId/resolve", controller.resolve);
  app.post("/salary/employees/:employeeId", controller.create);
  app.put("/salary/terms/:id", controller.update);
  app.post("/salary/terms/:id/confirm", controller.confirm);
  app.post("/salary/terms/:id/reconfirm", controller.reconfirm);
  app.post("/salary/terms/:id/withdraw", controller.withdraw);
  await new Promise((resolveListen) => { server = app.listen(0, "127.0.0.1", resolveListen); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((done) => server.close(done)));
beforeEach(() => { database = createFakeFirestore(seed()); role = "HR"; permissions = undefined; });

test("money is read as a plain amount with at most two decimals", () => {
  assert.equal(parseMoney("40,000.00"), 40000);
  assert.equal(parseMoney(30000), 30000);
  assert.equal(parseMoney("12,345.5"), 12345.5);
  for (const bad of ["", "abc", "40000.123", "-5", "LKR 40,000", null, undefined, NaN, "1e5"]) assert.equal(parseMoney(bad), null, String(bad));
});

test("a term needs a valid month, a positive amount, a currency and a named source", () => {
  assert.doesNotThrow(() => cleanTermInput(novTerm));
  const bad = (change, pattern) => assert.throws(() => cleanTermInput({ ...novTerm, ...change }), pattern);
  bad({ effectiveFromMonth: "2026-13" }, /YYYY-MM/);
  bad({ effectiveFromMonth: "2026-12-05" }, /YYYY-MM/);
  bad({ amount: 0 }, /positive amount/);
  bad({ amount: "40000.123" }, /positive amount/);
  bad({ currency: "rupees" }, /3-letter/);
  bad({ currency: undefined }, /3-letter/);
  bad({ source: undefined }, /document/);
  bad({ source: { ...offerLetter, type: "verbal" } }, /type of document/);
  bad({ source: { ...offerLetter, documentName: "" } }, /name of the document/);
  bad({ source: { ...offerLetter, signedOn: "15/12/2026" } }, /Signed date/);
  bad({ inclusiveOfAllowances: "yes" }, /allowances/);
  bad({ proratedAmount: 26400 }, /Unknown salary field/);
});

test("a new term is only a candidate: nothing is selected until HR confirms it", async () => {
  const nov = await addTerm(novTerm);
  assert.equal(nov.status, "candidate");
  assert.equal(nov.amount, 30000);
  const answer = await resolve("2026-11");
  assert.equal(answer.status, "pending_confirmation");
  assert.equal(answer.amount, null);
  assert.equal(answer.term.amount, 30000);
});

test("effective dates: November uses 30,000 and December onward uses 40,000, after HR confirms both", async () => {
  const nov = await addTerm(novTerm);
  const dec = await addTerm(decTerm);
  assert.equal(dec.amount, 40000);
  assert.equal((await confirmTerm(nov)).status, 200);
  assert.equal((await confirmTerm(dec)).status, 200);
  assert.equal((await resolve("2026-10")).status, "missing");
  for (const month of ["2026-11"]) assert.deepEqual([(await resolve(month)).status, (await resolve(month)).amount], ["confirmed", 30000]);
  for (const month of ["2026-12", "2027-01", "2028-06"]) assert.deepEqual([(await resolve(month)).status, (await resolve(month)).amount], ["confirmed", 40000], month);
});

test("a later candidate never falls back to an older confirmed salary", async () => {
  const nov = await addTerm(novTerm);
  await confirmTerm(nov);
  await addTerm(decTerm);
  assert.equal((await resolve("2026-11")).amount, 30000);
  const december = await resolve("2026-12");
  assert.equal(december.status, "pending_confirmation");
  assert.equal(december.amount, null);
});

test("no part-month amount is ever produced: the month of a salary change is not prorated", async () => {
  const nov = await addTerm(novTerm);
  const dec = await addTerm(decTerm);
  await confirmTerm(nov); await confirmTerm(dec);
  const november = await resolve("2026-11");
  assert.equal(november.amount, 30000);
  assert.notEqual(november.amount, 26400);
  assert.equal(Object.keys(november).some((key) => /prorat|partial|daily/i.test(key)), false);
});

test("one term per employee and month; a candidate can be edited, a confirmed one cannot", async () => {
  const nov = await addTerm(novTerm);
  assert.equal((await call("POST", "/salary/employees/EMP900", novTerm)).status, 409);
  const edited = await call("PUT", `/salary/terms/${nov.id}`, { ...novTerm, amount: 31000, version: nov.version });
  assert.equal(edited.status, 200);
  assert.equal(edited.json.data.amount, 31000);
  assert.equal(edited.json.data.version, nov.version + 1);
  assert.equal((await call("PUT", `/salary/terms/${nov.id}`, { ...novTerm, amount: 32000, version: nov.version })).status, 409, "stale version");
  assert.equal((await call("PUT", `/salary/terms/${nov.id}`, { ...novTerm, effectiveFromMonth: "2026-12", version: edited.json.data.version })).status, 400, "month cannot move");
  const confirmed = await confirmTerm(edited.json.data);
  assert.equal(confirmed.status, 200);
  const locked = await call("PUT", `/salary/terms/${nov.id}`, { ...novTerm, amount: 99999, version: confirmed.json.data.version });
  assert.equal(locked.status, 409);
  assert.match(locked.json.message, /cannot be edited/);
  assert.equal(database.dump("salaryTerms")["EMP900_2026-11"].amount, 31000);
});

test("confirming needs the explicit statement that the salary is final", async () => {
  const nov = await addTerm(novTerm);
  const refused = await call("POST", `/salary/terms/${nov.id}/confirm`, { version: nov.version });
  assert.equal(refused.status, 400);
  assert.equal(database.dump("salaryTerms")["EMP900_2026-11"].status, "candidate");
});

test("a withdrawn term needs a reason, is kept, and leaves the month open for a new term", async () => {
  const nov = await addTerm(novTerm);
  assert.equal((await call("POST", `/salary/terms/${nov.id}/withdraw`, { version: nov.version, reason: "short" })).status, 400);
  const withdrawn = await call("POST", `/salary/terms/${nov.id}/withdraw`, { version: nov.version, reason: "Entered in error, HR decided otherwise" });
  assert.equal(withdrawn.status, 200);
  assert.equal(withdrawn.json.data.status, "withdrawn");
  assert.equal((await resolve("2026-11")).status, "missing");
  const again = await addTerm({ ...novTerm, amount: 28000 });
  assert.equal(again.amount, 28000);
  const stored = database.dump("salaryTerms")["EMP900_2026-11"];
  assert.equal(stored.earlierVersions.length, 1);
  assert.equal(stored.earlierVersions[0].status, "withdrawn");
  assert.equal(stored.earlierVersions[0].amount, 30000);
});

test("a salary that payroll has already paid cannot be withdrawn", async () => {
  const nov = await addTerm(novTerm);
  await confirmTerm(nov);
  database.put("payrollRecords", "EMP900_2026-11", { employeeId: "EMP900", period: "2026-11", paymentStatus: "Paid" });
  const confirmed = (await call("GET", "/salary/employees/EMP900")).json.data.terms[0];
  const refused = await call("POST", `/salary/terms/${nov.id}/withdraw`, { version: confirmed.version, reason: "Wanted to change it later" });
  assert.equal(refused.status, 409);
  assert.match(refused.json.message, /already been paid/);
  assert.equal(database.dump("salaryTerms")["EMP900_2026-11"].status, "confirmed");
  assert.equal(database.dump("payrollRecords")["EMP900_2026-11"].paymentStatus, "Paid", "the payroll record is untouched");
});

test("contract comparison: matching amount and currency is a match; none saved is not a discrepancy", async () => {
  const dec = await addTerm(decTerm);
  assert.equal((await call("GET", "/salary/employees/EMP900")).json.data.terms[0].contractCheck.outcome, "no_contract");
  database.put("employmentContracts", "c1", contractRecord());
  const check = (await call("GET", "/salary/employees/EMP900")).json.data.terms[0].contractCheck;
  assert.equal(check.outcome, "match");
  assert.equal(check.contracts[0].amount, 40000);
  assert.equal((await confirmTerm(dec)).status, 200);
});

test("a contract that disagrees is shown and the salary is NOT confirmed without a written acknowledgement", async () => {
  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "30,000.00" }));
  const dec = await addTerm(decTerm);
  const refused = await confirmTerm(dec);
  assert.equal(refused.status, 409);
  assert.equal(refused.json.code, "CONTRACT_CONFIRMATION_REQUIRED");
  assert.equal(refused.json.contractCheck.outcome, "discrepancy");
  assert.deepEqual([refused.json.contractCheck.termAmount, refused.json.contractCheck.contracts[0].amount], [40000, 30000]);
  const noNote = await confirmTerm(dec, { acknowledgeContractDifference: true, note: "ok" });
  assert.equal(noNote.status, 409);
  const noTick = await confirmTerm(dec, { note: "Offer letter signed later than the contract" });
  assert.equal(noTick.status, 409);
  assert.equal(database.dump("salaryTerms")["EMP900_2026-12"].status, "candidate");
  assert.equal((await resolve("2026-12")).amount, null, "still nothing selected");

  const accepted = await confirmTerm(dec, { acknowledgeContractDifference: true, note: "Offer letter signed 15 Dec supersedes the contract" });
  assert.equal(accepted.status, 200);
  const stored = database.dump("salaryTerms")["EMP900_2026-12"];
  assert.equal(stored.contractCheckAtConfirmation.outcome, "discrepancy");
  assert.equal(stored.contractCheckAtConfirmation.acknowledged, true);
  assert.equal(stored.confirmedBy, "Test HR");
  assert.match(stored.confirmationNote, /supersedes/);
  assert.equal((await resolve("2026-12")).status, "confirmed");
});

test("the contract is never changed, and an unreadable contract salary also needs acknowledgement", async () => {
  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "" }));
  const before = JSON.stringify(database.dump("employmentContracts"));
  const dec = await addTerm(decTerm);
  assert.equal((await call("GET", "/salary/employees/EMP900")).json.data.terms[0].contractCheck.outcome, "unreadable");
  assert.equal((await confirmTerm(dec)).status, 409);
  assert.equal((await confirmTerm(dec, { acknowledgeContractDifference: true, note: "Contract left blank on purpose" })).status, 200);
  assert.equal(JSON.stringify(database.dump("employmentContracts")), before);
});

test("a different currency counts as a discrepancy even with the same number", () => {
  const term = { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR" };
  const contract = { contractId: "c", contractVersion: 1, startDate: "2026-11-05", endDate: "", amountText: "40,000.00", amount: 40000, currency: "USD", updatedAt: "" };
  assert.equal(compareWithContracts(term, [contract]).outcome, "discrepancy");
  assert.equal(compareWithContracts(term, [{ ...contract, currency: "" }]).outcome, "discrepancy");
});

test("only contracts covering the term's month are compared", () => {
  const term = { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR" };
  const base = { contractVersion: 1, amountText: "1", amount: 1, currency: "LKR", updatedAt: "" };
  assert.equal(compareWithContracts(term, [{ ...base, contractId: "old", startDate: "2025-01-01", endDate: "2026-11-30" }]).outcome, "no_contract");
  assert.equal(compareWithContracts(term, [{ ...base, contractId: "future", startDate: "2027-01-01", endDate: "" }]).outcome, "no_contract");
  assert.equal(compareWithContracts(term, [{ ...base, contractId: "open", startDate: "2026-12-31", endDate: "" }]).outcome, "discrepancy");
});

test("changing the contract after HR confirmed re-opens the question instead of silently keeping the salary", async () => {
  database.put("employmentContracts", "c1", contractRecord());
  const dec = await addTerm(decTerm);
  await confirmTerm(dec);
  assert.equal((await resolve("2026-12")).status, "confirmed");
  // Someone edits the saved contract afterwards.
  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "45,000.00" }, 2));
  const answer = await resolve("2026-12");
  assert.equal(answer.status, "discrepancy");
  assert.equal(answer.amount, null);
  assert.equal(answer.contractCheck.contracts[0].amount, 45000);
  // A harmless edit that keeps the same figures does not raise it.
  database.put("employmentContracts", "c1", contractRecord({}, 3));
  assert.equal((await resolve("2026-12")).status, "confirmed");
});

test("a contract added after confirmation that disagrees is also raised; one that agrees is not", async () => {
  const dec = await addTerm(decTerm);
  await confirmTerm(dec);
  database.put("employmentContracts", "late", contractRecord({ salaryAmount: "40,000.00" }));
  assert.equal((await resolve("2026-12")).status, "confirmed");
  database.put("employmentContracts", "late2", { ...contractRecord({ salaryAmount: "35,000" }), partyId: "EMP900" });
  assert.equal((await resolve("2026-12")).status, "discrepancy");
});

test("another employee's contract and terms are never mixed in", async () => {
  database.put("employmentContracts", "other", { ...contractRecord({ salaryAmount: "1,000" }), partyId: "EMP901" });
  const dec = await addTerm(decTerm);
  assert.equal((await confirmTerm(dec)).status, 200);
  assert.equal((await resolve("2026-12", "EMP901")).status, "missing");
});

test("unknown employee, bad month and bad ids are rejected", async () => {
  assert.equal((await call("POST", "/salary/employees/NOPE", novTerm)).status, 404);
  assert.equal((await call("GET", "/salary/employees/EMP900/resolve?month=2026-1")).status, 400);
  assert.equal((await call("GET", "/salary/employees/EMP900/resolve")).status, 400);
  assert.equal((await call("PUT", "/salary/terms/NOPE", { ...novTerm, version: 1 })).status, 404);
  assert.equal((await call("POST", "/salary/terms/bad%20id/confirm", { finalized: true })).status, 404);
});

test("every change is written to the salary audit log with who did it, and no contract text", async () => {
  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "30,000" }));
  const dec = await addTerm(decTerm);
  await confirmTerm(dec, { acknowledgeContractDifference: true, note: "Offer letter is the later document" });
  const edit = (await call("GET", "/salary/employees/EMP900")).json.data.terms[0];
  await call("POST", `/salary/terms/${dec.id}/withdraw`, { version: edit.version, reason: "Replaced by corrected letter" });
  const entries = Object.values(database.dump("salaryAuditLog"));
  assert.deepEqual(entries.map((entry) => entry.action), ["salary.candidate.created", "salary.confirmed", "salary.withdrawn"]);
  assert.ok(entries.every((entry) => entry.by === "Test HR" && entry.at));
  assert.equal(entries[1].contractOutcome, "discrepancy");
  assert.equal(JSON.stringify(entries).includes("Nila Fictional"), false);
});

test("only HR may use the salary routes", async () => {
  role = "Employee";
  assert.equal((await call("GET", "/salary/employees/EMP900")).status, 403);
  assert.equal((await call("POST", "/salary/employees/EMP900", novTerm)).status, 403);
  role = "Finance";
  assert.equal((await call("GET", "/salary/employees/EMP900")).status, 403);
  assert.deepEqual(database.dump("salaryTerms"), {});
});

// ---- Re-confirmation after a contract change, the HR acknowledgement marker, the warning, history ----

const reconfirmTerm = (term, extra = {}) => call("POST", `/salary/terms/${term.id}/reconfirm`, { version: term.version, ...extra });
const listTerms = async () => (await call("GET", "/salary/employees/EMP900")).json.data;
const decEntry = async () => (await listTerms()).terms.find((term) => term.effectiveFromMonth === "2026-12");
const NOTE = "Offer letter of 15 Dec is the signed figure; the contract edit was a typing mistake";

const confirmedDecember = async () => {
  database.put("employmentContracts", "c1", contractRecord());
  const dec = await addTerm(decTerm);
  assert.equal((await confirmTerm(dec)).status, 200);
  return decEntry();
};

test("a contract change after confirmation shows a warning with what changed, and selects no salary", async () => {
  await confirmedDecember();
  assert.equal((await decEntry()).standing.state, "confirmed");
  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "45,000.00" }, 2));
  const term = await decEntry();
  assert.equal(term.status, "confirmed");
  assert.equal(term.standing.state, "disputed");
  assert.equal(term.standing.reason, "contract_changed");
  assert.deepEqual(term.standing.changes, [{ contractId: "c1", kind: "edited", before: { amountText: "40,000.00", currency: "LKR" }, after: { amountText: "45,000.00", currency: "LKR" } }]);
  assert.equal(term.standing.confirmedAgainst[0].amountText, "40,000.00");
  const answer = await resolve("2026-12");
  assert.equal(answer.status, "discrepancy");
  assert.equal(answer.amount, null);
  assert.equal(answer.disputeReason, "contract_changed");
  assert.match(answer.message, /changed after HR confirmed/);
  assert.equal(answer.contractChanges[0].kind, "edited");
});

test("HR can confirm again after the contract changed, without withdrawing or recreating the salary", async () => {
  await confirmedDecember();
  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "45,000.00" }, 2));
  const disputed = await decEntry();
  const before = database.dump("salaryTerms")["EMP900_2026-12"];

  const noTick = await reconfirmTerm(disputed, { note: NOTE });
  assert.equal(noTick.status, 409);
  assert.equal(noTick.json.code, "CONTRACT_RECONFIRMATION_REQUIRED");
  assert.equal(noTick.json.contractCheck.contracts[0].amount, 45000);
  assert.equal((await reconfirmTerm(disputed, { acknowledgeContractDifference: true, note: "ok" })).status, 409);
  assert.equal((await reconfirmTerm(disputed, { acknowledgeContractDifference: true, note: "   short   " })).status, 409);
  assert.deepEqual(database.dump("salaryTerms")["EMP900_2026-12"], before, "refused attempts change nothing");
  assert.equal((await resolve("2026-12")).status, "discrepancy");

  const done = await reconfirmTerm(disputed, { acknowledgeContractDifference: true, note: NOTE });
  assert.equal(done.status, 200, JSON.stringify(done.json));
  const after = database.dump("salaryTerms")["EMP900_2026-12"];
  // Same record: never withdrawn, nothing re-created, figures and the original confirmation untouched.
  assert.deepEqual([after.status, after.amount, after.currency, after.effectiveFromMonth, after.confirmedAt, after.confirmedBy, after.earlierVersions], ["confirmed", 40000, "LKR", "2026-12", before.confirmedAt, before.confirmedBy, []]);
  assert.equal(after.version, before.version + 1);
  assert.equal(after.withdrawnAt, undefined);
  assert.equal(after.acknowledgementKind, "reconfirmation");
  assert.equal(after.acknowledgementNote, NOTE);
  assert.equal(after.contractCheckAtConfirmation.contracts[0].amountText, "45,000.00");
  const answer = await resolve("2026-12");
  assert.deepEqual([answer.status, answer.amount, answer.currency], ["confirmed", 40000, "LKR"]);
  assert.equal((await decEntry()).standing.state, "confirmed");
  // The contract itself is never touched.
  assert.equal(database.dump("employmentContracts").c1.contract.salaryAmount, "45,000.00");
});

test("the HR acknowledgement marker carries the note, who and when, and keeps earlier acknowledgements", async () => {
  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "30,000" }));
  const dec = await addTerm(decTerm);
  assert.equal((await confirmTerm(dec, { acknowledgeContractDifference: true, note: "Offer letter is the later document" })).status, 200);
  let term = await decEntry();
  assert.deepEqual([term.acknowledgement.acknowledged, term.acknowledgement.kind, term.acknowledgement.by, term.acknowledgement.note, term.acknowledgement.contractOutcome],
    [true, "confirmation", "Test HR", "Offer letter is the later document", "discrepancy"]);
  assert.ok(term.acknowledgement.at);
  assert.equal(term.acknowledgement.contracts[0].amountText, "30,000");
  assert.deepEqual(term.acknowledgement.earlier, []);

  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "35,000" }, 2));
  assert.equal((await reconfirmTerm(term, { acknowledgeContractDifference: true, note: "Second contract edit reviewed, letter still governs" })).status, 200);
  term = await decEntry();
  assert.deepEqual([term.acknowledgement.kind, term.acknowledgement.note, term.standing.state], ["reconfirmation", "Second contract edit reviewed, letter still governs", "confirmed"]);
  assert.equal(term.acknowledgement.earlier.length, 1);
  assert.deepEqual([term.acknowledgement.earlier[0].kind, term.acknowledgement.earlier[0].note, term.acknowledgement.earlier[0].contracts[0].amountText], ["confirmation", "Offer letter is the later document", "30,000"]);

  // A third change is disputed again and can be confirmed again; both earlier entries are kept.
  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "36,000" }, 3));
  assert.equal((await decEntry()).standing.state, "disputed");
  assert.equal((await reconfirmTerm(term = await decEntry(), { acknowledgeContractDifference: true, note: "Third contract edit reviewed as well" })).status, 200);
  assert.equal((await decEntry()).acknowledgement.earlier.length, 2);
});

test("a salary with no contract difference shows no acknowledgement", async () => {
  const term = await confirmedDecember();
  assert.deepEqual([term.acknowledgement.required, term.acknowledgement.acknowledged, term.acknowledgement.by, term.acknowledgement.note], [false, false, "", ""]);
  assert.equal(acknowledgementOf({ status: "candidate" }), null);
});

test("re-confirmation is refused when there is nothing to confirm, for the wrong status, or for a stale version", async () => {
  const term = await confirmedDecember();
  const nothing = await reconfirmTerm(term, { acknowledgeContractDifference: true, note: NOTE });
  assert.equal(nothing.status, 409);
  assert.equal(nothing.json.code, "NOTHING_TO_RECONFIRM");
  // A contract that changes and then agrees again is no longer disputed.
  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "45,000.00" }, 2));
  database.put("employmentContracts", "c1", contractRecord({}, 3));
  assert.equal((await resolve("2026-12")).status, "confirmed");
  assert.equal((await reconfirmTerm(await decEntry(), { acknowledgeContractDifference: true, note: NOTE })).json.code, "NOTHING_TO_RECONFIRM");

  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "45,000.00" }, 4));
  const stale = await decEntry();
  assert.equal((await call("POST", `/salary/terms/${stale.id}/reconfirm`, { version: stale.version - 1, acknowledgeContractDifference: true, note: NOTE })).status, 409);
  assert.equal((await resolve("2026-12")).status, "discrepancy");

  const nov = await addTerm(novTerm);
  const candidate = await reconfirmTerm(nov, { acknowledgeContractDifference: true, note: NOTE });
  assert.equal(candidate.status, 409);
  assert.match(candidate.json.message, /Only a confirmed salary/);
  assert.equal((await call("POST", "/salary/terms/NOPE/reconfirm", { version: 1 })).status, 404);
  assert.equal((await call("POST", "/salary/terms/bad%20id/reconfirm", { version: 1 })).status, 404);
  const entries = Object.values(database.dump("salaryAuditLog")).map((entry) => entry.action);
  assert.equal(entries.includes("salary.reconfirmed"), false, "no refused attempt is logged as a re-confirmation");
});

test("a withdrawn salary cannot be confirmed again", async () => {
  const term = await confirmedDecember();
  const withdrawn = await call("POST", `/salary/terms/${term.id}/withdraw`, { version: term.version, reason: "Replaced by a corrected letter" });
  assert.equal(withdrawn.status, 200);
  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "45,000.00" }, 2));
  const refused = await reconfirmTerm(withdrawn.json.data, { acknowledgeContractDifference: true, note: NOTE });
  assert.equal(refused.status, 409);
});

test("re-confirming leaves paid payroll and the contract alone and is allowed after payment", async () => {
  const term = await confirmedDecember();
  database.put("payrollRecords", "EMP900_2026-12", { employeeId: "EMP900", period: "2026-12", paymentStatus: "Paid", total: 1 });
  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "45,000.00" }, 2));
  const payroll = JSON.stringify(database.dump("payrollRecords"));
  const contracts = JSON.stringify(database.dump("employmentContracts"));
  assert.equal((await reconfirmTerm(await decEntry(), { acknowledgeContractDifference: true, note: NOTE })).status, 200);
  assert.equal(JSON.stringify(database.dump("payrollRecords")), payroll);
  assert.equal(JSON.stringify(database.dump("employmentContracts")), contracts);
  assert.equal(term.id, (await decEntry()).id);
});

test("the audit history records created, confirmed and re-confirmed with who, when, note and what changed", async () => {
  await confirmedDecember();
  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "45,000.00" }, 2));
  assert.equal((await reconfirmTerm(await decEntry(), { acknowledgeContractDifference: true, note: NOTE })).status, 200);
  const entries = Object.values(database.dump("salaryAuditLog"));
  assert.deepEqual(entries.map((entry) => entry.action), ["salary.candidate.created", "salary.confirmed", "salary.reconfirmed"]);
  const entry = entries[2];
  assert.deepEqual([entry.by, entry.employeeId, entry.termId, entry.effectiveFromMonth, entry.amount, entry.currency], ["Test HR", "EMP900", "EMP900_2026-12", "2026-12", 40000, "LKR"]);
  assert.deepEqual([entry.previousOutcome, entry.contractOutcome, entry.reason, entry.note], ["match", "discrepancy", "contract_changed", NOTE]);
  assert.deepEqual(entry.changedContracts, [{ contractId: "c1", kind: "edited" }]);
  assert.ok(entry.at);
  assert.equal(JSON.stringify(entries).includes("Nila Fictional"), false, "no contract text in the audit log");
  // The same history is returned with the employee's salary view, oldest first, for that employee only.
  database.put("employees", "EMP901", { name: "Other Fictional", role: "Employee" });
  assert.deepEqual((await listTerms()).history.map((item) => item.action), ["salary.candidate.created", "salary.confirmed", "salary.reconfirmed"]);
  assert.deepEqual((await call("GET", "/salary/employees/EMP901")).json.data.history, []);
});

test("only HR with the payroll permission can re-confirm; nothing changes and nothing is logged when refused", async () => {
  await confirmedDecember();
  database.put("employmentContracts", "c1", contractRecord({ salaryAmount: "45,000.00" }, 2));
  const term = await decEntry();
  const snapshot = JSON.stringify(database.dump("salaryTerms"));
  const logged = Object.keys(database.dump("salaryAuditLog")).length;
  const body = { acknowledgeContractDifference: true, note: NOTE };
  for (const [who, extra] of [["Employee", undefined], ["Finance", undefined], ["HR", ["attendance"]], ["HR", []]]) {
    role = who; permissions = extra;
    const refused = await reconfirmTerm(term, body);
    assert.equal(refused.status, 403, `${who} ${JSON.stringify(extra)}`);
    assert.equal((await call("GET", "/salary/employees/EMP900")).status, 403);
  }
  assert.equal(JSON.stringify(database.dump("salaryTerms")), snapshot);
  assert.equal(Object.keys(database.dump("salaryAuditLog")).length, logged);
  role = "HR"; permissions = ["payroll"];
  assert.equal((await reconfirmTerm(term, body)).status, 200);
});

test("standingOf reports added, removed and edited contracts since confirmation", () => {
  const term = { status: "confirmed", effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR",
    contractCheckAtConfirmation: { outcome: "match", acknowledged: false, contracts: [{ contractId: "a", contractVersion: 1, amountText: "40,000", currency: "LKR", result: "match" }] } };
  const base = { startDate: "2026-11-05", endDate: "", updatedAt: "" };
  const a = { ...base, contractId: "a", contractVersion: 1, amountText: "40,000", amount: 40000, currency: "LKR" };
  assert.equal(standingOf(term, [a]).state, "confirmed");
  const added = standingOf(term, [a, { ...base, contractId: "b", contractVersion: 1, amountText: "50,000", amount: 50000, currency: "LKR" }]);
  assert.deepEqual([added.state, added.changes.map((change) => [change.contractId, change.kind])], ["disputed", [["b", "added"]]]);
  const removed = standingOf(term, []);
  assert.deepEqual([removed.state, removed.changes.map((change) => change.kind)], ["confirmed", ["removed"]]);
  const unreadable = standingOf(term, [{ ...a, contractVersion: 2, amountText: "", amount: null }]);
  assert.deepEqual([unreadable.state, unreadable.reason], ["disputed", "contract_changed"]);
  assert.equal(standingOf({ status: "candidate" }, []), null);
});
