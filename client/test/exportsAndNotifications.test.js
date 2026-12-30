import assert from "node:assert/strict";
import test from "node:test";
import { buildXlsx, columnName, crc32, safeCell } from "../src/utils/tableExport.js";
import { attendanceMonths, employeeReport, monthlyAttendanceReport } from "../src/utils/reports.js";
import { notificationModule, notificationPath } from "../src/utils/notificationModules.js";

test("xlsx is a ZIP with a sheet, escaped text and numeric cells", () => {
  const bytes = buildXlsx(["Name", "Days"], [["A <B> & C", 20], ["=HYPERLINK(1)", 0]]);
  const text = new TextDecoder().decode(bytes);
  assert.deepEqual([...bytes.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  assert.match(text, /xl\/worksheets\/sheet1\.xml/);
  assert.match(text, /A &lt;B&gt; &amp; C/);
  assert.match(text, /<c r="B2"><v>20<\/v><\/c>/);
  assert.match(text, /'=HYPERLINK/);
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  assert.equal(columnName(0), "A");
  assert.equal(columnName(26), "AA");
});

test("formula-like text is neutralised but numbers are not", () => {
  assert.equal(safeCell("@cmd"), "'@cmd");
  assert.equal(safeCell("-5.5"), "-5.5");
  assert.equal(safeCell("+94 11 000"), "'+94 11 000");
});

test("reports exclude bank details; attendance is one month with no Status column", () => {
  const employees = employeeReport([{ id: "e1", name: "A", accountNumber: "123456789", status: "Active" }]);
  assert.ok(!JSON.stringify(employees).includes("123456789"));
  const summaries = [{ month: "2026-10", employeeName: "Old" }, { month: "2026-11", employeeName: "B", fullDays: 20 }];
  assert.deepEqual(attendanceMonths(summaries), ["2026-11", "2026-10"]);
  const report = monthlyAttendanceReport(summaries, "2026-11");
  assert.equal(report.rows.length, 1);
  assert.ok(!report.headers.includes("Status"));
});

test("notifications are styled by module and open the related record", () => {
  assert.equal(notificationModule({ source: "recruitment", type: "interview_reminder" }), "interview");
  assert.equal(notificationModule({ source: "recruitment", type: "message_received" }), "messages");
  assert.equal(notificationModule({ source: "recruitment", type: "new_cv" }), "recruitment");
  assert.equal(notificationModule({ source: "hrms", type: "birthday_reminder" }), "employee");
  assert.equal(notificationModule({ source: "hrms", type: "leave_request" }), "leave");
  assert.equal(notificationPath({ source: "recruitment", type: "new_cv", candidateId: "c 1" }), "/recruitment/candidates/c%201");
  assert.equal(notificationPath({ source: "recruitment", type: "interview_scheduled", candidateId: "c1" }), "/recruitment/schedule-manage/all-interviews");
  assert.equal(notificationPath({ source: "hrms", type: "birthday_reminder", entityId: "e1" }), "/employees/e1");
  assert.equal(notificationPath({ source: "hrms", type: "work_report_submitted", employeeId: "e2" }), "/employees/e2");
});
