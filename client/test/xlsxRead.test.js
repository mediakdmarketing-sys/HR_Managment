import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import { buildXlsx } from "../src/utils/tableExport.js";
import { excelSerialToIso, readXlsx } from "../src/utils/xlsxRead.js";

// A workbook the way Excel writes it: deflated parts, shared strings, gaps, a date serial.
const deflatedZip = (files) => {
  const chunks = [];
  const central = [];
  let offset = 0;
  const u16 = (n) => Buffer.from([n & 255, (n >> 8) & 255]);
  const u32 = (n) => Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]);
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content);
    const data = deflateRawSync(raw);
    const nameBytes = Buffer.from(name);
    const local = Buffer.concat([u32(0x04034b50), u16(20), u16(0), u16(8), u16(0), u16(0), u32(0), u32(data.length), u32(raw.length), u16(nameBytes.length), u16(0), nameBytes, data]);
    central.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0), u16(8), u16(0), u16(0), u32(0), u32(data.length), u32(raw.length), u16(nameBytes.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), nameBytes]));
    chunks.push(local);
    offset += local.length;
  }
  const centralBytes = Buffer.concat(central);
  const end = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(centralBytes.length), u32(offset), u16(0)]);
  return Buffer.concat([...chunks, centralBytes, end]);
};

test("reads shared strings, gaps, entities and the first sheet named by the workbook", async () => {
  const bytes = deflatedZip({
    "xl/workbook.xml": '<workbook xmlns:r="x"><sheets><sheet name="Staff" sheetId="2" r:id="rId7"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId7" Type="t" Target="worksheets/sheet2.xml"/></Relationships>',
    "xl/sharedStrings.xml": '<sst><si><t>name</t></si><si><t>joiningDate</t></si><si><r><t>Ravi </t></r><r><t>&amp; Co</t></r></si></sst>',
    "xl/worksheets/sheet2.xml": '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>45672</v></c></row><row r="4"/></sheetData></worksheet>',
  });
  const rows = await readXlsx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  assert.deepEqual(rows, [["name", "", "joiningDate"], ["Ravi & Co", "", "45672"]]);
  assert.equal(excelSerialToIso("45672"), "2025-01-15");
  assert.equal(excelSerialToIso("2025-01-15"), "2025-01-15");
  assert.equal(excelSerialToIso("EMP001"), "EMP001");
});

test("a workbook written by this app round-trips, including phone numbers and leading zeros", async () => {
  const bytes = buildXlsx(["name", "phone", "postalCode"], [["A <B>", "+94 77 123 4567", "00100"]], "Employees", { raw: true });
  const rows = await readXlsx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  assert.deepEqual(rows, [["name", "phone", "postalCode"], ["A <B>", "+94 77 123 4567", "00100"]]);
});

test("a file that is not an .xlsx is refused with a clear message", async () => {
  await assert.rejects(() => readXlsx(new TextEncoder().encode("name,email\nA,b").buffer), /not a valid \.xlsx/);
});
