// Salary terms screen helpers: wording, money, month labels and the rules that decide whether a
// confirmation can be sent. The server enforces the same rules; this only explains them to HR.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ACTION_LABELS, confirmationProblem, describeContractChange, disputedTerms, formatMoney, isDisputed, monthLabel, MIN_NOTE_LENGTH, needsContractAcknowledgement,
  reconfirmationProblem, SOURCE_TYPES, STATUS_LABELS, whenLabel,
} from "../src/utils/salaryTerms.js";

test("money and month labels", () => {
  assert.equal(formatMoney(40000, "LKR"), "LKR 40,000.00");
  assert.equal(formatMoney(30000.5, "LKR"), "LKR 30,000.50");
  assert.equal(formatMoney(null, "LKR"), "—");
  assert.equal(monthLabel("2026-11"), "November 2026");
  assert.equal(monthLabel("2026-12"), "December 2026");
  assert.equal(monthLabel("2026-13"), "—");
  assert.equal(monthLabel(undefined), "—");
});

test("only a difference or an unreadable contract needs the acknowledgement", () => {
  assert.equal(needsContractAcknowledgement({ outcome: "discrepancy" }), true);
  assert.equal(needsContractAcknowledgement({ outcome: "unreadable" }), true);
  for (const outcome of ["match", "no_contract"]) assert.equal(needsContractAcknowledgement({ outcome }), false);
  assert.equal(needsContractAcknowledgement(null), false);
});

test("a confirmation is blocked until the statements are made", () => {
  const match = { outcome: "match" };
  assert.match(confirmationProblem({ finalized: false }, match), /final/);
  assert.equal(confirmationProblem({ finalized: true }, match), "");
  const differs = { outcome: "discrepancy" };
  assert.match(confirmationProblem({ finalized: true, acknowledge: false, note: "x".repeat(40) }, differs), /reviewed the difference/);
  assert.match(confirmationProblem({ finalized: true, acknowledge: true, note: "short" }, differs), new RegExp(String(MIN_NOTE_LENGTH)));
  assert.match(confirmationProblem({ finalized: true, acknowledge: true, note: "         x " }, differs), new RegExp(String(MIN_NOTE_LENGTH)));
  assert.equal(confirmationProblem({ finalized: true, acknowledge: true, note: "Offer letter is the later document" }, differs), "");
});

test("the screen offers the server's document types and statuses", () => {
  assert.deepEqual(SOURCE_TYPES.map(([value]) => value), ["offerLetter", "employeeAgreement", "employmentAgreement", "employmentContract", "laterAmendment", "other"]);
  assert.deepEqual(Object.keys(STATUS_LABELS), ["candidate", "confirmed", "withdrawn"]);
});

test("only a confirmed salary whose standing is disputed is flagged", () => {
  const disputed = { status: "confirmed", standing: { state: "disputed" } };
  assert.equal(isDisputed(disputed), true);
  assert.equal(isDisputed({ status: "confirmed", standing: { state: "confirmed" } }), false);
  assert.equal(isDisputed({ status: "candidate", standing: null }), false);
  assert.equal(isDisputed({ status: "withdrawn" }), false);
  assert.equal(isDisputed(null), false);
  assert.deepEqual(disputedTerms([disputed, { status: "candidate" }]), [disputed]);
  assert.deepEqual(disputedTerms(undefined), []);
});

test("a contract change is described in plain words", () => {
  const edited = { kind: "edited", before: { amountText: "40,000.00", currency: "LKR" }, after: { amountText: "45,000.00", currency: "LKR" } };
  assert.equal(describeContractChange(edited), "A contract changed from 40,000.00 LKR to 45,000.00 LKR.");
  assert.equal(describeContractChange({ kind: "added", before: null, after: { amountText: "50,000", currency: "LKR" } }), "A contract was added stating 50,000 LKR.");
  assert.equal(describeContractChange({ kind: "removed", before: { amountText: "40,000", currency: "LKR" }, after: null }), "A contract that stated 40,000 LKR was removed.");
  assert.match(describeContractChange({ kind: "edited", before: { amountText: "40,000", currency: "LKR" }, after: { amountText: "", currency: "" } }), /no salary written/);
});

test("a re-confirmation needs the review tick and a written note", () => {
  assert.match(reconfirmationProblem({ acknowledge: false, note: "x".repeat(40) }), /reviewed the changed contract/);
  assert.match(reconfirmationProblem({ acknowledge: true, note: "short" }), new RegExp(String(MIN_NOTE_LENGTH)));
  assert.match(reconfirmationProblem({ acknowledge: true, note: "   padded    " }), new RegExp(String(MIN_NOTE_LENGTH)));
  assert.equal(reconfirmationProblem({ acknowledge: true, note: "The offer letter still governs" }), "");
});

test("history labels cover every audit action and times are shown in New York time", () => {
  for (const action of ["salary.candidate.created", "salary.candidate.edited", "salary.confirmed", "salary.reconfirmed", "salary.withdrawn"]) assert.ok(ACTION_LABELS[action], action);
  assert.equal(whenLabel("2026-12-17T20:05:00.000Z"), "2026-12-17 3:05 PM New York time");
  assert.equal(whenLabel("2026-07-01T16:00:00.000Z"), "2026-07-01 12:00 PM New York time");
  assert.equal(whenLabel(""), "—");
  assert.equal(whenLabel("not a date"), "—");
});

test("source labels, signed statuses and the effective date helpers", async () => {
  const { SIGNED_STATUSES, effectiveDateOf, signedStatusLabel, sourceTypeLabel, startsMidMonth } = await import("../src/utils/salaryTerms.js");
  assert.deepEqual(SIGNED_STATUSES.map(([value]) => value), ["signed", "accepted", "unsigned", "unclear"]);
  assert.equal(signedStatusLabel("accepted"), "Accepted");
  assert.equal(signedStatusLabel(undefined), "Not recorded");
  assert.equal(sourceTypeLabel("laterAmendment"), "Later signed amendment");
  assert.equal(sourceTypeLabel("hrDecision"), "HR decision (earlier entry)");
  assert.equal(effectiveDateOf({ effectiveFromMonth: "2026-12", source: {} }), "2026-12-01");
  assert.equal(effectiveDateOf({ effectiveFromMonth: "2026-12", source: { effectiveDate: "2026-12-15" } }), "2026-12-15");
  assert.equal(startsMidMonth({ effectiveFromMonth: "2026-12", source: {} }), false);
  assert.equal(startsMidMonth({ effectiveFromMonth: "2026-12", source: { effectiveDate: "2026-12-01" } }), false);
  assert.equal(startsMidMonth({ effectiveFromMonth: "2026-12", source: { effectiveDate: "2026-12-15" } }), true);
});
