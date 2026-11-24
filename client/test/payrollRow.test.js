import test from "node:test";
import assert from "node:assert/strict";
import { PAYMENT_FILTERS, reviewNeeded, rowState } from "../src/utils/payrollRow.js";

const draftPay = { payableSeconds: 32400, shortfallSeconds: 3600, total: 1000 };
const record = { payBasis: "hours-v1", payableSeconds: 32400, shortfallSeconds: 0, total: 1000, paymentStatus: "Unpaid" };

test("each row gets one status from the server's answer", () => {
  assert.equal(rowState({ record: null }).key, "empty");
  assert.equal(rowState({ record: null, draftPay }).key, "draft");
  assert.equal(rowState({ record: null, draftPay: { ...draftPay, total: null } }).key, "rate");
  assert.equal(rowState({ record }).key, "ready");
  assert.equal(rowState({ record, paymentHold: "Attendance changed." }).key, "hold");
  assert.equal(rowState({ record, attendanceConflictDates: ["2026-11-02"] }).hold, "Attendance conflict on 2026-11-02. Resolve it in Attendance.");
  // A paid record is never held again.
  assert.equal(rowState({ record: { ...record, paymentStatus: "Paid" }, paymentHold: "x" }).key, "paid");
});

test("hours come from the calculation, the saved figures or the draft; old records show none", () => {
  const system = { source: "system", calculation: { payableSeconds: 3600, requiredSeconds: 32400 } };
  assert.deepEqual([rowState({ record: system }).paidSeconds, rowState({ record: system }).shortSeconds], [3600, 28800]);
  assert.equal(rowState({ record: null, draftPay }).shortSeconds, 3600);
  const old = rowState({ record: { fullDays: 20, total: 1 } });
  assert.deepEqual([old.oldBasis, old.paidSeconds, old.shortSeconds], [true, undefined, undefined]);
});

test("status filters: Unpaid keeps everyone not yet paid", () => {
  const people = [{ record: null, draftPay: { ...draftPay, total: null } }, { record }, { record: { ...record, paymentStatus: "Paid" } }];
  assert.deepEqual(PAYMENT_FILTERS.map((filter) => [filter.id, people.filter(filter.matches).length]), [["All payment statuses", 3], ["Needs attention", 1], ["Review required", 0], ["Not prepared", 1], ["Unpaid", 2], ["Paid", 1]]);
});

test("a saved, unpaid month that changed needs review; a paid or unsaved one does not", () => {
  const flagged = { ...record, recalculationRequired: { reason: "Leave changed", at: "2026-12-28T00:00:00Z" } };
  assert.equal(reviewNeeded({ record: flagged }).reason, "Leave changed");
  assert.equal(reviewNeeded({ record: { ...flagged, paymentStatus: "Paid" } }), null);
  assert.equal(reviewNeeded({ record: null }), null);
  assert.equal(reviewNeeded({ record }), null);
});
