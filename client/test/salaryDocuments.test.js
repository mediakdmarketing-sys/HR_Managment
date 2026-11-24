// Client helpers of the salary document register and the discrepancy resolution (3A.3.2).
import assert from "node:assert/strict";
import { test } from "node:test";
import { DOCUMENT_TYPES, EMPTY_DOCUMENT_FORM, PROBLEM_LABELS, documentToForm, documentTypeLabel, resolutionProblem, toDocumentInput, toResolutionInput } from "../src/utils/salaryDocuments.js";
import { cleanDocumentInput } from "../../server/services/salaryDocumentService.js";
import { DOCUMENT_TYPES as SERVER_TYPES, PROBLEM_LABELS as SERVER_PROBLEMS } from "../../server/utils/salaryDocumentPriority.js";

const form = (over = {}) => ({ choice: "", type: "", contractId: "", documentId: "", description: "", reference: "", documentDate: "", signedOn: "", amount: "", currency: "LKR", reason: "", ...over });
const complete = form({ type: "offerLetter", reference: "OL-1", documentDate: "2026-11-05", amount: "40,000.00", reason: "The signed offer letter governs" });

test("the client offers exactly the server's document types and labels every reason the server can give", () => {
  assert.deepEqual(DOCUMENT_TYPES.map(([value]) => value).sort(), [...SERVER_TYPES].sort());
  assert.deepEqual(Object.keys(PROBLEM_LABELS).sort(), Object.keys(SERVER_PROBLEMS).sort());
  assert.equal(documentTypeLabel("employmentContract"), "Employment Contract");
  assert.equal(documentTypeLabel("nonsense"), "Document");
});

test("nothing is pre-selected: the form says what is still missing, in order", () => {
  assert.match(resolutionProblem(form()), /Select which signed document/);
  assert.match(resolutionProblem(form({ type: "other" })), /Describe/);
  assert.match(resolutionProblem({ ...complete, reference: " " }), /reference/);
  assert.match(resolutionProblem({ ...complete, documentDate: "" }), /date/);
  assert.match(resolutionProblem({ ...complete, amount: "" }), /monthly amount/);
  assert.match(resolutionProblem({ ...complete, currency: "rs" }), /3-letter/);
  assert.match(resolutionProblem({ ...complete, reason: "short" }), /10 characters/);
  assert.equal(resolutionProblem(complete), "");
  assert.equal(resolutionProblem({ ...complete, contractId: "c1", amount: "" }), "", "the amount of a saved contract is not asked for");
});

test("a saved contract or register document supplies its own amount: none is sent", () => {
  const typed = toResolutionInput(complete, 3, "2026-12");
  assert.deepEqual([typed.version, typed.month, typed.authoritativeAmount, typed.authoritativeCurrency], [3, "2026-12", "40,000.00", "LKR"]);
  for (const source of [{ contractId: "c1" }, { documentId: "d1" }]) {
    const read = toResolutionInput({ ...complete, ...source }, 3, "2026-12");
    assert.equal("authoritativeAmount" in read, false);
    assert.equal("authoritativeCurrency" in read, false);
  }
});

test("the register form produces a body the server accepts, and an existing document round-trips", () => {
  const filled = { ...EMPTY_DOCUMENT_FORM, reference: "EC-1", issueDate: "2026-12-01", effectiveDate: "2026-12-01", identityConfirmed: true, lines: [{ fromMonth: "2026-12", toMonth: "", amount: "45000", currency: "lkr", allInclusive: "yes" }] };
  const cleaned = cleanDocumentInput(toDocumentInput(filled), { today: "2026-12-18" });
  assert.equal(cleaned.salaryLines[0].amount, 45000);
  assert.equal(cleaned.salaryLines[0].currency, "LKR");
  const again = toDocumentInput(documentToForm({ ...cleaned, identityConfirmed: { by: "HR" }, relationship: { kind: "standalone" } }));
  assert.deepEqual(cleanDocumentInput(again, { today: "2026-12-18" }).salaryLines, cleaned.salaryLines);
});
