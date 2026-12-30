// A workbook written by a real Excel-compatible library (ExcelJS: compressed, shared strings, real date
// cells, a department dropdown) is read by the app's own reader and turns into exactly the same
// records as the same data in a CSV file, so CSV and Excel imports reach the server identically.
// The data is fictional. The fixture was generated once and is not rebuilt by the tests.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { excelSerialToIso, readXlsx } from "../src/utils/xlsxRead.js";
import { normalizeCsvHeader, parseDelimitedText, serializeCsv } from "../src/utils/csvImport.js";
import { canonicalDepartment } from "../src/utils/departments.js";

const LISTED = ["Web Development", "Admin", "Social Media", "GHL CRM", "Content Writer", "SEO", "CSR", "Commission Calculator"]; // the eight in the fixture file

const fixture = fs.readFileSync(new URL("./fixtures/employees-written-by-exceljs.xlsx", import.meta.url));
const bytes = fixture.buffer.slice(fixture.byteOffset, fixture.byteOffset + fixture.length);

// The same steps the import panel takes for an .xlsx file.
const asPanelRecords = (sheetRows, dateColumns = ["joiningDate"]) => {
  const header = sheetRows[0];
  const dateIndexes = header.map((cell, index) => (dateColumns.map(normalizeCsvHeader).includes(normalizeCsvHeader(cell)) ? index : -1)).filter((index) => index >= 0);
  return sheetRows.map((cells, index) => cells.map((value, column) => (index && dateIndexes.includes(column) ? excelSerialToIso(value) : value)));
};

const CSV = [
  "name,email,role,department,status,joiningDate",
  "Fictional One,one@example.test,Employee,Web Development,Active,2026-01-15",
  "Fictional Two,two@example.test,Employee,admin,Active,2026-02-02",
  "Fictional Three,three@example.test,Employee,Social Media,Active,2026-03-03",
  "Fictional Four,four@example.test,Employee,GHL CRM,Active,2026-04-04",
  "Fictional Five,five@example.test,Employee,content writer,Active,2026-05-05",
  "Fictional Six,six@example.test,Employee,SEO,Active,2026-06-06",
  "Fictional Seven,seven@example.test,Employee,CSR,Active,2026-07-07",
  "Fictional Eight,eight@example.test,Employee,Commission Calculator,Active,2026-08-08",
  "Invalid Dept,invalid@example.test,Employee,Warehouse,Active,2026-09-09",
  "Duplicate Email,one@example.test,Employee,SEO,Active,2026-10-10",
].join("\r\n");

test("an Excel file from a real spreadsheet library reads into the same records as the CSV of the same data", async () => {
  const fromExcel = asPanelRecords(await readXlsx(bytes));
  const fromCsv = parseDelimitedText(CSV).records.map((record) => record.cells);
  assert.deepEqual(fromExcel, fromCsv);
  // So the text sent to the server is identical for both.
  assert.equal(serializeCsv(fromExcel[0], fromExcel.slice(1)), serializeCsv(fromCsv[0], fromCsv.slice(1)));
});

test("all eight departments, an invalid one and a repeated email come through the Excel file exactly as typed", async () => {
  const rows = asPanelRecords(await readXlsx(bytes));
  const departments = rows.slice(1).map((row) => row[3]);
  assert.deepEqual(departments.slice(0, 8).map((value) => canonicalDepartment(value, [], LISTED)), LISTED);
  assert.equal(canonicalDepartment(departments[8], [], LISTED), null, "Warehouse must not be accepted");
  assert.equal(departments[1], "admin", "the typed spelling is passed on; the server stores the standard one");
  assert.equal(rows[10][1], rows[1][1], "the repeated email is still there for the server's duplicate check");
});
