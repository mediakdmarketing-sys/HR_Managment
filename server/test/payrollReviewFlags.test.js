import assert from "node:assert/strict";
import test from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";
import { flagPayrollReview, reviewReason } from "../services/payrollReviewFlags.js";

const records = {
  "E_2026-11": { employeeId: "E", period: "2026-11", paymentStatus: "Paid", total: 1 },
  "E_2026-12": { employeeId: "E", period: "2026-12", paymentStatus: "Unpaid", total: 2 },
  "E_2027-01": { employeeId: "E", period: "2027-01", paymentStatus: "Unpaid", total: 3 },
  "F_2026-12": { employeeId: "F", period: "2026-12", paymentStatus: "Unpaid", total: 4 },
};
const world = () => createFakeFirestore({ payrollRecords: structuredClone(records) });

test("only the employee's unpaid months in scope are marked, and no figure changes", async () => {
  const database = world();
  assert.deepEqual(await flagPayrollReview(database, { employeeId: "E", months: ["2026-11", "2026-12"], kind: "attendance", by: "HR" }), ["2026-12"]);
  const stored = database.dump("payrollRecords");
  assert.equal(stored["E_2026-12"].total, 2);
  assert.equal(stored["E_2026-12"].recalculationRequired.reason, "Attendance changed");
  assert.equal(stored["E_2026-11"].recalculationRequired, undefined);
  assert.equal(stored["E_2027-01"].recalculationRequired, undefined);
  assert.equal(stored["F_2026-12"].recalculationRequired, undefined);
});

test("a second kind of change is added to the first, so the reason stays accurate", async () => {
  const database = world();
  await flagPayrollReview(database, { employeeId: "E", from: "2027-01", kind: "attendance" });
  await flagPayrollReview(database, { employeeId: "E", from: "2027-01", kind: "leave" });
  const flag = database.dump("payrollRecords")["E_2027-01"].recalculationRequired;
  assert.equal(flag.reason, "Attendance and leave changed");
  assert.equal(flag.changes.length, 2);
  assert.equal(reviewReason([{ kind: "leave" }]), "Leave changed");
});
