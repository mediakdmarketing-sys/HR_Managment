import assert from "node:assert/strict";
import { test } from "node:test";
import { RESULT, classifyPreview, runBulkDeletion, summarize } from "../src/utils/bulkEmployeeDelete.js";

const direct = (allowed, extra = {}) => ({ directDelete: { allowed, blockers: [], ...extra }, categories: {} });
const isReauth = (failure) => failure?.code === "REAUTH_REQUIRED";
const isLinked = (failure) => failure?.code === "LINKED_RECORDS";
const describeFailure = (failure) => failure?.message || "failed";

test("a preview is eligible only when the server says nothing links to the profile", () => {
  const preview = classifyPreview({
    directDelete: { allowed: true, blockers: [] },
    categories: { PROFILE_PHOTO: { name: "Profile Photo", count: 1 }, NOTIFICATIONS: { name: "Notifications", count: 0 }, LOGIN_ACCESS: { name: "Login Access", count: 1 } },
  });
  assert.deepEqual(preview, { state: "eligible", removes: ["Employee profile", "Profile Photo: 1", "Sign-in account"] });
});

test("linked records block, and an unreadable or unexpected preview is never eligible", () => {
  const blocked = classifyPreview(direct(false, { reason: "Linked.", blockers: [{ id: "PAYROLL", name: "Payroll Records", count: 2 }] }));
  assert.equal(blocked.state, "blocked");
  assert.equal(blocked.reason, "Linked.");
  assert.deepEqual(blocked.blockers, [{ id: "PAYROLL", name: "Payroll Records", count: 2 }]);
  assert.equal(classifyPreview(null, "Network down").state, "unchecked");
  assert.equal(classifyPreview({}).state, "unchecked");
  assert.equal(classifyPreview({ directDelete: { allowed: "yes" } }).state, "unchecked");
  assert.equal(classifyPreview({ categories: {} }, "x").reason, "x");
});

test("employees are deleted one at a time and one failure does not stop or change the others", async () => {
  const order = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const { results, reauthNeeded } = await runBulkDeletion({
    ids: ["a", "b", "c", "d"],
    deleteOne: async (id) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      order.push(id);
      if (id === "b") throw Object.assign(new Error("Boom"), { code: "SERVER" });
      if (id === "c") throw { code: "LINKED_RECORDS", message: "Linked.", blockers: [{ id: "ATTENDANCE", name: "Attendance Records", count: 1 }] };
      return { success: true, complete: id !== "d" };
    },
    isReauth, isLinked, describeFailure,
  });
  assert.deepEqual(order, ["a", "b", "c", "d"]);
  assert.equal(maxInFlight, 1);
  assert.equal(reauthNeeded, false);
  assert.deepEqual(Object.fromEntries(Object.entries(results).map(([id, result]) => [id, result.status])), {
    a: RESULT.DELETED, b: RESULT.FAILED, c: RESULT.BLOCKED, d: RESULT.DELETED,
  });
  assert.equal(results.b.message, "Boom");
  assert.deepEqual(results.c.blockers, [{ id: "ATTENDANCE", name: "Attendance Records", count: 1 }]);
  assert.equal(results.d.partial, true); // deleted, but clean-up incomplete
  assert.deepEqual(summarize(results), { total: 4, deleted: 2, blocked: 1, failed: 1, not_processed: 0 });
});

test("an expired password stops the run: that employee and the rest are not processed, nothing else is called", async () => {
  const called = [];
  const { results, reauthNeeded } = await runBulkDeletion({
    ids: ["a", "b", "c"],
    deleteOne: async (id) => { called.push(id); if (id === "b") throw { code: "REAUTH_REQUIRED" }; return { success: true, complete: true }; },
    isReauth, isLinked, describeFailure,
  });
  assert.deepEqual(called, ["a", "b"]);
  assert.equal(reauthNeeded, true);
  assert.equal(results.a.status, RESULT.DELETED);
  assert.equal(results.b.status, RESULT.NOT_PROCESSED);
  assert.equal(results.c.status, RESULT.NOT_PROCESSED);
  assert.match(results.c.message, /Nothing was deleted/);
});

test("stop leaves the remaining employees untouched, and a repeated id is processed once", async () => {
  const called = [];
  let stop = false;
  const { results, stopped } = await runBulkDeletion({
    ids: ["a", "a", "b", "c"],
    deleteOne: async (id) => { called.push(id); stop = true; return { success: true, complete: true }; },
    shouldStop: () => stop,
    isReauth, isLinked, describeFailure,
  });
  assert.deepEqual(called, ["a"]);
  assert.equal(stopped, true);
  assert.deepEqual(Object.keys(results), ["a", "b", "c"]);
  assert.equal(results.b.status, RESULT.NOT_PROCESSED);
  assert.equal(results.c.status, RESULT.NOT_PROCESSED);
});

test("every status change is reported, starting with deleting", async () => {
  const seen = [];
  await runBulkDeletion({
    ids: ["a"], deleteOne: async () => ({ success: true, complete: true }), isReauth, isLinked, describeFailure,
    onResult: (id, result) => seen.push([id, result.status]),
  });
  assert.deepEqual(seen, [["a", "deleting"], ["a", "deleted"]]);
});
