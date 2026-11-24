import assert from "node:assert/strict";
import test from "node:test";
import {
  aiScoreFor, buildApplicationRows, filterApplicationRows, sortApplicationRows, statusCounts, statusOptions,
} from "../src/utils/applicationList.js";

const jobs = [{ id: "dev", title: "Software Developer" }, { id: "qa", title: "QA Engineer", status: "Closed" }];
const candidates = [
  { id: "ann", name: "Ann Able", email: "ann@example.test", phone: "+15550001", resumeAttachmentId: "att-ann" },
  { id: "ben", name: "", email: "ben@example.test" },
];
const applications = [
  { id: "a1", candidateId: "ann", jobId: "dev", status: "Shortlisted", appliedAt: "2026-11-02T00:00:00Z" },
  { id: "a2", candidateId: "ben", jobId: "qa", appliedAt: "2026-11-05T00:00:00Z" },
  { id: "a3", candidateId: "ghost", jobId: "removed", status: "Rejected", appliedAt: "2026-11-01T00:00:00Z" },
  { id: "a4", candidateId: "ann", status: "Interview", appliedAt: "2026-11-03T00:00:00Z" },
];
const aiResults = [
  { candidateId: "ann", jobId: "dev", status: "Completed", score: 81, analyzedAt: "2026-11-02T01:00:00Z" },
  { candidateId: "ben", status: "Completed", result: { jobMatches: [{ jobTitle: "qa engineer", matchScore: 64 }] }, analyzedAt: "2026-11-06T00:00:00Z" },
  { candidateId: "ben", jobId: "qa", status: "Failed", score: 99 },
];

const rows = buildApplicationRows({ applications, candidates, jobs, aiResults });
const byId = Object.fromEntries(rows.map((row) => [row.id, row]));

test("each application is joined with its own candidate, job and CV", () => {
  assert.equal(byId.a1.name, "Ann Able");
  assert.equal(byId.a1.jobTitle, "Software Developer");
  assert.equal(byId.a1.cvAttachmentId, "att-ann");
  assert.equal(byId.a2.cvAttachmentId, null, "no CV is never shown as a CV");
  assert.equal(byId.a3.candidate, null);
  assert.equal(byId.a3.jobMissing, true, "a deleted job is not a general application");
  assert.equal(byId.a4.job, null);
  assert.equal(byId.a4.jobMissing, false);
});

test("a missing or older 'not reviewed' status shows as Pending; four statuses can be chosen", () => {
  assert.equal(byId.a2.status, "Pending");
  assert.deepEqual(statusOptions("Pending"), ["Pending", "Shortlisted", "Rejected", "Interview"]);
  assert.ok(statusOptions("Hired").includes("Hired"), "an older stored status stays visible");
});

test("AI score uses only completed analyses for the job; otherwise none", () => {
  assert.equal(byId.a1.aiScore, 81);
  assert.equal(byId.a2.aiScore, 64, "falls back to the job match in a completed CV analysis");
  assert.equal(byId.a4.aiScore, null, "no job, no job score");
  assert.equal(aiScoreFor(aiResults, "ann", { id: "qa", title: "QA Engineer" }), null);
});

test("search, status and job filters", () => {
  const ids = (filters) => filterApplicationRows(rows, filters).map((row) => row.id).sort();
  assert.deepEqual(ids({ query: "ann@" }), ["a1", "a4"]);
  assert.deepEqual(ids({ query: "qa eng" }), ["a2"]);
  assert.deepEqual(ids({ query: "5550001" }), ["a1", "a4"]);
  assert.deepEqual(ids({ status: "Pending" }), ["a2"]);
  assert.deepEqual(ids({ jobId: "dev" }), ["a1"]);
  assert.deepEqual(ids({ jobId: "none" }), ["a4"]);
  assert.deepEqual(ids({}), ["a1", "a2", "a3", "a4"]);
});

test("sorting; unscored applicants go last when sorting by score", () => {
  assert.deepEqual(sortApplicationRows(rows, "newest").map((row) => row.id), ["a2", "a4", "a1", "a3"]);
  assert.deepEqual(sortApplicationRows(rows, "oldest").map((row) => row.id), ["a3", "a1", "a4", "a2"]);
  assert.deepEqual(sortApplicationRows(rows, "score").map((row) => row.id), ["a1", "a2", "a4", "a3"]);
  assert.deepEqual(statusCounts(rows), { all: 4, Shortlisted: 1, Pending: 1, Rejected: 1, Interview: 1 });
});
