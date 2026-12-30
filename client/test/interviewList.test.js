import assert from "node:assert/strict";
import test from "node:test";
import { allowedActions, invitationOutdated, matchesFilter, sortInterviews } from "../src/utils/interviewList.js";

const NOW = Date.parse("2026-11-26T12:00:00.000Z");
const future = { id: "f", status: "Scheduled", scheduledAt: "2026-12-01T05:00:00.000Z", candidateId: "a", invitation: { status: "Sent", scheduledAtSent: "2026-12-01T05:00:00.000Z" } };
const moved = { id: "m", status: "Rescheduled", scheduledAt: "2026-12-02T05:00:00.000Z", candidateId: "b", invitation: { status: "Sent", scheduledAtSent: "2026-12-01T05:00:00.000Z" } };
const failed = { id: "x", status: "Scheduled", scheduledAt: "2026-11-30T05:00:00.000Z", candidateId: "c", invitation: { status: "Failed", reason: "SMTP 550" } };
const past = { id: "p", status: "Completed", scheduledAt: "2026-11-20T05:00:00.000Z", candidateId: "d", invitation: { status: "Failed" } };
const cancelled = { id: "c", status: "Cancelled", scheduledAt: "2026-12-05T05:00:00.000Z" };
const all = [past, cancelled, future, moved, failed];

test("filters use the real interview and invitation data", () => {
  const ids = (filter) => all.filter((row) => matchesFilter(row, filter, NOW)).map((row) => row.id).sort();
  assert.deepEqual(ids("upcoming"), ["f", "m", "x"]);
  assert.deepEqual(ids("scheduled"), ["f", "m", "x"]);
  assert.deepEqual(ids("completed"), ["p"]);
  assert.deepEqual(ids("cancelled"), ["c"]);
  assert.deepEqual(ids("invitation-failed"), ["x"], "an ended interview's failed invitation is not a problem to act on");
  assert.deepEqual(ids("invitation-outdated"), ["m"]);
  assert.equal(ids("all").length, 5);
  assert.equal(invitationOutdated(future), false);
  assert.equal(invitationOutdated(moved), true);
});

test("upcoming interviews come first, soonest first; then past ones, newest first", () => {
  assert.deepEqual(sortInterviews(all, NOW).map((row) => row.id), ["x", "f", "m", "c", "p"]);
});

test("ended interviews offer no edit, reschedule, cancel or invitation actions", () => {
  for (const row of [past, cancelled, { ...future, status: "No-show" }]) {
    const actions = allowedActions(row, NOW);
    assert.deepEqual([actions.edit, actions.reschedule, actions.cancel, actions.invite, actions.complete], [false, false, false, false, false], row.status);
  }
  const active = allowedActions(future, NOW);
  assert.deepEqual([active.edit, active.cancel, active.invite, active.complete, active.beforeStart], [true, true, true, true, true]);
  assert.equal(allowedActions({ ...future, candidateId: null }, NOW).invite, false, "no candidate, no invitation");
});

test("QA B-11: an interview still Scheduled long after it started is flagged as needing an outcome", async () => {
  const { needsOutcome, matchesFilter } = await import("../src/utils/interviewList.js");
  const now = Date.parse("2026-12-16T10:00:00Z");
  const old = { status: "Scheduled", scheduledAt: "2026-12-05T10:00:00Z" };
  assert.equal(needsOutcome(old, now), true);
  assert.equal(matchesFilter(old, "needs-outcome", now), true);
  assert.equal(needsOutcome({ ...old, status: "Rescheduled" }, now), true);
  assert.equal(needsOutcome({ ...old, status: "Completed" }, now), false);
  assert.equal(needsOutcome({ status: "Scheduled", scheduledAt: "2026-12-16T08:30:00Z" }, now), false, "inside the grace period");
  assert.equal(needsOutcome({ status: "Scheduled", scheduledAt: "2026-12-20T10:00:00Z" }, now), false, "future");
  assert.equal(needsOutcome({ status: "Scheduled" }, now), false, "no date");
});
