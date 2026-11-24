import assert from "node:assert/strict";
import test from "node:test";
import { assessmentOutcome, percentOf } from "../src/utils/assessmentScore.js";

const submitted = (grade, extra = {}) => ({ status: "Submitted", grade, attempts: [{ submittedAt: "2026-12-01T10:00:00.000Z", unanswered: [] }], ...extra });

test("a score is shown only for a submitted and fully marked assessment", () => {
  const done = assessmentOutcome(submitted({ total: 7, max: 9, writtenPending: 0 }));
  assert.deepEqual([done.state, done.score, done.max, done.percent, done.completedAt], ["completed", 7, 9, 77.8, "2026-12-01T10:00:00.000Z"]);
  const waiting = assessmentOutcome(submitted({ total: 3, max: 9, writtenPending: 1 }));
  assert.deepEqual([waiting.state, waiting.score, waiting.percent], ["marking", null, null]);
  const screening = assessmentOutcome(submitted({ total: 0, max: 0, writtenPending: 0 }));
  assert.deepEqual([screening.state, screening.score, screening.max, screening.percent], ["completed", null, null, null]);
});

test("not assigned, pending, incomplete and cancelled never carry a score", () => {
  const cases = [
    [null, "none"],
    [{ status: "Assigned", attempts: [], linkState: "Active" }, "pending"],
    [{ status: "In progress", attempts: [{ startedAt: "x" }] }, "incomplete"],
    [{ status: "Assigned", attempts: [], linkState: "Expired" }, "incomplete"],
    [{ status: "Cancelled", attempts: [] }, "cancelled"],
  ];
  for (const [assessment, state] of cases) {
    const outcome = assessmentOutcome(assessment);
    assert.deepEqual([outcome.state, outcome.score, outcome.percent], [state, null, null]);
  }
  assert.equal(percentOf(0, 0), null);
});
