import test from "node:test";
import assert from "node:assert/strict";
import { leaveDayDates, paidCulturalDates } from "../src/utils/attendanceMonth.js";

const request = (date, over = {}) => ({ employeeId: "e1", type: "Cultural holiday", status: "Approved", leaveAllocation: [{ date, paid: true }], ...over });

test("only paid cultural holidays of the employee count, two a year at most", () => {
  const requests = [
    request("2026-12-09"), request("2026-12-07"), request("2026-12-08"), request("2027-01-05"),
    request("2026-12-10", { type: "Personal Leave" }), request("2026-12-11", { status: "Pending" }), request("2026-12-12", { employeeId: "e2" }),
    request("2026-12-14", { leaveAllocation: [{ date: "2026-12-14", paid: false }] }),
  ];
  assert.deepEqual(paidCulturalDates(requests, "e1"), ["2026-12-07", "2026-12-08", "2027-01-05"]);
});

test("a paid cultural holiday without a record is not a Leave Day; Personal Leave days still are", () => {
  const days = ["2026-12-07", "2026-12-10", "2026-12-25"].map((date) => ({ date, record: null }));
  assert.deepEqual(leaveDayDates(days, { today: "2026-12-31", joiningDate: "2026-08-01", paidDates: ["2026-12-07"] }), ["2026-12-10"]);
  // Before three months the fixed holiday is unpaid too.
  assert.deepEqual(leaveDayDates(days, { today: "2026-12-31", joiningDate: "2026-11-01" }), ["2026-12-07", "2026-12-10", "2026-12-25"]);
});
