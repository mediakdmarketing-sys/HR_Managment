import test from "node:test";
import assert from "node:assert/strict";
import { CONTRACT_PARTS, boldPieces, contractLines, contractParts, toggleClause } from "../src/letters/contractStandard.js";
import { createContract } from "../src/letters/letterDefaults.js";

const textOf = (letter) => contractParts(letter).map((part) => part.text).join("\n");
const letter = createContract({ name: "Nila Fictional", designation: "Coordinator" }, { signatoryTitle: "Director" });

test("a new contract takes its terms from the signed offer letter and leaves the salary to HR", () => {
  assert.equal(letter.format, "standard");
  assert.equal(letter.paymentDay, "10th");
  assert.equal(letter.probationPeriod, "six (6) months");
  assert.equal(letter.noticePeriod, "one (1) month's");
  assert.match(letter.workHours, /^8:00 AM to 6:00 PM/);
  assert.equal(letter.salaryAmount, "");
  assert.equal(letter.duties, "");
});

test("unconfirmed rules of the original agreement are left out until HR includes them", () => {
  const printed = textOf(letter);
  for (const unconfirmed of [/No Pay/, /half-day/i, /Work Invigilator/, /DeskTime/, /two 15-minute/i, /5:00 PM/, /30-day/, /5th and 10th/, /LKR/]) {
    assert.doesNotMatch(printed, unconfirmed);
  }
  const included = { ...letter, includedClauses: toggleClause(letter, "noPayNotes") };
  assert.match(textOf(included), /No Pay/);
  assert.equal(toggleClause(included, "noPayNotes"), "");
});

test("the agreement keeps the original's subjects, in order", () => {
  const printed = textOf(letter);
  const headings = ["Introduction", "Position & Duties", "Professional Conduct", "General Responsibilities", "Validity of this Agreement", "Clothing Attire",
    "Working Hours", "Device Usage", "Salary and Increments", "Bonus and Incentives", "Deductions", "Confidentiality", "Non-Solicitation", "Intellectual Property",
    "Disciplinary Actions", "Resignation of Employment", "Indemnity", "Limitation of Liability", "Exclusivity of Employment", "Force Majeure", "Leave Policy", "Entire Agreement"];
  let from = 0;
  for (const heading of headings) {
    const at = printed.indexOf(heading, from);
    assert.ok(at >= from, `${heading} is missing or out of order`);
    from = at;
  }
  assert.doesNotMatch(printed, /\b\d{12}\b|\b\d{9}[VX]\b/i); // no national ID number is ever built in
  assert.equal(new Set(CONTRACT_PARTS.map((part) => part.id)).size, CONTRACT_PARTS.length);
});

test("lines are filled in, missing values print as a blank, and bold is kept", () => {
  const lines = contractLines({ text: "## Head {a}\n- one **two**\no sub\n2. next\n{b}" }, { a: "X", b: "" });
  assert.deepEqual(lines.map((line) => line.kind), ["h2", "bullet", "sub", "numbered", "p"]);
  assert.equal(lines[0].text, "Head X");
  assert.equal(lines[4].text, "____________");
  assert.deepEqual(boldPieces(lines[1].text), [{ text: "one ", bold: false }, { text: "two", bold: true }]);
});
