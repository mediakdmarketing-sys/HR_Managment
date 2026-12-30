// Auto-fill from an uploaded Offer Letter: what is read, what is left empty and flagged, that reading changes
// nothing, and that a file used as evidence stays. Every person, figure and file here is invented.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createRequire } from "node:module";
import { createFakeFirestore } from "./support/fakeFirestore.js";
import { compareNames, conflictsBetween, parseDate, parseOfferLetter, wordsToNumber } from "../utils/offerLetterParser.js";
import { closeDocumentReader, readDocumentPages } from "../utils/documentText.js";
import { createOfferLetterService } from "../services/offerLetterService.js";
import { createSalaryTermService } from "../services/salaryTermService.js";
import { createLeaveTermsService } from "../services/leaveTermsService.js";
import { createSalaryDocumentService } from "../services/salaryDocumentService.js";
import { isEvidenceInUse } from "../utils/evidenceDocument.js";

const require = createRequire(import.meta.url);
after(() => closeDocumentReader());

const LETTER = `Example Company (Test)
Date: November 05, 2026
To:
Ms. Nila Fictional,
Subject: Offer of Employment — Test Developer
Dear Ms, Nila Fictional,
We are pleased to extend an offer of employment.
1. Position & Start Date
Start Date: November 05, 2026
2. Compensation
Monthly Salary: The Employee shall be entitled to a monthly salary of LKR 30,000 (Rupees Thirty Thousand
Only) until November 2026. Effective December 2026, the monthly salary shall be increased to LKR 40,000
(Rupees Forty Thousand Only), inclusive of all applicable allowances, payable in accordance with the
Company's payroll policies.
All payments will be made via bank transfer on the 10th of each month.
5. Probation & Performance Review
Your initial period of employment will be six (6) months, during which your performance will be reviewed.
6. Leave Policy
Upon successful completion of three (3) months, you will be entitled to five (5) paid holidays per year:
January 1st July 4th ,December 25th and Two (2) cultural holidays (with prior manager approval)
All other leave will be considered unpaid and must be approved in advance.
Signature: N. Fictional Date: 15/12/2026
Signature: Nila pate: 15/12/2026`;
const read = (text) => parseOfferLetter(text, { today: "2026-12-19" });
const flagFor = (result, field) => result.flags.find((flag) => flag.field === field);

test("a letter with two salaries, holidays and an eligibility period is read as written", () => {
  const facts = read(LETTER);
  assert.equal(facts.employeeName, "Nila Fictional");
  assert.equal(facts.issueDate, "2026-11-05");
  assert.equal(facts.startDate, "2026-11-05");
  assert.equal(facts.signedOn, "2026-12-15");
  assert.equal(facts.reference, "Offer of Employment — Test Developer");
  assert.deepEqual(facts.salaryLines.map(({ fromMonth, toMonth, amount, currency, allInclusive, effectiveDate }) => ({ fromMonth, toMonth, amount, currency, allInclusive, effectiveDate })), [
    { fromMonth: "2026-11", toMonth: "2026-11", amount: "30000", currency: "LKR", allInclusive: "unknown", effectiveDate: "2026-11-05" },
    { fromMonth: "2026-12", toMonth: "", amount: "40000", currency: "LKR", allInclusive: "yes", effectiveDate: "" },
  ]);
  assert.deepEqual(facts.paidHolidays.map((item) => item.monthDay), ["01-01", "07-04", "12-25"]);
  assert.deepEqual(facts.paidLeave.map(({ leaveType, daysPerYear }) => ({ leaveType, daysPerYear })), [{ leaveType: "Cultural holiday", daysPerYear: 2 }]);
  assert.equal(facts.eligibleAfterMonths, 3);
  assert.equal(facts.probationMonths, 6);
  // The doubtful points are named, each against its field.
  assert.equal(flagFor(facts, "eligibleAfterMonths").level, "check");
  assert.equal(flagFor(facts, "signedStatus").level, "check");
  assert.equal(facts.otherTerms.find((term) => term.label === "Pay day").value, "10 of each month");
});

test("table cells read as one run of text do not turn years or amounts into holidays", () => {
  // What a Word table becomes: each cell on its own line.
  const facts = read("Monthly Salary\nLKR 40,000\nEffective From\nDecember 2026\nTransport Allowance\nLKR 5,000\nPaid Holidays\nJanuary 1st, December 25th");
  assert.deepEqual(facts.paidHolidays.map((item) => item.monthDay), ["01-01", "12-25"]);
  assert.equal(flagFor(facts, "paidHolidays"), undefined);
});

test("nothing is invented: a bare letter yields no salary, leave, eligibility or dates", () => {
  const facts = read("Dear Ms. Nila Fictional,\nWe are pleased to offer you a position. Details will follow.");
  assert.deepEqual([facts.issueDate, facts.startDate, facts.signedOn, facts.reference], ["", "", "", ""]);
  assert.deepEqual([facts.salaryLines, facts.paidHolidays, facts.paidLeave, facts.allowances], [[], [], [], []]);
  assert.equal(facts.eligibleAfterMonths, null);
  assert.equal(flagFor(facts, "salary").level, "missing");
  assert.equal(flagFor(facts, "paidLeave").level, "missing");
});

test("leave that is only approved, or not said to be paid, is never treated as paid", () => {
  const facts = read("6. Leave Policy\nYou may take 14 days of annual leave per year with manager approval.\nAll other leave will be considered unpaid.");
  assert.deepEqual(facts.paidLeave, []);
  assert.deepEqual(facts.paidHolidays, []);
  assert.equal(facts.eligibleAfterMonths, null);
});

test("unclear or contradictory values are left empty and flagged", () => {
  const words = read("The monthly salary is LKR 40,000 (Rupees Thirty Thousand Only) from December 2026.");
  assert.equal(words.salaryLines[0].amount, "");
  assert.equal(words.salaryLines[0].issues.find((issue) => issue.field === "amount").level, "conflict");
  const rupees = read("The monthly salary is Rs. 40,000 from December 2026.");
  assert.equal(rupees.salaryLines[0].currency, "");
  const noMonth = read("The monthly salary is LKR 40,000 after successful completion of probation.");
  assert.equal(noMonth.salaryLines[0].fromMonth, "");
  const twice = read("Your monthly salary is LKR 40,000 from December 2026. Your monthly salary is LKR 45,000 from December 2026.");
  assert.ok(twice.salaryLines.every((line) => line.issues.some((issue) => issue.level === "conflict")));
  const yearly = read("Your annual salary is LKR 480,000 per annum.");
  assert.deepEqual(yearly.salaryLines, []);
  const date = read("Date: 05/06/2026\nHello.");
  assert.equal(date.issueDate, "");
  assert.match(flagFor(date, "issueDate").message, /two ways/);
  assert.deepEqual(parseDate("15/12/2026"), { iso: "2026-12-15", ambiguous: false });
  assert.equal(wordsToNumber("One Lakh Twenty Five Thousand"), 125000);
});

test("two letters that disagree are reported field by field and neither is chosen", () => {
  const other = LETTER.replace("LKR 40,000\n(Rupees Forty Thousand Only)", "LKR 45,000\n(Rupees Forty Five Thousand Only)").replace("three (3) months", "six (6) months");
  const conflicts = conflictsBetween([{ documentId: "a", fileName: "a.pdf", facts: read(LETTER) }, { documentId: "b", fileName: "b.pdf", facts: read(other) }]);
  assert.deepEqual(conflicts.map((conflict) => conflict.field).sort(), ["eligibleAfterMonths", "salary"]);
  assert.deepEqual(conflicts.find((conflict) => conflict.field === "salary").values.map((item) => item.value), ["LKR 40000", "LKR 45000"]);
  assert.deepEqual(conflictsBetween([{ documentId: "a", fileName: "a.pdf", facts: read(LETTER) }, { documentId: "b", fileName: "copy.pdf", facts: read(LETTER) }]), []);
});

test("the name on the letter is compared with the employee", () => {
  assert.equal(compareNames("Nila Fictional", "Ms. Fictional Nila"), "match");
  assert.equal(compareNames("Kamal Invented", "Nila Fictional"), "differs");
  assert.equal(compareNames("", "Nila Fictional"), "unknown");
});

// A picture of text, as a phone scanner would produce it.
const picture = (lines) => {
  const { createCanvas } = require("@napi-rs/canvas");
  const canvas = createCanvas(1400, 120 + lines.length * 60);
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000";
  context.font = "34px Arial";
  lines.forEach((line, index) => context.fillText(line, 40, 90 + index * 60));
  return canvas;
};
const pdfOf = (objects) => {
  const parts = [Buffer.from("%PDF-1.4\n")];
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.concat(parts).length);
    parts.push(Buffer.from(`${index + 1} 0 obj\n`), Buffer.isBuffer(object) ? object : Buffer.from(object), Buffer.from("\nendobj\n"));
  });
  const xref = Buffer.concat(parts).length;
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`));
  return Buffer.concat(parts);
};
const stream = (dictionary, data) => Buffer.concat([Buffer.from(`<< ${dictionary} /Length ${data.length} >>\nstream\n`), data, Buffer.from("\nendstream")]);

test("a PDF with selectable text is read without OCR", async () => {
  const content = Buffer.from("BT /F1 12 Tf 40 700 Td (Start Date: November 05, 2026) Tj 0 -20 Td (The monthly salary is LKR 40,000 from December 2026, inclusive of all allowances.) Tj ET");
  const pdf = pdfOf(["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", stream("", content), "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]);
  const result = await readDocumentPages(pdf, ".pdf");
  assert.equal(result.pages[0].source, "text");
  assert.equal(read(result.pages[0].text).salaryLines[0].amount, "40000");
  assert.equal(result.nextPage, null);
});

test("a scanned PDF and a photo are read by local OCR, one page per request when slow", async () => {
  const canvas = picture(["Start Date: November 05, 2026", "The monthly salary is LKR 40,000 from December 2026,", "inclusive of all applicable allowances."]);
  const jpeg = canvas.toBuffer("image/jpeg");
  const page = (contents) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 700 150] /Contents ${contents} 0 R /Resources << /XObject << /Im1 6 0 R >> >> >>`;
  const draw = stream("", Buffer.from("q 700 0 0 150 0 0 cm /Im1 Do Q"));
  const pdf = pdfOf(["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>", page(5), page(5), draw,
    stream(`/Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jpeg)]);
  const first = await readDocumentPages(pdf, ".pdf", { budgetMs: 0 });
  assert.deepEqual([first.pageCount, first.pages.length, first.nextPage], [2, 1, 2]);
  assert.equal(first.pages[0].source, "ocr");
  assert.equal(read(first.pages[0].text).salaryLines[0].amount, "40000");
  const photo = await readDocumentPages(canvas.toBuffer("image/png"), ".png");
  assert.equal(read(photo.pages[0].text).startDate, "2026-11-05");
});

test("files that cannot be read say so instead of guessing", async () => {
  await assert.rejects(() => readDocumentPages(Buffer.from("x"), ".doc"), /cannot be read/);
  await assert.rejects(() => readDocumentPages(Buffer.from("<html>"), ".pdf"), /not a valid file/);
});

const HR = { name: "Fictional HR" };
const seed = () => createFakeFirestore({
  employees: { EMP900: { name: "Nila Fictional" }, EMP901: { name: "Kamal Invented" } },
  personnelDocuments: {
    D1: { employeeId: "EMP900", category: "Offer Letter", title: "Offer Letter", fileName: "offer.txt", storagePath: "p/offer.txt", uploadedAt: "2026-12-01T00:00:00.000Z" },
    D2: { employeeId: "EMP901", category: "Offer Letter", title: "Offer Letter", fileName: "other.txt", storagePath: "p/other.txt", uploadedAt: "2026-12-01T00:00:00.000Z" },
    D3: { employeeId: "EMP900", category: "Bank Details / Proof", title: "Bank", fileName: "bank.txt", storagePath: "p/bank.txt", uploadedAt: "2026-12-01T00:00:00.000Z" },
  },
});
const EVERYTHING = ["employees", "personnelDocuments", "salaryTerms", "salaryAuditLog", "salaryDocuments", "leaveTerms", "leaveTermsAuditLog", "payrollRecords"];
const dumpAll = (database) => Object.fromEntries(EVERYTHING.map((name) => [name, database.dump(name)]));

test("reading is read-only, limited to this employee's letters and contracts, and audited", async () => {
  const database = seed();
  const audits = [];
  const downloads = [];
  const service = createOfferLetterService({ database, download: async (path) => { downloads.push(path); return Buffer.from(LETTER); }, audit: async (entry) => audits.push(entry), today: () => "2026-12-19" });
  const before = dumpAll(database);
  const listed = await service.list("EMP900");
  assert.deepEqual(listed.documents.map((document) => document.documentId), ["D1"]);
  const pages = await service.readPages("EMP900", "D1", undefined, HR);
  await assert.rejects(() => service.readPages("EMP900", "D2", 1, HR), /not found/);
  await assert.rejects(() => service.readPages("EMP900", "D3", 1, HR), /not found/);
  const result = await service.parse("EMP900", { documents: [{ documentId: "D1", ...pages }] });
  assert.equal(result.documents[0].nameCheck, "match");
  assert.equal(result.documents[0].facts.salaryLines.length, 2);
  await assert.rejects(() => service.parse("EMP900", { documents: [{ documentId: "D2", pages: pages.pages }] }), /not found/);
  const poor = await service.parse("EMP900", { documents: [{ documentId: "D1", pages: [{ page: 1, source: "ocr", confidence: 31, text: LETTER }] }] });
  assert.equal(poor.documents[0].facts, null);
  assert.deepEqual(poor.documents[0].unreadablePages, [1]);
  assert.deepEqual(dumpAll(database), before, "reading must not write anything");
  assert.deepEqual(downloads, ["p/offer.txt"]);
  assert.deepEqual(audits.map((entry) => [entry.action, entry.performedBy]), [["PERSONNEL_DOC_READ", "Fictional HR"]]);
});

const source = (personnelDocumentId) => ({ type: "offerLetter", documentName: "Offer Letter", reference: "OL-1", issueDate: "2026-11-05", signedStatus: "signed", personnelDocumentId });

test("a saved record keeps the source file, only this employee's, and stays a candidate until HR confirms", async () => {
  const database = seed();
  const terms = createSalaryTermService({ database });
  const input = { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR", inclusiveOfAllowances: true };
  await assert.rejects(() => terms.create("EMP900", { ...input, source: source("D2") }, HR), /not found in this employee/);
  await assert.rejects(() => terms.create("EMP900", { ...input, source: source("nope") }, HR), /not found in this employee/);
  const saved = await terms.create("EMP900", { ...input, source: source("D1") }, HR);
  assert.equal(saved.status, "candidate");
  assert.equal(saved.source.personnelDocumentId, "D1");
  assert.equal((await terms.resolve("EMP900", "2026-12")).status, "pending_confirmation");
  assert.equal(await isEvidenceInUse(database, "EMP900", "D1"), true);
  assert.equal(await isEvidenceInUse(database, "EMP900", "D3"), false);

  const leave = createLeaveTermsService({ database });
  const entry = { effectiveFrom: "2026-11-05", document: { type: "offerLetter", reference: "OL-1", personnelDocumentId: "D2" }, eligibleAfterMonths: 3, fixedHolidays: [], paidLeave: [], confirmed: true };
  await assert.rejects(() => leave.create("EMP900", entry, HR), /not found in this employee/);
  const register = createSalaryDocumentService({ database });
  const document = { type: "offerLetter", reference: "OL-1", signedStatus: "unclear", salaryLines: [{ fromMonth: "2026-12", amount: 40000, currency: "LKR" }] };
  await assert.rejects(() => register.create("EMP900", { ...document, personnelDocumentId: "D2" }, HR), /not found in this employee/);
  assert.equal((await register.create("EMP900", { ...document, personnelDocumentId: "D1" }, HR)).personnelDocumentId, "D1");
});

test("the job, working time, day rate and increment are read only when the letter states them", () => {
  const complete = read(`${LETTER}
Position: Junior Test Developer
Department: Design
Work Schedule: Monday to Saturday
Working Hours: 8:00 AM to 6:00 PM
Breaks: 1 hour in total
The full day rate is LKR 1,600 with effect from December 2026.
This includes an increment of LKR 10,000 from December 2026.`);
  assert.deepEqual([complete.jobTitle, complete.department, complete.workSchedule, complete.workingHours, complete.breaks],
    ["Junior Test Developer", "Design", "Monday to Saturday", "8:00 AM to 6:00 PM", "1 hour in total"]);
  assert.deepEqual([complete.fullDayRate.amount, complete.fullDayRate.currency, complete.fullDayRate.fromMonth, complete.increment.amount], ["1600", "LKR", "2026-12", "10000"]);

  const incomplete = read("Dear Ms. Nila Fictional,\nWe are pleased to offer you employment for the position of Test Developer with Example Company.");
  assert.equal(incomplete.jobTitle, "Test Developer");
  assert.deepEqual([incomplete.department, incomplete.workingHours, incomplete.breaks, incomplete.fullDayRate, incomplete.increment], ["", "", "", null, null]);
  // Two different day rates: neither is chosen.
  const two = read("The daily rate is LKR 1,000.\nThe full day rate is LKR 1,200.");
  assert.equal(two.fullDayRate, null);
  assert.equal(flagFor(two, "fullDayRate").level, "conflict");
});

test("a page that takes too long is reported, not thrown, so it can be asked for again", async () => {
  const { createCanvas } = require("@napi-rs/canvas");
  const canvas = createCanvas(600, 200);
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, 600, 200);
  context.fillStyle = "#000";
  context.font = "32px sans-serif";
  context.fillText("Monthly salary LKR 40,000", 20, 100);
  const bytes = canvas.toBuffer("image/png");
  const slow = await readDocumentPages(bytes, ".png", { timeoutMs: 1 });
  assert.deepEqual([slow.pages[0].timedOut, slow.pages[0].text, slow.pages[0].confidence], [true, "", 0]);
  // The next request starts a fresh reader and succeeds.
  const again = await readDocumentPages(bytes, ".png");
  assert.equal(again.pages[0].timedOut, undefined);
  assert.match(again.pages[0].text, /40,000/);
});
