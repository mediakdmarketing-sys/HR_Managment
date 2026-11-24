import test from "node:test";
import assert from "node:assert/strict";
import { dateText, periodLabel, reportFileProblem, WORK_REPORT_MAX_BYTES } from "../src/utils/workReports.js";

test("only a PDF of up to 5 MB can be attached", () => {
  assert.equal(reportFileProblem({ name: "February.PDF", size: 1 }), "");
  assert.equal(reportFileProblem({ name: "February.pdf", size: WORK_REPORT_MAX_BYTES }), "");
  assert.match(reportFileProblem({ name: "February.docx", size: 10 }), /PDF/);
  assert.match(reportFileProblem({ name: "February.pdf", size: 0 }), /empty/);
  assert.match(reportFileProblem({ name: "February.pdf", size: WORK_REPORT_MAX_BYTES + 1 }), /5 MB/);
  assert.match(reportFileProblem(null), /Choose/);
});

test("months and dates read plainly, and a missing date shows nothing", () => {
  assert.equal(periodLabel(2026, 2), "February 2026");
  assert.equal(periodLabel(2026, "12"), "December 2026");
  assert.equal(dateText(""), "");
  assert.equal(dateText(null), "");
  assert.notEqual(dateText("2026-03-02T04:00:00.000Z"), "");
});
