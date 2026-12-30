// One status for each application, shown the same everywhere; and plain-language messages.
import assert from "node:assert/strict";
import test from "node:test";
import { buildApplicationRows } from "../src/utils/applicationList.js";
import { buildCandidateRows } from "../src/utils/candidateList.js";
import { APPLICATION_STATUSES, displayStatus, statusFilters } from "../src/utils/applicationStatus.js";
import { errorMessage, friendlyMessage, GENERIC_ERROR } from "../src/utils/friendlyMessage.js";

test("older stored values map to the four statuses without being invented", () => {
  assert.deepEqual(APPLICATION_STATUSES, ["Pending", "Shortlisted", "Rejected", "Interview"]);
  assert.deepEqual(["", "New", "To Be Reviewed", "pending", "shortlisted", "Hired", undefined].map(displayStatus), ["Pending", "Pending", "Pending", "Pending", "Shortlisted", "Hired", "Pending"]);
  assert.deepEqual(statusFilters({ all: 3, Hired: 2, "No application": 1 }), ["Pending", "Shortlisted", "Rejected", "Interview", "Hired"]);
});

test("the Applications list and the Candidates list show the same status for every application", () => {
  const jobs = [{ id: "a", title: "Analyst" }, { id: "d", title: "Developer" }];
  const candidates = [{ id: "c1", name: "Sam Fictional", status: "Interview" }];
  for (const [first, second] of [["Shortlisted", "Rejected"], ["Pending", "Interview"], ["To Be Reviewed", "Shortlisted"]]) {
    const applications = [{ id: "1", candidateId: "c1", jobId: "a", status: first }, { id: "2", candidateId: "c1", jobId: "d", status: second }];
    const applicants = buildApplicationRows({ applications, candidates, jobs });
    const [candidate] = buildCandidateRows({ applications, candidates, jobs });
    assert.deepEqual(candidate.positions.map((row) => [row.applicationId, row.status]), applicants.map((row) => [row.id, row.status]), `${first} / ${second}`);
  }
});

test("technical errors are replaced by plain guidance; ordinary explanations are kept", () => {
  for (const technical of [
    "9 FAILED_PRECONDITION: The query requires an index", "Cannot read properties of undefined (reading 'id')", "connect ECONNREFUSED 127.0.0.1:465",
    "Firebase: Error (auth/internal-error).", "Invalid key AIzaSyA-fictional-key-000000", "TypeError: x\n    at run (/srv/app.js:10:3)", "[object Object]",
  ]) assert.equal(friendlyMessage(technical), GENERIC_ERROR, technical);
  assert.equal(friendlyMessage("Network Error"), "We couldn't reach the server. Check your connection and try again.");
  assert.equal(friendlyMessage("Request failed with status code 403"), "You don't have permission to do that.");
  assert.equal(friendlyMessage("Request failed with status code 502", "Not saved."), "Not saved.");
  assert.equal(friendlyMessage("Enter a valid email address"), "Enter a valid email address");
  assert.equal(errorMessage({ response: { data: { message: "A candidate with this email already exists" } } }, "x"), "A candidate with this email already exists");
  assert.equal(errorMessage({ response: { data: {} }, message: "Request failed with status code 500" }, "Not saved."), "Not saved.");
});
