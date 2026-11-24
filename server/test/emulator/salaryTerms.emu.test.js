// Salary terms against the Firebase EMULATORS (real Firestore transactions, which refuse values the
// in-memory test database accepts, such as undefined fields). Project "demo-hrms-test". Fictional
// data only. Not the real project: the candidate figures are test data and are applied nowhere else.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EMULATOR_PROJECT, assertEmulatorOnly, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { createSalaryTermService } = await import("../../services/salaryTermService.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const service = createSalaryTermService({
  database: { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) },
});
const HR = { id: "HR1", name: "Hana Admin" };
const letter = { type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-2026-001", issueDate: "2026-11-05", documentDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "" };
const term = (month, amount) => ({ effectiveFromMonth: month, amount, currency: "LKR", inclusiveOfAllowances: true, source: letter });
const stored = async (collection) => Object.fromEntries((await firestore.collection(collection).get()).docs.map((doc) => [doc.id, doc.data()]));

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("employees").doc("EX1").set({ name: "Quin Clean", email: "quin@example.test", status: "Active" });
});

test("[emulator] candidate, confirm and resolve by effective month, with audit entries", async () => {
  const nov = await service.create("EX1", term("2026-11", 30000), HR);
  const dec = await service.create("EX1", term("2026-12", "40,000.00"), HR);
  assert.equal((await service.resolve("EX1", "2026-12")).status, "pending_confirmation");
  await service.confirm(nov.id, { version: nov.version, finalized: true }, HR);
  await service.confirm(dec.id, { version: dec.version, finalized: true }, HR);
  assert.deepEqual([(await service.resolve("EX1", "2026-11")).amount, (await service.resolve("EX1", "2026-12")).amount, (await service.resolve("EX1", "2027-03")).amount], [30000, 40000, 40000]);
  assert.equal((await service.resolve("EX1", "2026-10")).status, "missing");
  const audit = Object.values(await stored("salaryAuditLog")).map((entry) => entry.action).sort();
  assert.deepEqual(audit, ["salary.candidate.created", "salary.candidate.created", "salary.confirmed", "salary.confirmed"]);
  const record = (await stored("salaryTerms"))["EX1_2026-12"];
  assert.equal(record.status, "confirmed");
  assert.equal(record.contractCheckAtConfirmation.outcome, "no_contract");
});

test("[emulator] a disagreeing contract blocks confirmation until HR acknowledges it, and the contract is left alone", async () => {
  const contract = { partyType: "employee", partyId: "EX1", version: 1, updatedAt: "2026-12-01T00:00:00.000Z", contract: { fullName: "Quin Clean", startDate: "2026-11-05", endDate: "", salaryAmount: "30,000.00", currency: "LKR" } };
  await firestore.collection("employmentContracts").doc("c1").set(contract);
  const dec = await service.create("EX1", term("2026-12", 40000), HR);
  await assert.rejects(() => service.confirm(dec.id, { version: dec.version, finalized: true }, HR), (error) => error.statusCode === 409 && error.code === "CONTRACT_CONFIRMATION_REQUIRED" && error.contractCheck.outcome === "discrepancy");
  assert.equal((await stored("salaryTerms"))["EX1_2026-12"].status, "candidate");
  await service.confirm(dec.id, { version: dec.version, finalized: true, acknowledgeContractDifference: true, note: "Offer letter is the later signed document" }, HR);
  assert.equal((await service.resolve("EX1", "2026-12")).status, "confirmed");
  assert.deepEqual((await stored("employmentContracts")).c1, contract);
  await firestore.collection("employmentContracts").doc("c1").set({ ...contract, version: 2, contract: { ...contract.contract, salaryAmount: "45,000" } });
  assert.equal((await service.resolve("EX1", "2026-12")).status, "discrepancy");
});

test("[emulator] edit, withdraw and re-enter the same month keeps the withdrawn version", async () => {
  const nov = await service.create("EX1", term("2026-11", 30000), HR);
  const edited = await service.update(nov.id, { ...term("2026-11", 31000), version: nov.version }, HR);
  const withdrawn = await service.withdraw(nov.id, { version: edited.version, reason: "Entered in error, HR decided otherwise" }, HR);
  assert.equal(withdrawn.status, "withdrawn");
  const again = await service.create("EX1", term("2026-11", 28000), HR);
  assert.equal(again.earlierVersions.length, 1);
  const record = (await stored("salaryTerms"))["EX1_2026-11"];
  assert.deepEqual([record.amount, record.status, record.earlierVersions[0].amount, record.earlierVersions[0].status], [28000, "candidate", 31000, "withdrawn"]);
});

test("[emulator] a paid payroll record blocks withdrawal and is not touched", async () => {
  const nov = await service.create("EX1", term("2026-11", 30000), HR);
  const confirmed = await service.confirm(nov.id, { version: nov.version, finalized: true }, HR);
  await firestore.collection("payrollRecords").doc("EX1_2026-11").set({ employeeId: "EX1", period: "2026-11", paymentStatus: "Paid" });
  await assert.rejects(() => service.withdraw(nov.id, { version: confirmed.version, reason: "Trying to change a paid month" }, HR), (error) => error.statusCode === 409);
  assert.deepEqual((await stored("payrollRecords"))["EX1_2026-11"], { employeeId: "EX1", period: "2026-11", paymentStatus: "Paid" });
});

test("[emulator] a contract change after confirmation is shown as disputed and can be confirmed again, with audit entries", async () => {
  const contract = { partyType: "employee", partyId: "EX1", version: 1, updatedAt: "2026-12-01T00:00:00.000Z", contract: { fullName: "Quin Clean", startDate: "2026-11-05", endDate: "", salaryAmount: "40,000.00", currency: "LKR" } };
  await firestore.collection("employmentContracts").doc("c1").set(contract);
  const dec = await service.create("EX1", term("2026-12", 40000), HR);
  const confirmed = await service.confirm(dec.id, { version: dec.version, finalized: true }, HR);
  assert.equal((await service.resolve("EX1", "2026-12")).status, "confirmed");
  await firestore.collection("employmentContracts").doc("c1").set({ ...contract, version: 2, contract: { ...contract.contract, salaryAmount: "45,000" } });
  const warned = (await service.listForEmployee("EX1")).terms[0];
  assert.deepEqual([warned.status, warned.standing.state, warned.standing.changes[0].kind], ["confirmed", "disputed", "edited"]);
  await assert.rejects(() => service.reconfirm(dec.id, { version: confirmed.version }, HR), (error) => error.statusCode === 409 && error.code === "CONTRACT_RECONFIRMATION_REQUIRED");
  await service.reconfirm(dec.id, { version: confirmed.version, acknowledgeContractDifference: true, note: "The letter is the signed figure; contract edit reviewed" }, HR);
  const answer = await service.resolve("EX1", "2026-12");
  assert.deepEqual([answer.status, answer.amount], ["confirmed", 40000]);
  const record = (await stored("salaryTerms"))["EX1_2026-12"];
  assert.deepEqual([record.status, record.acknowledgementKind, record.earlierVersions.length], ["confirmed", "reconfirmation", 0]);
  const actions = Object.values(await stored("salaryAuditLog")).map((entry) => entry.action).sort();
  assert.deepEqual(actions, ["salary.candidate.created", "salary.confirmed", "salary.reconfirmed"]);
  assert.equal((await service.listForEmployee("EX1")).history.length, 3);
  assert.equal((await stored("employmentContracts")).c1.contract.salaryAmount, "45,000");
});

test("[emulator] the strict payroll check reads real documents: Reading 1, mid-month, and no writes", async () => {
  const nov = await service.create("EX1", term("2026-11", 30000), HR);
  await service.confirm(nov.id, { version: nov.version, finalized: true }, HR);
  const dec = await service.create("EX1", { ...term("2026-12", 40000), source: { ...letter, effectiveDate: "2026-12-15" } }, HR);
  const confirmedDec = await service.confirm(dec.id, { version: dec.version, finalized: true }, HR);
  const codesFor = async (month) => (await service.payrollEligibility("EX1", month)).blockers.map((blocker) => blocker.code);
  assert.deepEqual(await codesFor("2026-11"), []);
  assert.deepEqual(await codesFor("2026-12"), ["SALARY_CHANGE_MID_MONTH"]);
  assert.deepEqual(await codesFor("2027-01"), []);
  await service.withdraw(dec.id, { version: confirmedDec.version, reason: "Entered against the wrong letter" }, HR);
  assert.deepEqual(await codesFor("2027-01"), ["SALARY_WITHDRAWN"]);
  const before = JSON.stringify([await stored("salaryTerms"), await stored("salaryAuditLog")]);
  for (const month of ["2026-11", "2026-12", "2027-01"]) await service.payrollEligibility("EX1", month);
  assert.equal(JSON.stringify([await stored("salaryTerms"), await stored("salaryAuditLog")]), before);
});

test("[emulator] concurrent confirm and withdraw: the version check lets exactly one win, and the audit matches the winner", async () => {
  const nov = await service.create("EX1", term("2026-11", 30000), HR);
  const results = await Promise.allSettled([
    service.confirm(nov.id, { version: nov.version, finalized: true }, HR),
    service.withdraw(nov.id, { version: nov.version, reason: "Withdrawn at the same moment as the confirmation" }, HR),
  ]);
  const won = results.filter((result) => result.status === "fulfilled");
  assert.equal(won.length, 1, JSON.stringify(results.map((r) => r.status)));
  const rejected = results.find((result) => result.status === "rejected");
  assert.equal(rejected.reason.statusCode, 409);
  const record = (await stored("salaryTerms"))["EX1_2026-11"];
  const actions = Object.values(await stored("salaryAuditLog")).map((entry) => entry.action).sort();
  assert.deepEqual(actions, ["salary.candidate.created", record.status === "confirmed" ? "salary.confirmed" : "salary.withdrawn"].sort());
});

test("[emulator] the audit entry is written in the same transaction: a refused write leaves no entry, and each change has one", async () => {
  const nov = await service.create("EX1", term("2026-11", 30000), HR);
  await assert.rejects(() => service.update(nov.id, { ...term("2026-11", 31000), version: nov.version + 5 }, HR), (error) => error.statusCode === 409);
  assert.equal(Object.keys(await stored("salaryAuditLog")).length, 1, "the refused edit wrote no audit entry");
  await service.update(nov.id, { ...term("2026-11", 31000), version: nov.version }, HR);
  const entries = Object.values(await stored("salaryAuditLog")).sort((a, b) => a.at.localeCompare(b.at));
  assert.deepEqual(entries.map((entry) => [entry.action, entry.previousStatus, entry.newStatus, entry.version, entry.sourceReference, entry.by]), [
    ["salary.candidate.created", null, "candidate", 1, "OL-2026-001", "Hana Admin"],
    ["salary.candidate.edited", "candidate", "candidate", 2, "OL-2026-001", "Hana Admin"],
  ]);
});

// ---- 3A.3.2: the register and the structured resolution against real Firestore transactions ----
const { createSalaryDocumentService } = await import("../../services/salaryDocumentService.js");
const register = createSalaryDocumentService({ database: { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) } });
const contractRecord = (amount, version = 1) => ({ partyType: "employee", partyId: "EX1", version, updatedAt: "2026-12-01T00:00:00.000Z", contract: { fullName: "Quin Clean", startDate: "2026-11-05", endDate: "", salaryAmount: amount, currency: "LKR" } });
const pickContract = (version) => ({ version, determiningDocument: { type: "employmentContract", contractId: "c1", reference: "EC-2026-04", documentDate: "2026-12-01" }, reason: "The employment contract is the later signed document" });
const entry = (over = {}) => ({ type: "employmentContract", reference: "EC-2026-04", issueDate: "2026-12-01", effectiveDate: "2026-12-01", signedStatus: "signed", signedOn: "2026-12-02", validity: "valid", identityConfirmed: true, relationship: { kind: "standalone" }, salaryLines: [{ fromMonth: "2026-12", amount: 45000, currency: "LKR", allInclusive: "yes" }], ...over });

test("[emulator] a resolution reads the contract inside the transaction, is saved with the audit entry, and a later contract edit makes it stale", async () => {
  await firestore.collection("employmentContracts").doc("c1").set(contractRecord("45,000.00"));
  const dec = await service.create("EX1", term("2026-12", 40000), HR);
  const confirmed = await service.confirm(dec.id, { version: dec.version, finalized: true, acknowledgeContractDifference: true, note: "Offer letter is the later signed document" }, HR);
  assert.deepEqual((await service.payrollEligibility("EX1", "2026-12")).blockers.map((blocker) => blocker.code), ["SALARY_DISCREPANCY_UNRESOLVED"]);
  const resolved = await service.resolveDiscrepancy(dec.id, pickContract(confirmed.version), HR);
  assert.deepEqual([resolved.discrepancyResolution.authoritativeAmount, resolved.discrepancyResolution.consistent], [45000, false]);
  assert.deepEqual((await service.payrollEligibility("EX1", "2026-12")).blockers.map((blocker) => blocker.code), ["SALARY_TERM_AMOUNT_MISMATCH"]);
  const actions = Object.values(await stored("salaryAuditLog")).map((item) => item.action).sort();
  assert.deepEqual(actions, ["salary.candidate.created", "salary.confirmed", "salary.discrepancy.resolved"]);
  await firestore.collection("employmentContracts").doc("c1").set(contractRecord("47,000.00", 2));
  assert.ok((await service.payrollEligibility("EX1", "2026-12")).blockers.some((blocker) => blocker.code === "SALARY_DISCREPANCY_UNRESOLVED"));
  assert.equal((await stored("employmentContracts")).c1.contract.salaryAmount, "47,000.00", "the contract is only ever read");
});

test("[emulator] concurrent resolution and contract edit: the saved resolution always describes a real state, never a mixture", async () => {
  await firestore.collection("employmentContracts").doc("c1").set(contractRecord("45,000.00"));
  const dec = await service.create("EX1", term("2026-12", 40000), HR);
  const confirmed = await service.confirm(dec.id, { version: dec.version, finalized: true, acknowledgeContractDifference: true, note: "Offer letter is the later signed document" }, HR);
  await Promise.allSettled([
    service.resolveDiscrepancy(dec.id, pickContract(confirmed.version), HR),
    firestore.collection("employmentContracts").doc("c1").set(contractRecord("47,000.00", 2)),
  ]);
  const record = (await stored("salaryTerms"))["EX1_2026-12"];
  const amount = record.discrepancyResolution.authoritativeAmount;
  assert.ok([45000, 47000].includes(amount), `the resolution holds one of the two real states, not a mixture (${amount})`);
  const answer = await service.payrollEligibility("EX1", "2026-12");
  // If the resolution read the old contract it is now stale; if it read the new one it stands. Never a pass on the wrong amount.
  if (amount === 45000) assert.ok(answer.blockers.some((blocker) => blocker.code === "SALARY_DISCREPANCY_UNRESOLVED"));
  else assert.deepEqual(answer.blockers.map((blocker) => blocker.code), ["SALARY_TERM_AMOUNT_MISMATCH"]);
  assert.equal(answer.ok, false);
});

test("[emulator] concurrent resolution and withdrawal: the version check lets exactly one win", async () => {
  await firestore.collection("employmentContracts").doc("c1").set(contractRecord("45,000.00"));
  const dec = await service.create("EX1", term("2026-12", 40000), HR);
  const confirmed = await service.confirm(dec.id, { version: dec.version, finalized: true, acknowledgeContractDifference: true, note: "Offer letter is the later signed document" }, HR);
  const results = await Promise.allSettled([
    service.resolveDiscrepancy(dec.id, pickContract(confirmed.version), HR),
    service.withdraw(dec.id, { version: confirmed.version, reason: "Withdrawn at the same moment as the resolution" }, HR),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1, JSON.stringify(results.map((result) => result.status)));
  assert.equal(results.find((result) => result.status === "rejected").reason.statusCode, 409);
  const record = (await stored("salaryTerms"))["EX1_2026-12"];
  const actions = Object.values(await stored("salaryAuditLog")).map((item) => item.action);
  assert.equal(actions.filter((action) => ["salary.discrepancy.resolved", "salary.withdrawn"].includes(action)).length, 1);
  assert.equal(record.status === "withdrawn", actions.includes("salary.withdrawn"));
});

test("[emulator] register changes and prepare-from-document write real documents and audit entries in one transaction each", async () => {
  await service.confirm((await service.create("EX1", term("2026-12", 40000), HR)).id, { version: 1, finalized: true }, HR);
  const first = await register.create("EX1", entry(), HR);
  const edited = await register.update(first.id, { ...entry({ reference: "EC-2026-04b" }), version: first.version }, HR);
  assert.equal(edited.version, 2);
  assert.equal((await register.applicable("EX1", "2026-12")).outcome, "same_amount");
  await assert.rejects(() => register.update(first.id, { ...entry(), version: 1 }, HR), (error) => error.statusCode === 409);
  assert.deepEqual((await service.payrollEligibility("EX1", "2026-12")).blockers.map((blocker) => blocker.code), ["SALARY_TERM_AMOUNT_MISMATCH"]);
  const prepared = await service.prepareFromDocument({ employeeId: "EX1", month: "2026-12" }, HR).catch((error) => error);
  assert.equal(prepared.statusCode, 409, "a December term already exists for that month, so the existing rule refuses a second one");
  const withdrawn = await register.withdraw(first.id, { version: edited.version, reason: "Entered against the wrong employee" }, HR);
  assert.equal(withdrawn.validity, "withdrawn");
  const actions = Object.values(await stored("salaryAuditLog")).map((item) => item.action).filter((action) => action.startsWith("salaryDocument.")).sort();
  assert.deepEqual(actions, ["salaryDocument.created", "salaryDocument.edited", "salaryDocument.withdrawn"]);
  assert.equal(Object.keys(await stored("salaryDocuments")).length, 1);
});
