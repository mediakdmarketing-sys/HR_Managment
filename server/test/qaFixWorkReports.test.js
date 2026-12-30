// QA fixes W-2 (empty / future-month reports), W-3 (a reason is required) and W-4 (malformed ids).
import assert from "node:assert/strict";
import { before, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const database = createFakeFirestore();
let reports;

before(async () => {
  mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore: database, firebaseAuth: {}, storageBucket: {}, admin: {} } });
  mock.module(new URL("../services/auditService.js", import.meta.url).href, { namedExports: { logAudit: async () => {}, writeAuditEntry: async () => true } });
  reports = await import("../services/workReportService.js");
});

const bad = { statusCode: 400 };
const submitted = async (employeeId, month = 3) => {
  const draft = await reports.createWorkReportService({ employeeId, month, year: 2026, summary: "Work done" });
  await reports.submitWorkReportService(draft.id, "HR");
  return draft;
};

test("W-2: a report cannot be created already submitted with nothing in it", async () => {
  await assert.rejects(() => reports.createWorkReportService({ employeeId: "w1", month: 2, year: 2026, submitted: true }), bad);
  await assert.rejects(() => reports.createWorkReportService({ employeeId: "w1", month: 2, year: 2026, summary: "   ", submitted: true }), bad);
  const ok = await reports.createWorkReportService({ employeeId: "w1", month: 2, year: 2026, summary: "Done", submitted: true });
  assert.equal(ok.status, "Submitted");
});

test("W-2: a month that has not started yet is refused", () => {
  const now = new Date("2026-12-16T10:00:00Z");
  assert.doesNotThrow(() => reports.checkPeriod(12, 2026, now));
  assert.doesNotThrow(() => reports.checkPeriod(1, 2026, now));
  assert.throws(() => reports.checkPeriod(1, 2027, now), bad);
  assert.throws(() => reports.checkPeriod(12, 2030, now), bad);
  // 14 hours ahead of UTC it is already the 1st of the next month somewhere.
  assert.doesNotThrow(() => reports.checkPeriod(1, 2027, new Date("2026-12-31T12:00:00Z")));
});

test("W-3: rejecting or asking for corrections needs a reason; approving does not", async () => {
  const rejected = await submitted("w2");
  await assert.rejects(() => reports.reviewWorkReportService(rejected.id, { status: "Rejected" }, "HR"), bad);
  await assert.rejects(() => reports.reviewWorkReportService(rejected.id, { status: "Rejected", reviewComments: "   " }, "HR"), bad);
  const done = await reports.reviewWorkReportService(rejected.id, { status: "Rejected", reviewComments: "  Wrong month  " }, "HR");
  assert.equal(done.reviewComments, "Wrong month");

  // Reopening keeps the earlier reason when no new one is given.
  const reopened = await reports.reviewWorkReportService(rejected.id, { status: "Needs Revision" }, "HR");
  assert.equal(reopened.status, "Needs Revision");
  assert.equal(reopened.reviewComments, "Wrong month");

  const revision = await submitted("w3");
  await assert.rejects(() => reports.reviewWorkReportService(revision.id, { status: "Needs Revision" }, "HR"), bad);
  assert.equal((await reports.reviewWorkReportService(revision.id, { status: "Needs Revision", reviewComments: "Add hours" }, "HR")).status, "Needs Revision");

  const approved = await submitted("w4");
  assert.equal((await reports.reviewWorkReportService(approved.id, { status: "Approved" }, "HR")).status, "Approved");
});

test("W-4: a malformed report id is Not found, never a server error", async () => {
  for (const id of ["..%2Fsecrets", "../x", "a/b", "", "x".repeat(300), undefined]) {
    assert.equal(await reports.getWorkReportService(id), null, `get ${id}`);
    await assert.rejects(() => reports.reviewWorkReportService(id, { status: "Approved" }, "HR"), { statusCode: 404 });
    await assert.rejects(() => reports.deleteWorkReportService(id, "HR"), { statusCode: 404 });
    await assert.rejects(() => reports.submitWorkReportService(id, "HR"), { statusCode: 404 });
  }
});
