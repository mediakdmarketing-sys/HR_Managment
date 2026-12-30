import test from "node:test";
import assert from "node:assert/strict";
import { registerPrefill, salaryPrefill, suggestedDocument, unsavedSalaryLine } from "../src/utils/offerLetter.js";

const line = (over = {}) => ({ fromMonth: "2026-12", toMonth: "", amount: "40000", currency: "LKR", allInclusive: "yes", effectiveDate: "", issues: [], ...over });
const document = (over = {}, facts = {}) => ({
  documentId: "D1", fileName: "offer.pdf", title: "Offer Letter", category: "Offer Letter", nameCheck: "match", ...over,
  facts: {
    employeeName: "Nila Fictional", reference: "OL-1", issueDate: "2026-11-05", startDate: "2026-11-05", signedOn: "2026-12-15",
    salaryLines: [line()], paidHolidays: [{ name: "July 4th", monthDay: "07-04" }], paidLeave: [{ leaveType: "Cultural holiday", daysPerYear: 2, approvalNeeded: true }],
    eligibleAfterMonths: 3, otherTerms: [{ label: "Pay day", value: "10 of each month" }], flags: [{ field: "signedStatus", level: "check", message: "Choose." }], ...facts,
  },
});

test("the salary form is filled from the letter, keeps the source file and leaves the signature to HR", () => {
  const { form, flags } = salaryPrefill(document(), line());
  assert.deepEqual([form.effectiveFromMonth, form.amount, form.currency, form.inclusiveOfAllowances], ["2026-12", "40000", "LKR", "yes"]);
  assert.deepEqual([form.sourceType, form.documentName, form.reference, form.issueDate, form.signedOn], ["offerLetter", "Offer Letter", "OL-1", "2026-11-05", "2026-12-15"]);
  assert.equal(form.signedStatus, "");
  assert.equal(form.personnelDocumentId, "D1");
  assert.match(form.note, /offer\.pdf.*Pay day: 10 of each month/);
  // Only the field that needs HR is flagged.
  assert.deepEqual(Object.keys(flags), ["signedStatus"]);
});

test("missing values stay empty and only those fields are flagged", () => {
  const { form, flags } = salaryPrefill(document({}, { issueDate: "", flags: [] }), line({ amount: "", currency: "", allInclusive: "unknown" }));
  assert.deepEqual([form.amount, form.currency, form.issueDate, form.inclusiveOfAllowances], ["", "", "", "unstated"]);
  assert.deepEqual(Object.keys(flags).sort(), ["amount", "currency", "issueDate"]);
});

test("documents that disagree leave the field empty in every form, and nothing is suggested", () => {
  const conflicts = [
    { field: "salary", label: "Salary for 2026-12", values: [{ fileName: "offer.pdf", value: "LKR 40000" }, { fileName: "later.pdf", value: "LKR 45000" }] },
    { field: "paidLeave", label: "Paid leave", values: [{ fileName: "offer.pdf", value: "Cultural holiday: 2" }, { fileName: "later.pdf", value: "Cultural holiday: 3" }] },
  ];
  const salary = salaryPrefill(document(), line(), conflicts);
  assert.equal(salary.form.amount, "");
  assert.equal(salary.flags.amount.level, "conflict");
  assert.match(salary.flags.amount.message, /later\.pdf says LKR 45000/);
  assert.equal(registerPrefill(document(), conflicts).form.lines[0].amount, "");
  assert.equal(suggestedDocument({ documents: [document()], conflicts }), null);
});

test("the register is filled without assuming the document is signed or belongs to the employee", () => {
  const { form } = registerPrefill(document());
  assert.deepEqual([form.signedStatus, form.identityConfirmed, form.lines.length], ["", false, 1]);
});

test("a letter for somebody else is never used by itself, and saved months are skipped", () => {
  assert.equal(suggestedDocument({ documents: [document({ nameCheck: "differs" })], conflicts: [] }), null);
  assert.equal(salaryPrefill(document({ nameCheck: "differs" }), line()).flags.documentName.level, "conflict");
  const two = document({}, { salaryLines: [line({ fromMonth: "2026-11" }), line()] });
  assert.equal(unsavedSalaryLine(two, [{ effectiveFromMonth: "2026-11", status: "confirmed" }]).fromMonth, "2026-12");
  assert.equal(unsavedSalaryLine(two, [{ effectiveFromMonth: "2026-11", status: "withdrawn" }]).fromMonth, "2026-11");
});
