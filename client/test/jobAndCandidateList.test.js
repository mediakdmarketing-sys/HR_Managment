import assert from "node:assert/strict";
import test from "node:test";
import { filterJobs, jobStatusOf, sortJobs } from "../src/utils/jobList.js";
import { buildCandidateRows, candidateStatusCounts, filterCandidateRows, sortCandidateRows } from "../src/utils/candidateList.js";

const jobs = [
  { id: "a", title: "Designer", status: "Open", department: "Creative", createdAt: "2026-01-01" },
  { id: "b", title: "Accountant", status: "Closed", createdAt: "2026-03-01" },
  { id: "c", title: "Developer", createdAt: "2026-02-01", location: "Colombo" },
];

test("a job without a status is Open; filters search title, department and location", () => {
  assert.equal(jobStatusOf(jobs[2]), "Open");
  assert.deepEqual(filterJobs(jobs, { status: "Closed" }).map((j) => j.id), ["b"]);
  assert.deepEqual(filterJobs(jobs, { query: "colombo" }).map((j) => j.id), ["c"]);
  assert.deepEqual(filterJobs(jobs, { query: "creative", status: "Open" }).map((j) => j.id), ["a"]);
});

test("jobs sort by newest, title or number of applications", () => {
  assert.deepEqual(sortJobs(jobs, "newest").map((j) => j.id), ["b", "c", "a"]);
  assert.deepEqual(sortJobs(jobs, "title").map((j) => j.id), ["b", "a", "c"]);
  assert.deepEqual(sortJobs(jobs, "applicants", (j) => ({ a: 1, b: 0, c: 5 })[j.id]).map((j) => j.id), ["c", "a", "b"]);
});

const candidates = [
  { id: "x", name: "Ann Able", email: "ann@example.test", status: "Shortlisted", createdAt: "2026-01-01" },
  { id: "y", name: "", email: "bob@example.test", createdAt: "2026-02-01" },
  { id: "z", name: "Cy Dee", email: "cy@example.test", status: "Hired", createdAt: "2026-03-01" },
];
const applications = [
  { id: "1", candidateId: "x", jobId: "a", status: "Shortlisted", appliedAt: "2026-04-01" },
  { id: "2", candidateId: "x", jobId: "gone", appliedAt: "2026-05-01" },
  { id: "3", candidateId: "z", jobId: "c", status: "Rejected", appliedAt: "2026-02-15" },
];
const aiResults = [{ candidateId: "x", jobId: "a", status: "Completed", score: 82 }];

test("candidate rows join jobs, latest application date, AI score and their applications' statuses", () => {
  const rows = buildCandidateRows({ candidates, applications, jobs, aiResults });
  const ann = rows.find((r) => r.id === "x");
  assert.equal(ann.aiScore, 82);
  assert.equal(ann.appliedAt, "2026-05-01");
  assert.equal(ann.positions.find((p) => p.jobId === "gone").missing, true);
  assert.deepEqual(ann.statuses, ["Shortlisted", "Pending"]);
  assert.deepEqual(rows.find((r) => r.id === "y").statuses, ["No application"]);
  assert.deepEqual(rows.find((r) => r.id === "z").statuses, ["Rejected"], "the candidate record's old status is not shown");
  assert.equal(rows.find((r) => r.id === "y").aiScore, null);
  assert.deepEqual(candidateStatusCounts(rows), { all: 3, Shortlisted: 1, Pending: 1, "No application": 1, Rejected: 1 });
});

test("candidates filter by search, status and job, and sort without treating no score as 0", () => {
  const rows = buildCandidateRows({ candidates, applications, jobs, aiResults });
  assert.deepEqual(filterCandidateRows(rows, { query: "designer" }).map((r) => r.id), ["x"]);
  assert.deepEqual(filterCandidateRows(rows, { status: "Rejected" }).map((r) => r.id), ["z"]);
  assert.deepEqual(filterCandidateRows(rows, { status: "Shortlisted", jobId: "gone" }).map((r) => r.id), [], "with a job chosen, that job's status counts");
  assert.deepEqual(filterCandidateRows(rows, { jobId: "none" }).map((r) => r.id), ["y"]);
  assert.deepEqual(filterCandidateRows(rows, { jobId: "c" }).map((r) => r.id), ["z"]);
  assert.deepEqual(sortCandidateRows(rows, "score").map((r) => r.id)[0], "x");
  assert.deepEqual(sortCandidateRows(rows, "name").map((r) => r.id), ["x", "y", "z"]);
  assert.deepEqual(sortCandidateRows(rows, "newest").map((r) => r.id), ["x", "z", "y"]);
});
