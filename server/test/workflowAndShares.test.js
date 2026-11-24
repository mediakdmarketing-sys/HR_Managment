// F-21 work report workflow and limits; F-20 payslip link expiry and revocation.
import assert from "node:assert/strict";
import { before, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const database = createFakeFirestore();
let reports;
let payroll;

before(async () => {
  mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore: database, firebaseAuth: {}, storageBucket: {}, admin: {} } });
  mock.module(new URL("../services/auditService.js", import.meta.url).href, { namedExports: { logAudit: async () => {}, writeAuditEntry: async () => true } });
  reports = await import("../services/workReportService.js");
  payroll = await import("../services/payrollService.js");
});

const bad = { statusCode: 400 };

test("only a submitted report can be reviewed", async () => {
  const draft = await reports.createWorkReportService({ employeeId: "e1", month: 5, year: 2026, summary: "May" });
  await assert.rejects(() => reports.reviewWorkReportService(draft.id, { status: "Approved" }, "HR"), bad);
  await reports.submitWorkReportService(draft.id, "HR");
  assert.equal((await reports.reviewWorkReportService(draft.id, { status: "Under Review" }, "HR")).status, "Under Review");
  assert.equal((await reports.reviewWorkReportService(draft.id, { status: "Approved" }, "HR")).status, "Approved");
  await assert.rejects(() => reports.reviewWorkReportService(draft.id, { status: "Needs Revision" }, "HR"), bad);
});

test("report content is limited and required before submitting", async () => {
  await assert.rejects(() => reports.createWorkReportService({ employeeId: "e2", month: 13, year: 2026 }), bad);
  await assert.rejects(() => reports.createWorkReportService({ employeeId: "e2", month: 1, year: 2026, summary: "x".repeat(5001) }), bad);
  await assert.rejects(() => reports.createWorkReportService({ employeeId: "e2", month: 1, year: 2026, hoursWorked: -1 }), bad);
  const empty = await reports.createWorkReportService({ employeeId: "e2", month: 1, year: 2026 });
  await assert.rejects(() => reports.submitWorkReportService(empty.id, "HR"), bad);
  await assert.rejects(() => reports.updateWorkReportService(empty.id, { summary: { html: 1 } }, "HR"), bad);
  await assert.rejects(() => reports.updateWorkReportService(empty.id, { summary: "  " }, "HR"), bad);
});

test("a payslip link expires after 7 days by default and can be revoked", async () => {
  await database.collection("payrollRecords").doc("e1_2026-05").set({ payslipNumber: "PS-1", payBasis: "hours-v2" });
  const probe = await payroll.sharePayslip("e1", "2026-05", Buffer.from("%PDF-1.4 test").toString("base64"));
  if (!probe) return assert.fail("no payroll record was found by the service");
  assert.equal(probe.expiresInDays, 7);
  const days = (new Date(probe.expiresAt) - Date.now()) / 86_400_000;
  assert.ok(days > 6.9 && days <= 7);
  assert.match(probe.token, /^[A-Za-z0-9_-]{32}$/);
  assert.ok(await payroll.getSharedPayslip(probe.token));
  assert.equal(await payroll.revokePayslipShares("e1", "2026-05"), 1);
  assert.equal(await payroll.getSharedPayslip(probe.token), null);
});
