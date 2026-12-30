// The two Attendance templates: HR's nine columns, plus Employee ID on the Daily sheet.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ATTENDANCE_IMPORT_FORMATS, buildAttendanceTemplateCsv } from "../src/utils/attendanceImportFormats.js";
import { attendanceHeaderProblem, parseHrAttendance, validateAttendanceRow } from "../src/utils/hrDailyAttendance.js";
import { normalizeCsvHeader, parseDelimitedText } from "../src/utils/csvImport.js";

const NINE = "Date,Day,Clock In,Clock Out,Status,Leave,Hours,Break,Productivity";

test("there are exactly two imports, with HR's columns in order", () => {
  assert.deepEqual(Object.keys(ATTENDANCE_IMPORT_FORMATS), ["daily", "monthly"]);
  const header = (id) => buildAttendanceTemplateCsv(ATTENDANCE_IMPORT_FORMATS[id]).split("\r\n")[0];
  assert.equal(header("monthly"), NINE);
  assert.equal(header("daily"), `Employee ID,${NINE}`);
  const optional = ATTENDANCE_IMPORT_FORMATS.monthly.columns.filter((column) => !column.required && !column.requiredNote).map((column) => column.header);
  assert.deepEqual(optional, ["Leave", "Hours", "Break", "Productivity"]);
});

test("each template passes its own column check, and its example rows are refused", () => {
  for (const format of Object.values(ATTENDANCE_IMPORT_FORMATS)) {
    const csv = buildAttendanceTemplateCsv(format);
    const [header, ...rows] = parseDelimitedText(csv).records;
    assert.equal(attendanceHeaderProblem(header.cells, { requireIdentifier: format.id === "daily" }), "");
    assert.equal(rows.length, 2);
    for (const { cells } of rows) {
      const row = Object.fromEntries(header.cells.map((cell, index) => [normalizeCsvHeader(cell), cells[index]]));
      assert.match(validateAttendanceRow(row).join(), /example row/);
    }
    assert.equal(parseHrAttendance(csv).length, 2);
  }
});
