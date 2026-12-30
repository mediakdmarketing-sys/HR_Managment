import assert from "node:assert/strict";
import { test } from "node:test";
import {
  confirmationText, interviewEmailLabel, localInputToIso, selectedLabel, shortlistedIds, toggleId, topRankedIds,
} from "../src/utils/applicantRanking.js";

const applicants = [
  { candidateId: "b", rank: 2, applicationStatus: "To Be Reviewed" },
  { candidateId: "a", rank: 1, applicationStatus: "Shortlisted" },
  { candidateId: "c", rank: 3, applicationStatus: "shortlisted" },
  { candidateId: "x", rank: null, applicationStatus: "Shortlisted" },
];

test("Top N picks ranked applicants in rank order and never unanalysed ones", () => {
  assert.deepEqual(topRankedIds(applicants, 2), ["a", "b"]);
  assert.deepEqual(topRankedIds(applicants, 100), ["a", "b", "c"]);
  assert.deepEqual(topRankedIds(null, 5), []);
});

test("select all shortlisted includes unranked shortlisted applicants", () => {
  assert.deepEqual(shortlistedIds(applicants), ["a", "c", "x"]);
});

test("toggling and the selected label", () => {
  assert.deepEqual(toggleId(["a"], "b"), ["a", "b"]);
  assert.deepEqual(toggleId(["a", "b"], "a"), ["b"]);
  assert.equal(selectedLabel(1), "Selected: 1 Candidate");
  assert.equal(selectedLabel(12), "Selected: 12 Candidates");
});

test("interview email label never claims delivery that was not reported", () => {
  assert.equal(interviewEmailLabel(null), "Not sent");
  assert.equal(interviewEmailLabel({ status: "Draft" }), "Draft");
  assert.equal(interviewEmailLabel({ status: "Sent" }), "Sent");
  assert.equal(interviewEmailLabel({ status: "Sent", respondedAt: "2026-11-24T00:00:00Z" }), "Replied");
  assert.equal(interviewEmailLabel({ status: "Failed", respondedAt: "2026-11-24T00:00:00Z" }), "Failed");
});

test("confirmation text matches the specification", () => {
  assert.equal(confirmationText(10), "You are about to send an interview invitation to 10 candidates. Continue?");
  assert.equal(confirmationText(1), "You are about to send an interview invitation to 1 candidate. Continue?");
  assert.match(confirmationText(3), /interview invitation to 3 candidates/);
});

test("datetime-local values become ISO instants", () => {
  assert.equal(localInputToIso(""), null);
  assert.equal(localInputToIso("not a date"), null);
  assert.match(localInputToIso("2026-12-01T10:00"), /^2026-1[12]-\d\dT\d\d:\d\d:00\.000Z$/);
});
