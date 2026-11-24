// CSV and Excel (.xlsx) export for report tables, without an extra dependency. The .xlsx is a
// minimal single-sheet workbook in an uncompressed ZIP.
import { serializeCsv } from "./csvImport.js";

export const EXPORT_FORMATS = [["xlsx", "Excel (.xlsx)"], ["csv", "CSV (.csv)"]];

// Text starting like a formula is prefixed so a spreadsheet never executes it.
export const safeCell = (value) => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const text = String(value ?? "");
  return /^\s*[=+\-@]/.test(text) && !/^\s*[+-]?\d+(\.\d+)?\s*$/.test(text) ? `'${text}` : text;
};

const xml = (value) =>
  String(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const columnName = (index) => (index < 26 ? "" : columnName(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));

// A dropdown of allowed values for one column (rows 2 to 1000), as an Excel data-validation list.
// Excel limits the list to 255 characters and values cannot contain commas, so a list that does not
// fit is left out; the import still checks every row.
const validationXml = (lists = {}) => {
  const items = Object.entries(lists).flatMap(([column, values]) => {
    const allowed = (values || []).filter((value) => value && !String(value).includes(","));
    const formula = allowed.join(",");
    if (!allowed.length || formula.length > 255) return [];
    const ref = `${columnName(Number(column))}2:${columnName(Number(column))}1000`;
    return [`<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Choose from the list" error="Pick one of the listed values." sqref="${ref}"><formula1>"${xml(formula)}"</formula1></dataValidation>`];
  });
  return items.length ? `<dataValidations count="${items.length}">${items.join("")}</dataValidations>` : "";
};

const sheetXml = (headers, rows, raw = false, lists = {}) => {
  const cell = (value, column, row) => {
    const ref = `${columnName(column)}${row}`;
    // Strings are inline strings, so values such as account codes keep leading zeros.
    return typeof value === "number"
      ? `<c r="${ref}"><v>${value}</v></c>`
      : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  };
  const body = [headers, ...rows]
    .map((values, index) => `<row r="${index + 1}">${values.map((value, column) => cell(index && !raw ? safeCell(value) : index ? value : String(value), column, index + 1)).join("")}</row>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData>${validationXml(lists)}</worksheet>`;
};

const CRC_TABLE = Array.from({ length: 256 }, (_, number) => {
  let value = number;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
export const crc32 = (bytes) => {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

const zip = (files) => {
  const encoder = new TextEncoder();
  const parts = [];
  const directory = [];
  let offset = 0;
  const record = (size, writes) => {
    const view = new DataView(new ArrayBuffer(size));
    for (const [position, bytes, value] of writes) view[bytes === 2 ? "setUint16" : "setUint32"](position, value, true);
    return new Uint8Array(view.buffer);
  };
  for (const [name, content] of files) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(content);
    const crc = crc32(data);
    const local = record(30, [[0, 4, 0x04034b50], [4, 2, 20], [6, 2, 0x0800], [12, 2, 0x21], [14, 4, crc], [18, 4, data.length], [22, 4, data.length], [26, 2, nameBytes.length]]);
    const central = record(46, [[0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [8, 2, 0x0800], [14, 2, 0x21], [16, 4, crc], [20, 4, data.length], [24, 4, data.length], [28, 2, nameBytes.length], [42, 4, offset]]);
    parts.push(local, nameBytes, data);
    directory.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
  const end = record(22, [[0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, directorySize], [16, 4, offset]]);
  const all = [...parts, ...directory, end];
  const output = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let position = 0;
  for (const part of all) { output.set(part, position); position += part.length; }
  return output;
};

// raw: keep text exactly as given (import templates: a phone such as +94 77 … must stay as typed).
// lists: { columnIndex: [allowed values] } adds a dropdown to that column.
export const buildXlsx = (headers, rows, sheetName = "Report", { raw = false, lists = {} } = {}) => {
  const name = xml(String(sheetName).replace(/[[\]:*?/\\]/g, " ").slice(0, 31) || "Report");
  const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return zip([
    ["[Content_Types].xml", `${header}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`],
    ["_rels/.rels", `${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${header}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
    ["xl/worksheets/sheet1.xml", sheetXml(headers, rows, raw, lists)],
  ]);
};

export const downloadTable = ({ fileName, sheetName, headers, rows, format }) => {
  const blob = format === "csv"
    // The byte order mark makes Excel read the CSV as UTF-8.
    ? new Blob(["﻿", serializeCsv(headers, rows.map((row) => row.map(safeCell)))], { type: "text/csv;charset=utf-8" })
    : new Blob([buildXlsx(headers, rows, sheetName)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${fileName}.${format === "csv" ? "csv" : "xlsx"}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};
