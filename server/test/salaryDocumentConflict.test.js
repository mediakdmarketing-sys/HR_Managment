// Phase 3A.3.2: the salary document register, the Salary Document Priority Rule and the structured resolution of
// salary discrepancies. In-memory database; the real-route permission tests are in salaryRouteAccess.test.js.
// Fictional people, documents and figures only.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { applicableDocument, coveringLines, problemsOf, registerStateKey } from "../utils/salaryDocumentPriority.js";
import { cleanDocumentInput, createSalaryDocumentService } from "../services/salaryDocumentService.js";
import { createSalaryTermService } from "../services/salaryTermService.js";
import { createSalaryTermService as createBaselineService } from "./fixtures/salaryTermService.baseline.js";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const HR = { name: "Test HR", role: "HR" };
const line = (fromMonth, amount, over = {}) => ({ fromMonth, amount, currency: "LKR", allInclusive: "yes", ...over });
const entry = (id, over = {}) => ({
  id, employeeId: "EMP900", type: "offerLetter", reference: `REF-${id}`, issueDate: "2026-11-05", effectiveDate: "2026-12-01", signedStatus: "signed", validity: "valid",
  identityConfirmed: { by: "Test HR", at: "2026-12-01T00:00:00.000Z" }, relationship: { kind: "standalone" }, salaryLines: [line("2026-12", 40000)], version: 1, ...over,
});
const regInput = (over = {}) => ({
  type: "offerLetter", reference: "OL-2026-001", issueDate: "2026-11-05", effectiveDate: "2026-12-01", signedStatus: "signed", signedOn: "2026-12-15", validity: "valid",
  identityConfirmed: true, relationship: { kind: "standalone" }, salaryLines: [line("2026-12", 40000)], ...over,
});
const letter = { type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-2026-001", issueDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "" };
const term = (month, amount, over = {}) => ({ effectiveFromMonth: month, amount, currency: "LKR", inclusiveOfAllowances: true, source: letter, ...over });
const contractRecord = (amount, version = 1, over = {}) => ({
  partyType: "employee", partyId: "EMP900", version, updatedAt: "2026-12-01T00:00:00.000Z",
  contract: { fullName: "Nila Fictional", startDate: "2026-11-05", endDate: "", salaryAmount: amount, currency: "LKR", ...over },
});
const NOTE = "The signed Offer Letter is the later document";

let database;
let terms;
let register;
let clock;
const make = () => {
  clock = 0;
  database = createFakeFirestore({ employees: { EMP900: { name: "Nila Fictional" }, EMP901: { name: "Other Fictional" } } });
  const proxy = new Proxy({}, { get: (_, key) => database[key] });
  const now = () => new Date(Date.UTC(2026, 11, 18, 12, 0, clock++)).toISOString();
  terms = createSalaryTermService({ database: proxy, now });
  register = createSalaryDocumentService({ database: proxy, now });
};
beforeEach(make);

const confirmedTerm = async (month, amount, extra = {}) => {
  const created = await terms.create("EMP900", term(month, amount), HR);
  return terms.confirm(created.id, { version: created.version, finalized: true, ...extra }, HR);
};
const check = (month) => terms.payrollEligibility("EMP900", month);
const codes = (result) => result.blockers.map((blocker) => blocker.code);
const dump = (names) => JSON.stringify(names.map((name) => database.dump(name)));
const offerPick = (over = {}) => ({ determiningDocument: { type: "offerLetter", reference: "OL-2026-001", documentDate: "2026-11-05", signedOn: "2026-12-15" }, authoritativeAmount: "40,000.00", authoritativeCurrency: "LKR", reason: NOTE, ...over });
// A confirmed December term of 40,000 whose saved contract says 45,000 (confirmed the old way, with a note).
const disagreeing = async () => {
  database.put("employmentContracts", "c1", contractRecord("45,000.00"));
  return confirmedTerm("2026-12", 40000, { acknowledgeContractDifference: true, note: NOTE });
};

// ---------- the priority rule (pure) ----------
test("example 37: an Offer Letter then a newer Employment Contract: the contract applies from its own month, not before", () => {
  const docs = [
    entry("offer", { type: "offerLetter", issueDate: "2026-11-05", salaryLines: [line("2026-12", 40000)] }),
    entry("contract", { type: "employmentContract", issueDate: "2026-12-01", effectiveDate: "2027-03-01", salaryLines: [line("2027-03", 45000)] }),
  ];
  const january = applicableDocument(docs, "2027-01");
  assert.deepEqual([january.outcome, january.amount, january.document.documentId], ["same_amount", 40000, "offer"], "the contract does not cover January");
  const march = applicableDocument(docs, "2027-03");
  assert.deepEqual([march.outcome, march.amount, march.document.documentId, march.method], ["latest", 45000, "contract", "latestIssued"]);
  assert.equal(applicableDocument(docs, "2026-11").outcome, "none", "before any document");
});

test("example 38: a Contract first and a later Offer Letter: no type outranks another", () => {
  const docs = [
    entry("contract", { type: "employmentContract", issueDate: "2026-10-01", salaryLines: [line("2027-01", 40000)] }),
    entry("offer", { type: "offerLetter", issueDate: "2026-12-01", effectiveDate: "2027-04-01", salaryLines: [line("2027-04", 42000)] }),
  ];
  for (const month of ["2027-01", "2027-02", "2027-03"]) assert.equal(applicableDocument(docs, month).amount, 40000, month);
  const april = applicableDocument(docs, "2027-04");
  assert.deepEqual([april.outcome, april.amount, april.document.type], ["latest", 42000, "offerLetter"]);
  // With the types swapped the later document still wins: the type never decides.
  const swapped = [{ ...docs[0], type: "offerLetter" }, { ...docs[1], type: "employmentContract" }];
  assert.equal(applicableDocument(swapped, "2027-04").document.type, "employmentContract");
});

test("example 39: two valid documents with different amounts and the same issue date are a tie for HR, not broken by effective date or type", () => {
  const docs = [
    entry("a", { type: "offerLetter", issueDate: "2026-12-10", effectiveDate: "2027-01-01", salaryLines: [line("2027-01", 40000)] }),
    entry("b", { type: "employmentContract", issueDate: "2026-12-10", effectiveDate: "2027-01-01", salaryLines: [line("2027-01", 42000)] }),
  ];
  const result = applicableDocument(docs, "2027-01");
  assert.equal(result.outcome, "review");
  assert.deepEqual(result.reasons.map((reason) => reason.code), ["issue_date_tie", "issue_date_tie"]);
  assert.equal(result.amount, undefined, "nothing is chosen");
  docs[1].effectiveDate = "2027-01-15";
  assert.equal(applicableDocument(docs, "2027-01").outcome, "review", "a later effective date does not break the tie");
});

test("example 40: a document with no issue date, or unclear validity, status, identity or relationship, that states a different amount goes to HR", () => {
  const base = [entry("a", { issueDate: "2026-11-05", salaryLines: [line("2026-12", 40000)] })];
  const cases = [
    ["issue_date_unclear", { issueDate: "" }], ["effective_date_unclear", { effectiveDate: "" }], ["validity_unclear", { validity: "unclear" }],
    ["status_unclear", { signedStatus: "unsigned" }], ["status_unclear", { signedStatus: "unclear" }], ["identity_unconfirmed", { identityConfirmed: null }],
    ["relationship_unclear", { relationship: { kind: "unclear" } }],
  ];
  for (const [code, change] of cases) {
    const docs = [...base, entry("b", { issueDate: "2026-12-01", salaryLines: [line("2026-12", 42000)], ...change })];
    const result = applicableDocument(docs, "2026-12");
    assert.equal(result.outcome, "review", code);
    assert.ok(result.reasons.some((reason) => reason.code === code && reason.documentId === "b"), code);
  }
});

test("example 41: a newer document effective mid-month is a part-month change; it never reaches back to earlier months", async () => {
  const docs = [entry("old", { salaryLines: [line("2026-12", 40000)] }), entry("new", { issueDate: "2026-12-12", effectiveDate: "2027-02-15", salaryLines: [line("2027-02", 45000)] })];
  assert.equal(applicableDocument(docs, "2027-01").amount, 40000, "January is unchanged");
  const february = applicableDocument(docs, "2027-02");
  assert.equal(february.amount, 45000);
  assert.equal(february.document.effectiveDate, "2027-02-15");
  await confirmedTerm("2026-12", 40000);
  await register.create("EMP900", regInput({ type: "laterAmendment", reference: "AMD-1", issueDate: "2026-12-10", effectiveDate: "2027-02-15", salaryLines: [line("2027-02", 45000)] }), HR);
  const result = await check("2027-02");
  assert.ok(codes(result).includes("SALARY_CHANGE_MID_MONTH"), JSON.stringify(codes(result)));
  assert.ok(codes(result).includes("SALARY_TERM_AMOUNT_MISMATCH"));
  assert.equal((await check("2027-01")).ok, true, "earlier months keep the term");
});

test("example 42: a newer valid document that states the same amount as the term raises no blocker", async () => {
  await confirmedTerm("2026-12", 40000);
  await register.create("EMP900", regInput({ type: "employmentContract", reference: "EC-9", issueDate: "2026-12-05", effectiveDate: "2027-01-01", salaryLines: [line("2027-01", 40000)] }), HR);
  const result = await check("2027-01");
  assert.equal(result.ok, true);
  assert.equal(result.salary.documentBasis.method, "sameAmount");
});

test("same amount from several documents needs no ordering, even when their metadata is unclear", () => {
  const docs = [entry("a", { issueDate: "" }), entry("b", { issueDate: "", validity: "unclear", signedStatus: "unclear", identityConfirmed: null })];
  const result = applicableDocument(docs, "2026-12");
  assert.deepEqual([result.outcome, result.amount], ["same_amount", 40000]);
});

test("a superseded or withdrawn document is ignored", () => {
  const docs = [entry("a", { validity: "superseded" }), entry("b", { validity: "withdrawn", salaryLines: [line("2026-12", 99999)] }), entry("c", { salaryLines: [line("2026-12", 41000)] })];
  const result = applicableDocument(docs, "2026-12");
  assert.deepEqual([result.outcome, result.amount, result.candidates.length], ["same_amount", 41000, 1]);
  assert.equal(applicableDocument(docs.slice(0, 2), "2026-12").outcome, "none");
});

test("upload date, file name, createdAt and updatedAt never influence the result", () => {
  const docs = [
    entry("a", { issueDate: "2026-11-05", salaryLines: [line("2026-12", 40000)] }),
    entry("b", { issueDate: "2026-12-05", salaryLines: [line("2026-12", 42000)] }),
  ];
  const plain = applicableDocument(docs, "2026-12");
  const poisoned = docs.map((document, index) => ({ ...document, createdAt: index ? "2020-01-01T00:00:00Z" : "2030-01-01T00:00:00Z", updatedAt: index ? "2020-01-01T00:00:00Z" : "2030-01-01T00:00:00Z", uploadedAt: index ? "2020-01-01" : "2030-01-01", fileName: index ? "AAA-first.pdf" : "ZZZ-last.pdf" }));
  const withNoise = applicableDocument(poisoned, "2026-12");
  assert.equal(plain.document.documentId, "b");
  assert.deepEqual([withNoise.outcome, withNoise.document.documentId, withNoise.amount], [plain.outcome, plain.document.documentId, plain.amount]);
  const source = readFileSync(fileURLToPath(new URL("../utils/salaryDocumentPriority.js", import.meta.url)), "utf8").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(source, /createdAt|updatedAt|uploadedAt|fileName|filename/i, "the rule reads none of these fields");
});

test("a line covers a month from its first month to its last (or open-ended); two different amounts in one document is ambiguous", () => {
  const document = entry("a", { salaryLines: [line("2026-11", 30000, { toMonth: "2026-11" }), line("2026-12", 40000)] });
  assert.deepEqual(coveringLines(document, "2026-11").map((item) => item.amount), [30000]);
  assert.deepEqual(coveringLines(document, "2027-06").map((item) => item.amount), [40000]);
  assert.equal(coveringLines(document, "2026-10").length, 0);
  const clash = entry("b", { salaryLines: [line("2026-12", 40000), line("2026-12", 41000)] });
  assert.equal(applicableDocument([clash], "2026-12").outcome, "review");
  assert.deepEqual(problemsOf(entry("c")), []);
});

test("the state key changes when any relevant field of a candidate document changes", () => {
  const docs = [entry("a"), entry("b", { salaryLines: [line("2026-12", 42000)] })];
  const base = registerStateKey(docs, "2026-12");
  for (const change of [{ version: 2 }, { issueDate: "2026-11-06" }, { validity: "unclear" }, { signedStatus: "accepted" }, { identityConfirmed: null }, { relationship: { kind: "amends", documentId: "a" } }, { salaryLines: [line("2026-12", 43000)] }]) {
    assert.notEqual(registerStateKey([docs[0], { ...docs[1], ...change }], "2026-12"), base, JSON.stringify(change));
  }
  assert.notEqual(registerStateKey([docs[0]], "2026-12"), base, "a document removed");
  assert.equal(registerStateKey([docs[1], docs[0]], "2026-12"), base, "order does not matter");
  assert.equal(registerStateKey([docs[0], docs[1], entry("c", { validity: "withdrawn" })], "2026-12"), base, "a withdrawn document is not a candidate");
});

// ---------- the register ----------
test("the register records a document with its identity confirmation and the signing date apart from the issue date", async () => {
  const created = await register.create("EMP900", regInput({ issueDate: "2026-11-05", signedOn: "2026-12-15" }), HR);
  assert.equal(created.version, 1);
  assert.equal(created.issueDate, "2026-11-05");
  assert.equal(created.signedOn, "2026-12-15");
  assert.deepEqual(Object.keys(created.identityConfirmed).sort(), ["at", "by"]);
  assert.equal(created.identityConfirmed.by, "Test HR");
  const listed = await register.list("EMP900", "2026-12");
  assert.equal(listed.documents.length, 1);
  assert.equal(listed.applicable.outcome, "same_amount");
  assert.deepEqual((await register.list("EMP901")).documents, []);
});

test("register validation: type, reference, dates, status, validity, lines and unknown fields", () => {
  const options = { today: "2026-12-18" };
  const bad = (change, pattern) => assert.throws(() => cleanDocumentInput({ ...regInput(), ...change }, options), pattern);
  assert.doesNotThrow(() => cleanDocumentInput(regInput(), options));
  assert.doesNotThrow(() => cleanDocumentInput(regInput({ issueDate: "" }), options), "an unknown issue date is recordable, and goes to HR review");
  bad({ type: "verbal" }, /type of document/);
  bad({ type: "other" }, /Describe what this document is/);
  bad({ reference: "" }, /reference of the document/);
  bad({ issueDate: "05/11/2026" }, /Issue date must be a valid date/);
  bad({ issueDate: "2026-12-19" }, /issue date cannot be in the future/);
  bad({ signedStatus: "maybe" }, /signed, accepted, unsigned or unclear/);
  bad({ signedStatus: "unsigned" }, /cannot have a signed date/);
  bad({ effectiveDate: "2026-12-10", endDate: "2026-12-01" }, /end date cannot be before/);
  bad({ validity: "superseded" }, /Supersede or Withdraw/);
  bad({ relationship: { kind: "supersedes" } }, /Choose the document this one supersedes/);
  bad({ relationship: { kind: "standalone", documentId: "x" } }, /Only a document that supersedes/);
  bad({ relationship: { kind: "rank" } }, /relates to others/);
  bad({ salaryLines: [] }, /at least one salary line/);
  bad({ salaryLines: [line("2026-13", 40000)] }, /first month/);
  bad({ salaryLines: [line("2026-12", 0)] }, /positive amount/);
  bad({ salaryLines: [line("2026-12", 40000, { currency: "rupees" })] }, /3-letter/);
  bad({ salaryLines: [line("2026-12", 40000, { allInclusive: "maybe" })] }, /includes all allowances/);
  bad({ salaryLines: [line("2026-12", 40000), line("2026-12", 41000)] }, /different amounts for the same month/);
  bad({ salaryLines: [line("2027-01", 40000, { toMonth: "2026-12" })] }, /last month/);
  bad({ salaryLines: [{ ...line("2026-12", 40000), extra: 1 }] }, /unknown field/);
  bad({ proratedAmount: 1 }, /Unknown document field/);
  for (const type of ["offerLetter", "employeeAgreement", "employmentAgreement", "employmentContract", "laterAmendment"]) assert.doesNotThrow(() => cleanDocumentInput(regInput({ type }), options), type);
  assert.doesNotThrow(() => cleanDocumentInput(regInput({ type: "other", description: "A salary letter" }), options));
});

test("create, edit, supersede and withdraw each write an audit entry with the previous and new applicable document, identity, time and reason", async () => {
  const contractInput = (amount) => regInput({ type: "employmentContract", reference: "EC-1", issueDate: "2026-12-05", effectiveDate: "2027-01-01", salaryLines: [line("2027-01", amount)] });
  const first = await register.create("EMP900", regInput({ reference: "OL-1" }), HR);
  const second = await register.create("EMP900", contractInput(45000), HR);
  const edited = await register.update(second.id, { ...contractInput(46000), version: second.version }, HR);
  assert.equal(edited.version, 2);
  assert.equal(edited.history[0].action, "edited");
  assert.equal(edited.history[0].previous.salaryLines[0].amount, 45000, "the earlier version is kept");
  const superseded = await register.supersede(first.id, { version: first.version, supersededBy: second.id, reason: "Replaced by the signed contract" }, HR);
  assert.equal(superseded.validity, "superseded");
  const withdrawn = await register.withdraw(second.id, { version: edited.version, reason: "Entered against the wrong employee" }, HR);
  assert.equal(withdrawn.validity, "withdrawn");
  const entries = Object.values(database.dump("salaryAuditLog")).sort((a, b) => a.at.localeCompare(b.at));
  assert.deepEqual(entries.map((item) => item.action), ["salaryDocument.created", "salaryDocument.created", "salaryDocument.edited", "salaryDocument.superseded", "salaryDocument.withdrawn"]);
  for (const item of entries) {
    assert.equal(item.by, "Test HR");
    assert.ok(Date.parse(item.at));
    assert.equal(item.employeeId, "EMP900");
    assert.ok(item.documentId && item.reference && item.impact.length >= 1);
  }
  const january = entries[1].impact.find((item) => item.previous.month === "2027-01");
  assert.equal(january.previous.amount, 40000, "the previously applicable amount");
  assert.equal(january.current.amount, 45000, "the new applicable amount");
  assert.equal(january.current.outcome, "latest");
  assert.equal(entries[3].reason, "Replaced by the signed contract");
  assert.equal(entries[3].supersededBy, second.id);
  assert.equal(entries[4].reason, "Entered against the wrong employee");
  assert.equal(entries[4].newValidity, "withdrawn");
});

test("register changes are version-checked, retiring needs a reason, a retired document cannot be edited, and nothing else changes", async () => {
  const first = await register.create("EMP900", regInput(), HR);
  const other = await register.create("EMP900", regInput({ reference: "OL-2" }), HR);
  await assert.rejects(() => register.update(first.id, { ...regInput(), version: 9 }, HR), (error) => error.statusCode === 409);
  await assert.rejects(() => register.withdraw(first.id, { version: first.version, reason: "short" }, HR), (error) => error.statusCode === 400);
  await assert.rejects(() => register.supersede(first.id, { version: first.version, reason: "Replaced by a newer letter" }, HR), /newer document that supersedes/);
  await assert.rejects(() => register.supersede(first.id, { version: first.version, supersededBy: first.id, reason: "Replaced by a newer letter" }, HR), /cannot supersede itself/);
  await register.withdraw(first.id, { version: first.version, reason: "Entered against the wrong employee" }, HR);
  await assert.rejects(() => register.update(first.id, { ...regInput(), version: 2 }, HR), (error) => error.statusCode === 409 && /withdrawn document cannot be edited/.test(error.message));
  await assert.rejects(() => register.withdraw(first.id, { version: 2, reason: "Withdrawing it a second time" }, HR), /already withdrawn/);
  await assert.rejects(() => register.supersede(other.id, { version: other.version, supersededBy: first.id, reason: "Replaced by a withdrawn one" }, HR), /itself superseded or withdrawn/);
  await assert.rejects(() => register.create("NOBODY", regInput(), HR), /not found/);
  await assert.rejects(() => register.create("EMP900", regInput({ relationship: { kind: "supersedes", documentId: "nope" } }), HR), /related document was not found/);
  await assert.rejects(() => register.create("EMP900", regInput({ contractId: "nope" }), HR), /linked contract was not found/);
  assert.equal(Object.keys(database.dump("salaryTerms")).length, 0);
});

test("the register never edits a Salary Term, a contract or a payroll record", async () => {
  database.put("employmentContracts", "c1", contractRecord("40,000.00"));
  database.put("payrollRecords", "P1", { employeeId: "EMP900", period: "2026-12", paymentStatus: "Paid" });
  await confirmedTerm("2026-12", 40000);
  const before = dump(["salaryTerms", "employmentContracts", "payrollRecords"]);
  const input = (amount) => regInput({ type: "employmentContract", contractId: "c1", salaryLines: [line("2027-01", amount)], issueDate: "2026-12-05" });
  const created = await register.create("EMP900", input(50000), HR);
  const edited = await register.update(created.id, { ...input(51000), version: created.version }, HR);
  await register.withdraw(created.id, { version: edited.version, reason: "Entered against the wrong employee" }, HR);
  assert.equal(dump(["salaryTerms", "employmentContracts", "payrollRecords"]), before);
});

// ---------- the structured resolution ----------
test("required test 1: Offer Letter and Employment Contract state the same amount: no resolution is needed and payroll passes", async () => {
  database.put("employmentContracts", "c1", contractRecord("40,000.00"));
  await confirmedTerm("2026-12", 40000);
  const result = await check("2026-12");
  assert.equal(result.ok, true);
  assert.deepEqual(result.blockers, []);
  const listed = (await terms.listForEmployee("EMP900")).terms[0];
  assert.equal(listed.discrepancy.conflict, false);
  assert.equal(listed.discrepancy.resolution, "not_needed");
  await assert.rejects(() => terms.resolveDiscrepancy(listed.id, { ...offerPick(), version: listed.version }, HR), (error) => error.statusCode === 409 && error.code === "NO_DISCREPANCY");
});

test("required test 2: the amounts differ and HR selects the Offer Letter (the term equals it): recorded and payroll passes", async () => {
  const confirmed = await disagreeing();
  assert.deepEqual(codes(await check("2026-12")), ["SALARY_DISCREPANCY_UNRESOLVED"], "an old note-only acknowledgement stays blocked");
  const resolved = await terms.resolveDiscrepancy(confirmed.id, { ...offerPick(), version: confirmed.version }, HR);
  const resolution = resolved.discrepancyResolution;
  assert.deepEqual([resolution.determiningDocument.type, resolution.determiningDocument.reference, resolution.determiningDocument.documentDate, resolution.determiningDocument.signedOn], ["offerLetter", "OL-2026-001", "2026-11-05", "2026-12-15"]);
  assert.deepEqual([resolution.authoritativeAmount, resolution.authoritativeCurrency, resolution.consistent, resolution.reason], [40000, "LKR", true, NOTE]);
  assert.equal(resolution.resolvedBy, "Test HR");
  assert.ok(Date.parse(resolution.resolvedAt));
  const after = await check("2026-12");
  assert.equal(after.ok, true, JSON.stringify(after.blockers));
  assert.equal(after.salary.documentBasis.method, "hrResolution");
  assert.equal(after.salary.documentBasis.document.type, "offerLetter");
  assert.equal(database.dump("employmentContracts").c1.contract.salaryAmount, "45,000.00", "the saved contract was only read");
});

test("required test 3: HR selects the Employment Contract: the amount is read from it; payroll stays blocked while the term differs, and passes once the term equals it", async () => {
  const confirmed = await disagreeing();
  const typed = { ...offerPick({ determiningDocument: { type: "employmentContract", contractId: "c1", reference: "EC-2026-04", documentDate: "2026-12-01" } }), version: confirmed.version };
  await assert.rejects(() => terms.resolveDiscrepancy(confirmed.id, typed, HR), /read from the saved contract and cannot be typed/);
  const readOnly = { ...typed };
  delete readOnly.authoritativeAmount;
  delete readOnly.authoritativeCurrency;
  const resolved = await terms.resolveDiscrepancy(confirmed.id, readOnly, HR);
  assert.deepEqual([resolved.discrepancyResolution.authoritativeAmount, resolved.discrepancyResolution.authoritativeCurrency, resolved.discrepancyResolution.consistent], [45000, "LKR", false]);
  const blocked = await check("2026-12");
  assert.deepEqual(codes(blocked), ["SALARY_TERM_AMOUNT_MISMATCH"]);
  assert.deepEqual([blocked.blockers[0].authoritativeAmount, blocked.blockers[0].termAmount], [45000, 40000]);
  // The existing route: withdraw the term and enter one that equals the authoritative amount.
  const current = (await terms.listForEmployee("EMP900")).terms[0];
  await terms.withdraw(current.id, { version: current.version, reason: "The contract is the authoritative document" }, HR);
  const replacement = await terms.create("EMP900", term("2026-12", 45000), HR);
  await terms.confirm(replacement.id, { version: replacement.version, finalized: true }, HR);
  const passed = await check("2026-12");
  assert.equal(passed.ok, true, JSON.stringify(passed.blockers));
  assert.equal(passed.salary.amount, 45000);
});

test("required test 4: submitting without selecting an authoritative document is refused and nothing is saved", async () => {
  const confirmed = await disagreeing();
  const snapshot = dump(["salaryTerms", "salaryAuditLog", "employmentContracts"]);
  const bodies = [
    { version: confirmed.version, reason: NOTE },
    { ...offerPick(), version: confirmed.version, determiningDocument: undefined },
    { ...offerPick(), version: confirmed.version, determiningDocument: {} },
    { ...offerPick(), version: confirmed.version, determiningDocument: { type: "verbal" } },
    null,
  ];
  for (const body of bodies) {
    await assert.rejects(() => terms.resolveDiscrepancy(confirmed.id, body, HR), (error) => error.statusCode === 400 && /Select which signed document is authoritative/.test(error.message));
  }
  assert.equal(dump(["salaryTerms", "salaryAuditLog", "employmentContracts"]), snapshot);
});

test("required test 5: a contract edited, replaced, added to or removed after the resolution makes it stale, and the history keeps both", async () => {
  const confirmed = await disagreeing();
  const pick = (version) => ({ ...offerPick(), version });
  const first = await terms.resolveDiscrepancy(confirmed.id, pick(confirmed.version), HR);
  assert.equal((await check("2026-12")).ok, true);

  // edited: the contract's salary changes
  database.put("employmentContracts", "c1", contractRecord("47,000.00", 2));
  const edited = await check("2026-12");
  assert.ok(codes(edited).includes("SALARY_DISCREPANCY_UNRESOLVED"), JSON.stringify(codes(edited)));
  assert.equal(edited.blockers.find((blocker) => blocker.code === "SALARY_DISCREPANCY_UNRESOLVED").resolution, "stale");
  const second = await terms.resolveDiscrepancy(confirmed.id, pick(first.version), HR);
  assert.equal((await check("2026-12")).ok, true);
  assert.equal(second.discrepancyResolutionHistory.length, 1, "the earlier resolution is kept");
  assert.equal(second.discrepancyResolutionHistory[0].original.contracts[0].amountText, "45,000.00", "with the discrepancy as it stood");

  // added: a second contract
  database.put("employmentContracts", "c2", contractRecord("44,000.00", 1, { startDate: "2026-12-01" }));
  assert.ok(codes(await check("2026-12")).includes("SALARY_DISCREPANCY_UNRESOLVED"));
  const third = await terms.resolveDiscrepancy(confirmed.id, pick(second.version), HR);
  assert.equal((await check("2026-12")).ok, true);

  // replaced: another contract record appears with the same text (a different state)
  database.put("employmentContracts", "c3", contractRecord("47,000.00", 1));
  assert.ok(codes(await check("2026-12")).includes("SALARY_DISCREPANCY_UNRESOLVED"));
  const fourth = await terms.resolveDiscrepancy(confirmed.id, pick(third.version), HR);

  // removed: one of the disagreeing contracts goes; the conflict remains and the resolution is stale
  await database.collection("employmentContracts").doc("c3").delete();
  assert.ok(codes(await check("2026-12")).includes("SALARY_DISCREPANCY_UNRESOLVED"));
  const fifth = await terms.resolveDiscrepancy(confirmed.id, pick(fourth.version), HR);
  assert.equal(fifth.discrepancyResolutionHistory.length, 4);
  assert.equal((await check("2026-12")).ok, true);
  // When every disagreement is gone the conflict itself is gone: nothing is left to resolve.
  await database.collection("employmentContracts").doc("c1").delete();
  await database.collection("employmentContracts").doc("c2").delete();
  assert.equal((await check("2026-12")).ok, true);
});

test("required test 6: the Salary Term amount (or currency) does not match the authoritative document", async () => {
  const confirmed = await disagreeing();
  const amount = await terms.resolveDiscrepancy(confirmed.id, { ...offerPick({ authoritativeAmount: "41,500.00" }), version: confirmed.version }, HR);
  assert.equal(amount.discrepancyResolution.consistent, false, "recorded even though inconsistent");
  assert.deepEqual(codes(await check("2026-12")), ["SALARY_TERM_AMOUNT_MISMATCH"]);
  const currency = await terms.resolveDiscrepancy(confirmed.id, { ...offerPick({ authoritativeCurrency: "USD" }), version: amount.version }, HR);
  assert.equal(currency.discrepancyResolution.consistent, false);
  const blocked = await check("2026-12");
  assert.deepEqual(codes(blocked), ["SALARY_TERM_AMOUNT_MISMATCH"]);
  assert.equal(blocked.blockers[0].authoritativeCurrency, "USD");
  assert.equal(blocked.salary, null);
});

test("required test 7: old note-only acknowledgements stay blocked and are unblocked only by a structured resolution", async () => {
  const confirmed = await disagreeing();
  assert.equal(confirmed.contractCheckAtConfirmation.acknowledged, true);
  assert.deepEqual(codes(await check("2026-12")), ["SALARY_DISCREPANCY_UNRESOLVED"]);
  // Re-confirming the old way, with a note, does not unblock it.
  database.put("employmentContracts", "c1", contractRecord("46,000.00", 2));
  const disputed = (await terms.listForEmployee("EMP900")).terms[0];
  const reconfirmed = await terms.reconfirm(disputed.id, { version: disputed.version, acknowledgeContractDifference: true, note: "Reviewed the changed contract" }, HR);
  assert.ok(codes(await check("2026-12")).includes("SALARY_DISCREPANCY_UNRESOLVED"));
  const listed = (await terms.listForEmployee("EMP900")).terms[0];
  assert.equal(listed.discrepancy.resolution, "none");
  assert.equal(listed.acknowledgement.acknowledged, true, "the old acknowledgement is left as it is");
  await terms.resolveDiscrepancy(reconfirmed.id, { ...offerPick(), version: reconfirmed.version }, HR);
  assert.equal((await check("2026-12")).ok, true);
});

test("a disputed salary is answered by the resolution too: it is acknowledged as a resolution, with the earlier acknowledgement kept", async () => {
  database.put("employmentContracts", "c1", contractRecord("40,000.00"));
  const confirmed = await confirmedTerm("2026-12", 40000);
  database.put("employmentContracts", "c1", contractRecord("45,000.00", 2));
  assert.equal((await terms.resolve("EMP900", "2026-12")).status, "discrepancy");
  const resolved = await terms.resolveDiscrepancy(confirmed.id, { ...offerPick(), version: confirmed.version }, HR);
  assert.equal(resolved.acknowledgementKind, "resolution");
  assert.equal((await terms.resolve("EMP900", "2026-12")).status, "confirmed", "resolve is unchanged; the state it reads now says confirmed");
  assert.equal((await check("2026-12")).ok, true);
});

test("a candidate can be resolved first and then confirmed without repeating the note; the resolution is the acknowledgement", async () => {
  database.put("employmentContracts", "c1", contractRecord("45,000.00"));
  const created = await terms.create("EMP900", term("2026-12", 40000), HR);
  await assert.rejects(() => terms.confirm(created.id, { version: created.version, finalized: true }, HR), (error) => error.code === "CONTRACT_CONFIRMATION_REQUIRED");
  const resolved = await terms.resolveDiscrepancy(created.id, { ...offerPick(), version: created.version }, HR);
  const confirmed = await terms.confirm(created.id, { version: resolved.version, finalized: true }, HR);
  assert.deepEqual([confirmed.status, confirmed.acknowledgementKind, confirmed.acknowledgedBy, confirmed.acknowledgementNote], ["confirmed", "resolution", "Test HR", NOTE]);
  assert.equal((await check("2026-12")).ok, true);
});

test("extras: reason, reference, date, description and amount are required; the signing date is kept apart; a future date is refused", async () => {
  const confirmed = await disagreeing();
  const attempt = (change, pattern) => assert.rejects(() => terms.resolveDiscrepancy(confirmed.id, { ...offerPick(), version: confirmed.version, ...change }, HR), pattern);
  const picked = (change) => ({ ...offerPick().determiningDocument, ...change });
  await attempt({ reason: "short" }, /at least 10 characters/);
  await attempt({ reason: undefined }, /at least 10 characters/);
  await attempt({ determiningDocument: picked({ reference: "" }) }, /reference of the selected document/);
  await attempt({ determiningDocument: picked({ documentDate: "" }) }, /date of the selected document/);
  await attempt({ determiningDocument: picked({ documentDate: "05/11/2026" }) }, /Document date must be a valid date/);
  await attempt({ determiningDocument: picked({ documentDate: "2099-01-01" }) }, /cannot be in the future/);
  await attempt({ determiningDocument: picked({ type: "other" }) }, /Describe the document/);
  await attempt({ authoritativeAmount: undefined }, /Enter the monthly amount/);
  await attempt({ authoritativeAmount: "40000.123" }, /positive amount/);
  await attempt({ authoritativeCurrency: "" }, /Enter the currency/);
  await attempt({ determiningDocument: picked({ type: "offerLetter", contractId: "c1" }) }, /only be selected as an Employment Contract/);
  await attempt({ determiningDocument: picked({ type: "employmentContract", contractId: "nope" }) }, /contract was not found/);
  await attempt({ month: "2026-11" }, /not before the salary starts/);
  await attempt({ version: 99 }, (error) => error.statusCode === 409);
  assert.equal(database.dump("salaryTerms")[confirmed.id].discrepancyResolution, undefined, "no refused request saved anything");
  const ok = await terms.resolveDiscrepancy(confirmed.id, { ...offerPick({ determiningDocument: picked({ type: "other", description: "A salary letter from the owner" }) }), version: confirmed.version }, HR);
  assert.equal(ok.discrepancyResolution.determiningDocument.description, "A salary letter from the owner");
  assert.equal(ok.discrepancyResolution.determiningDocument.signedOn, "2026-12-15", "kept apart from the document date");
  assert.equal(ok.discrepancyResolution.determiningDocument.documentDate, "2026-11-05");
});

test("extras: every document type is a separate selectable choice, never ranked, and HR identity and time are always recorded", async () => {
  for (const type of ["offerLetter", "employeeAgreement", "employmentAgreement", "laterAmendment"]) {
    make();
    const confirmed = await disagreeing();
    const resolved = await terms.resolveDiscrepancy(confirmed.id, { ...offerPick({ determiningDocument: { ...offerPick().determiningDocument, type } }), version: confirmed.version }, HR);
    assert.equal(resolved.discrepancyResolution.determiningDocument.type, type);
    assert.ok(resolved.discrepancyResolution.resolvedBy && Date.parse(resolved.discrepancyResolution.resolvedAt), type);
  }
  const audit = Object.values(database.dump("salaryAuditLog")).find((item) => item.action === "salary.discrepancy.resolved");
  assert.deepEqual([audit.by, audit.consistent, audit.determiningDocument.type, audit.termAmount, audit.authoritativeAmount], ["Test HR", true, "laterAmendment", 40000, 40000]);
  assert.ok(audit.reason && Date.parse(audit.at));
  assert.equal(audit.previousStatus, "confirmed");
});

test("a register conflict (a tie or unclear metadata) needs HR's resolution, and selecting a register document reads its amount", async () => {
  const confirmed = await confirmedTerm("2026-12", 40000);
  const a = await register.create("EMP900", regInput({ reference: "A", issueDate: "2026-11-05", salaryLines: [line("2026-12", 40000)] }), HR);
  const bInput = (amount) => regInput({ type: "employmentContract", reference: "B", issueDate: "2026-11-05", salaryLines: [line("2026-12", amount)] });
  const b = await register.create("EMP900", bInput(42000), HR);
  const blocked = await check("2026-12");
  assert.deepEqual(codes(blocked), ["SALARY_DISCREPANCY_UNRESOLVED"]);
  assert.equal(blocked.blockers[0].documentReasons[0].code, "issue_date_tie");
  assert.equal(blocked.blockers[0].documents.length, 2, "both documents are shown");
  const typed = { version: confirmed.version, determiningDocument: { type: "offerLetter", documentId: a.id, reference: "A", documentDate: "2026-11-05" }, authoritativeAmount: "40000", reason: "The Offer Letter was countersigned first" };
  await assert.rejects(() => terms.resolveDiscrepancy(confirmed.id, typed, HR), /read from the register document and cannot be typed/);
  const readOnly = { ...typed };
  delete readOnly.authoritativeAmount;
  await terms.resolveDiscrepancy(confirmed.id, readOnly, HR);
  assert.equal((await check("2026-12")).ok, true);
  // A change to either document makes the resolution stale.
  await register.update(b.id, { ...bInput(43000), version: b.version }, HR);
  const stale = await check("2026-12");
  assert.deepEqual(codes(stale), ["SALARY_DISCREPANCY_UNRESOLVED"]);
  assert.equal(stale.blockers[0].resolution, "stale");
});

test("a relationship marked unclear goes to HR review when amounts differ", async () => {
  await confirmedTerm("2026-12", 40000);
  await register.create("EMP900", regInput({ reference: "A", issueDate: "2026-11-05" }), HR);
  await register.create("EMP900", regInput({ type: "employeeAgreement", reference: "B", issueDate: "2026-12-05", relationship: { kind: "unclear" }, salaryLines: [line("2026-12", 42000)] }), HR);
  const result = await check("2026-12");
  assert.deepEqual(codes(result), ["SALARY_DISCREPANCY_UNRESOLVED"]);
  assert.ok(result.blockers[0].documentReasons.some((reason) => reason.code === "relationship_unclear"));
});

// ---------- candidate terms from a document (D26b) ----------
test("a newer valid document prepares a CANDIDATE term; payroll never uses it until HR confirms; the previous term is untouched", async () => {
  const dec = await confirmedTerm("2026-12", 40000);
  const termBefore = JSON.stringify(database.dump("salaryTerms")[dec.id]);
  const auditBefore = JSON.stringify(Object.values(database.dump("salaryAuditLog")).filter((item) => item.termId === dec.id));
  await register.create("EMP900", regInput({ type: "employmentContract", reference: "EC-9", issueDate: "2026-12-12", effectiveDate: "2027-03-01", salaryLines: [line("2027-03", 45000)] }), HR);
  assert.deepEqual(codes(await check("2027-03")), ["SALARY_TERM_AMOUNT_MISMATCH"], "the document applies, the term does not agree yet");
  const prepared = await terms.prepareFromDocument({ employeeId: "EMP900", month: "2027-03" }, HR);
  assert.equal(prepared.status, "candidate");
  assert.deepEqual([prepared.effectiveFromMonth, prepared.amount, prepared.currency, prepared.preparedFromDocument, prepared.source.type, prepared.source.reference], ["2027-03", 45000, "LKR", true, "employmentContract", "EC-9"]);
  assert.ok(prepared.sourceDocumentId);
  assert.deepEqual(codes(await check("2027-03")), ["SALARY_PENDING"], "no fall-back to the older term, and the candidate is not used");
  assert.equal((await check("2027-02")).ok, true, "earlier months keep the term that governs them");
  await terms.confirm(prepared.id, { version: prepared.version, finalized: true }, HR);
  const after = await check("2027-03");
  assert.equal(after.ok, true, JSON.stringify(after.blockers));
  assert.equal(after.salary.amount, 45000);
  assert.equal(after.salary.documentBasis.method, "sameAmount", "only the new document is in the register for March");
  assert.equal(JSON.stringify(database.dump("salaryTerms")[dec.id]), termBefore, "the previous term is byte-identical");
  assert.equal(JSON.stringify(Object.values(database.dump("salaryAuditLog")).filter((item) => item.termId === dec.id)), auditBefore);
  const audit = Object.values(database.dump("salaryAuditLog")).find((item) => item.action === "salary.candidate.created" && item.preparedFromDocument);
  assert.ok(audit.sourceDocumentId && audit.by === "Test HR");
});

test("nothing is prepared when the register cannot settle the order, when nothing covers the month, or when the term already agrees", async () => {
  await confirmedTerm("2026-12", 40000);
  await assert.rejects(() => terms.prepareFromDocument({ employeeId: "EMP900", month: "2027-03" }, HR), (error) => error.code === "NO_APPLICABLE_DOCUMENT");
  await register.create("EMP900", regInput({ reference: "A", issueDate: "2026-12-10", salaryLines: [line("2027-01", 41000)] }), HR);
  await register.create("EMP900", regInput({ type: "employmentContract", reference: "B", issueDate: "2026-12-10", salaryLines: [line("2027-01", 42000)] }), HR);
  const before = dump(["salaryTerms", "salaryAuditLog"]);
  await assert.rejects(() => terms.prepareFromDocument({ employeeId: "EMP900", month: "2027-01" }, HR), (error) => error.statusCode === 409 && error.code === "DOCUMENT_REVIEW_REQUIRED");
  assert.equal(dump(["salaryTerms", "salaryAuditLog"]), before, "no candidate until HR has decided");
  make();
  await confirmedTerm("2026-12", 40000);
  await register.create("EMP900", regInput(), HR);
  await assert.rejects(() => terms.prepareFromDocument({ employeeId: "EMP900", month: "2026-12" }, HR), (error) => error.code === "TERM_ALREADY_MATCHES");
  await assert.rejects(() => terms.prepareFromDocument({ employeeId: "EMP900", month: "2026-13" }, HR), /YYYY-MM/);
  await assert.rejects(() => terms.prepareFromDocument({ employeeId: "NOBODY", month: "2026-12" }, HR), /not found/);
});

test("no candidate is prepared from a document whose validity, signed status, identity or relationship is not established (3.4, D26b step 7)", async () => {
  const unclear = [
    ["validity_unclear", { validity: "unclear" }],
    ["status_unclear", { signedStatus: "unsigned", signedOn: "" }],
    ["identity_unconfirmed", { identityConfirmed: false }],
    ["relationship_unclear", { relationship: { kind: "unclear" } }],
  ];
  for (const [code, change] of unclear) {
    make();
    await confirmedTerm("2026-12", 40000);
    await register.create("EMP900", regInput({ reference: "DRAFT", issueDate: "2026-12-12", effectiveDate: "2027-03-01", salaryLines: [line("2027-03", 45000)], ...change }), HR);
    const before = dump(["salaryTerms", "salaryAuditLog"]);
    await assert.rejects(() => terms.prepareFromDocument({ employeeId: "EMP900", month: "2027-03" }, HR), (error) => error.statusCode === 409 && error.code === "DOCUMENT_INCOMPLETE" && error.reasons.includes(code), code);
    assert.equal(dump(["salaryTerms", "salaryAuditLog"]), before, `${code}: nothing is written`);
  }
});

test("when two documents state the same new amount, the candidate comes from the established one, not the unclear one", async () => {
  await confirmedTerm("2026-12", 40000);
  await register.create("EMP900", regInput({ reference: "SIGNED", issueDate: "2026-12-10", effectiveDate: "2027-03-01", salaryLines: [line("2027-03", 45000)] }), HR);
  await register.create("EMP900", regInput({ type: "employmentContract", reference: "DRAFT", issueDate: "2026-12-14", effectiveDate: "2027-03-01", signedStatus: "unsigned", signedOn: "", salaryLines: [line("2027-03", 45000)] }), HR);
  const prepared = await terms.prepareFromDocument({ employeeId: "EMP900", month: "2027-03" }, HR);
  assert.deepEqual([prepared.status, prepared.source.reference], ["candidate", "SIGNED"]);
});

test("a document HR selects in a resolution that takes effect partway through the month still gives SALARY_CHANGE_MID_MONTH", async () => {
  const confirmed = await confirmedTerm("2027-02", 42000);
  await register.create("EMP900", regInput({ reference: "A", issueDate: "2026-11-05", salaryLines: [line("2027-02", 40000)] }), HR);
  const b = await register.create("EMP900", regInput({ type: "laterAmendment", reference: "B", issueDate: "2026-11-05", effectiveDate: "2027-02-15", salaryLines: [line("2027-02", 42000)] }), HR);
  await terms.resolveDiscrepancy(confirmed.id, { version: confirmed.version, determiningDocument: { type: "laterAmendment", documentId: b.id }, reason: NOTE }, HR);
  const february = await check("2027-02");
  assert.deepEqual(codes(february), ["SALARY_CHANGE_MID_MONTH"]);
  assert.equal(february.blockers[0].effectiveDate, "2027-02-15");
  assert.equal(february.salary, null);
  assert.equal((await check("2027-03")).ok, true, "the next month is a whole month at the selected amount");
});

test("a prepared candidate from a mid-month document keeps its effective date and gives SALARY_CHANGE_MID_MONTH once confirmed", async () => {
  await confirmedTerm("2026-12", 40000);
  await register.create("EMP900", regInput({ type: "laterAmendment", reference: "AMD-2", issueDate: "2026-12-12", effectiveDate: "2027-02-15", salaryLines: [line("2027-02", 45000)] }), HR);
  const prepared = await terms.prepareFromDocument({ employeeId: "EMP900", month: "2027-02" }, HR);
  assert.equal(prepared.source.effectiveDate, "2027-02-15");
  await terms.confirm(prepared.id, { version: prepared.version, finalized: true }, HR);
  assert.deepEqual(codes(await check("2027-02")), ["SALARY_CHANGE_MID_MONTH"]);
  assert.equal((await check("2027-03")).ok, true);
});

test("resolve's answers are identical to the Phase 2 service even with register documents and resolutions present (golden comparison)", async () => {
  const months = ["2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-06"];
  const scenarios = [
    async () => { await confirmedTerm("2026-12", 40000); await register.create("EMP900", regInput(), HR); },
    async () => { const confirmed = await disagreeing(); await terms.resolveDiscrepancy(confirmed.id, { ...offerPick(), version: confirmed.version }, HR); },
    async () => {
      await confirmedTerm("2026-12", 40000);
      await register.create("EMP900", regInput({ salaryLines: [line("2027-01", 45000)], issueDate: "2026-12-05" }), HR);
      await terms.prepareFromDocument({ employeeId: "EMP900", month: "2027-01" }, HR);
    },
  ];
  let compared = 0;
  for (const [index, scenario] of scenarios.entries()) {
    make();
    await scenario();
    const baseline = createBaselineService({ database: new Proxy({}, { get: (_, key) => database[key] }) });
    for (const month of months) {
      assert.deepEqual(await terms.resolve("EMP900", month), await baseline.resolve("EMP900", month), `scenario ${index} month ${month}`);
      compared++;
    }
  }
  assert.equal(compared, scenarios.length * months.length);
});

test("the eligibility check stays read-only with documents and resolutions present", async () => {
  const confirmed = await disagreeing();
  await terms.resolveDiscrepancy(confirmed.id, { ...offerPick(), version: confirmed.version }, HR);
  await register.create("EMP900", regInput({ reference: "A" }), HR);
  const names = ["salaryTerms", "salaryAuditLog", "salaryDocuments", "employmentContracts", "payrollRecords"];
  const before = dump(names);
  for (const month of ["2026-11", "2026-12", "2027-01"]) await check(month);
  await register.applicable("EMP900", "2026-12");
  assert.equal(dump(names), before);
});

test("the eligibility check and the rule contain no payroll calculation and no unrelated write", () => {
  const source = readFileSync(fileURLToPath(new URL("../services/salaryTermService.js", import.meta.url)), "utf8");
  const eligibility = source.slice(source.indexOf("const payrollEligibility"), source.indexOf("return { listForEmployee"));
  assert.doesNotMatch(eligibility, /\.set\(|\.update\(|\.delete\(|runTransaction|transaction\./);
  const rule = readFileSync(fileURLToPath(new URL("../utils/salaryDocumentPriority.js", import.meta.url)), "utf8");
  assert.doesNotMatch(rule, /import .*firebase|firestore|\.set\(|fetch\(/i, "the rule is pure");
});
