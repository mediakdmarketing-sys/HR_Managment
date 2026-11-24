import assert from "node:assert/strict";
import test from "node:test";
import { amountInWords, createContract, createOfferLetter, createServiceLetter, offerLetterIssues, salarySentence } from "../src/letters/letterDefaults.js";

const company = { signatoryTitle: "Director" };

test("QA L-1: a new contract takes the position from the designation, else the job title, else the role", () => {
  const base = { name: "Tara Perera", email: "tara@example.test" };
  assert.equal(createContract({ ...base, designation: "Coordinator", role: "Employee" }, company).designation, "Coordinator");
  assert.equal(createContract({ ...base, jobTitle: "Analyst", role: "Employee" }, company).designation, "Analyst");
  assert.equal(createContract({ ...base, role: "Team Lead" }, company).designation, "Team Lead");
  assert.equal(createContract(base, company).designation, "");
});

const signed = { name: "KD Associates INC (Buffalo)", legalName: "KD Associates Buffalo INC", address: "1 Road, USA, New York", phone: "+1 000", email: "hr@example.test", signatoryTitle: "Director" };
const person = { id: "EMP900", name: "Nadeesha Perera", address: "No 1,\nSample Road", designation: "Junior Full Stack Developer", joiningDate: "2026-11-05", nationalId: "200012345678" };

test("offer letter: paid holidays start after three months, not after probation", () => {
  const letter = createOfferLetter(person, signed);
  assert.match(letter.leavePolicy, /completion of three \(3\) months, you will be entitled to five \(5\) paid holidays/);
  assert.doesNotMatch(letter.leavePolicy, /probation/);
  assert.equal(letter.probationPeriod, "six (6) months");
  assert.doesNotMatch(letter.workHours, /\(GMT-4\) –/);
});

test("offer letter: duties belong to the position and are never assumed", () => {
  assert.match(createOfferLetter(person, signed).responsibilities, /commission calculator/);
  assert.equal(createOfferLetter({ ...person, designation: "Accountant" }, signed).responsibilities, "");
  assert.equal(createServiceLetter({ ...person, designation: "Accountant" }, signed).responsibilities, "");
});

test("offer letter: a two-step salary reads as in the signed letter", () => {
  const letter = { ...createOfferLetter(person, signed), salaryAmount: "40000", salaryWords: amountInWords("LKR", "40000"), initialSalaryAmount: "30000", initialSalaryWords: amountInWords("LKR", "30000"), salaryChangeMonth: "2026-12" };
  assert.match(salarySentence(letter), /LKR 30,000 \(Rupees Thirty Thousand Only\) until November 2026\. Effective December 2026, the monthly salary shall be increased to LKR 40,000 \(Rupees Forty Thousand Only\), inclusive/);
  assert.match(salarySentence({ ...letter, salaryChangeMonth: "2027-01" }), /until December 2026/);
  assert.doesNotMatch(salarySentence({ ...letter, initialSalaryAmount: "" }), /until|increased/);
});

test("offer letter: incomplete details block it and suspicious ones are listed", () => {
  const good = { ...createOfferLetter(person, signed), salaryAmount: "40000" };
  assert.deepEqual(offerLetterIssues(good, signed), { missing: [], check: [] });
  const bad = { ...good, fullName: "nadeesha", address: "Mannar", reportingTo: "vithurshan", nationalId: "123", salaryAmount: "", responsibilities: "", initialSalaryAmount: "30000" };
  const issues = offerLetterIssues(bad, { ...signed, phone: "" });
  assert.deepEqual(issues.missing, ["Job responsibilities", "Monthly salary", "Month the new salary starts", "Company phone"]);
  assert.equal(issues.check.length, 5);
});
