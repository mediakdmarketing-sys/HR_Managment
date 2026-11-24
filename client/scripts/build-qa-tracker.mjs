// Builds "HRMS - Complete Application Testing & QA Tracker.xlsx" from the Playwright JSON results of
// tests-qa, plus the bug list (tests-qa/bugs.json) and the automated-suite results (tests-qa/suites.json).
// Nothing in the workbook is typed by hand except the bug list and suite results, which are files in the repo.
// Usage: node scripts/build-qa-tracker.mjs <out.xlsx> <results1.json> [results2.json ...]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

// jszip is installed with the server, so load it from there.
const JSZip = createRequire(path.resolve(import.meta.dirname, "../../server/package.json"))("jszip");

const [out, ...resultFiles] = process.argv.slice(2);
if (!out || !resultFiles.length) { console.error("usage: build-qa-tracker.mjs out.xlsx results.json..."); process.exit(1); }
const here = path.resolve(import.meta.dirname, "../tests-qa");
const bugs = JSON.parse(fs.readFileSync(path.join(here, "bugs.json"), "utf8"));
const suites = JSON.parse(fs.readFileSync(path.join(here, "suites.json"), "utf8"));
const inventory = JSON.parse(fs.readFileSync(path.join(here, "inventory.json"), "utf8"));

const SHEETS = [
  ["Authentication & Roles", "Authentication & Roles"], ["Dashboard", "Dashboard"], ["Employee Management", "Employee Management"], ["Attendance", "Attendance"],
  ["Leave Management", "Leave Management"], ["Recruitment & Jobs", "Recruitment & Jobs"], ["Questionnaires & Assessments", "Questionnaires & Assessments"],
  ["Payroll & Salary", "Payroll & Salary"], ["Documents & Offer Letters", "Documents & Offer Letters"], ["Reports & Analytics", "Reports & Analytics"],
  ["Notifications & Settings", "Notifications & Settings"], ["Security & Permissions", "Security & Permissions"], ["UI & Responsive", "UI & Responsive Testing"],
];
const COLUMNS = ["Test Case ID", "Module", "Feature", "User Role", "Test Scenario", "Preconditions", "Test Steps", "Test Data", "Expected Result", "Actual Result", "Status", "Severity", "Bug ID", "Screenshot or Evidence Link", "Remarks"];

// ---- read results (the last result for an ID wins) ----
const cases = new Map();
const walk = (suite) => {
  for (const spec of suite.specs || []) for (const test of spec.tests || []) {
    const result = test.results[test.results.length - 1];
    if (!result) continue;
    const notes = result.annotations || [];
    const meta = notes.find((n) => n.type === "meta"); if (!meta) continue;
    const m = JSON.parse(meta.description);
    const actual = notes.filter((n) => n.type === "actual").map((n) => n.description).join(" ");
    const evidence = notes.filter((n) => n.type === "evidence").map((n) => n.description);
    const skipNote = notes.find((n) => n.type === "notrun" || n.type === "blocked");
    let status; let remarks = "";
    if (skipNote) { status = skipNote.type === "blocked" ? "Blocked" : "Not Run"; remarks = skipNote.description; }
    else if (result.status === "passed") status = "Pass";
    else if (result.status === "skipped") { status = "Not Run"; remarks = "Skipped by the runner."; }
    else { status = "Fail"; remarks = (result.error?.message || result.errors?.[0]?.message || "Failed").replace(/\u001b\[[0-9;]*m/g, "").split("\n").slice(0, 6).join(" ").slice(0, 600); }
    cases.set(m.id, { ...m, status, actual: skipNote ? "Not executed." : actual, evidence, remarks, retries: test.results.length - 1 });
  }
  for (const child of suite.suites || []) walk(child);
};
for (const file of resultFiles) for (const suite of JSON.parse(fs.readFileSync(file, "utf8")).suites) walk(suite);

const bugByCase = new Map();
for (const bug of bugs) for (const id of bug.cases || []) bugByCase.set(id, [...(bugByCase.get(id) || []), bug.id]);

// ---- xlsx writer ----
const esc = (value) => String(value ?? "").replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const col = (index) => { let n = index + 1; let s = ""; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
// style ids: 0 normal, 1 header, 2 wrap, 3 pass, 4 fail, 5 blocked, 6 not run, 7 title, 8 number
const statusStyle = (s) => ({ Pass: 3, Fail: 4, Blocked: 5, "Not Run": 6 }[s] ?? 2);
const cell = (r, c, value, style = 2) => {
  if (value && typeof value === "object" && "f" in value) return `<c r="${col(c)}${r}" s="${value.s ?? 8}"${typeof value.v === "string" ? ' t="str"' : ""}><f>${esc(value.f)}</f><v>${esc(value.v)}</v></c>`;
  if (typeof value === "number") return `<c r="${col(c)}${r}" s="${style === 2 ? 8 : style}"><v>${value}</v></c>`;
  return `<c r="${col(c)}${r}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
};
const sheetXml = ({ rows, widths, header = true, validations = "", filter = true, freeze = true }) => {
  const body = rows.map((row, i) => `<row r="${i + 1}"${i === 0 && header ? ' ht="30" customHeight="1"' : ""}>${row.map((v, c) => cell(i + 1, c, v?.value ?? v, v?.style ?? (i === 0 && header ? 1 : 2))).join("")}</row>`).join("");
  const last = `${col(Math.max(...rows.map((r) => r.length)) - 1)}${rows.length}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${freeze ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ""}</sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${body}</sheetData>${filter && header ? `<autoFilter ref="A1:${last}"/>` : ""}${validations}</worksheet>`;
};

const sheets = []; // { name, xml }
const caseRows = (list) => [COLUMNS, ...list.map((c) => {
  const ids = bugByCase.get(c.id) || [];
  return [c.id, c.module, c.feature, c.role, c.scenario, c.pre, c.steps, c.data, c.expected, c.actual, { value: c.status, style: statusStyle(c.status) }, c.severity, ids.join(", "), c.evidence.join("\n"), c.remarks];
})];
const CASE_WIDTHS = [11, 20, 26, 16, 46, 30, 46, 22, 40, 56, 10, 10, 10, 34, 40];
const statusValidation = (n) => `<dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="K2:K${n + 1}"><formula1>"Not Run,Pass,Fail,Blocked"</formula1></dataValidation></dataValidations>`;

const byModule = new Map();
for (const c of cases.values()) byModule.set(c.module, [...(byModule.get(c.module) || []), c]);
const idKey = (id) => id.replace(/\d+/g, (d) => d.padStart(4, "0"));
for (const [module, name] of SHEETS) {
  const list = (byModule.get(module) || []).sort((a, b) => idKey(a.id).localeCompare(idKey(b.id)));
  byModule.delete(module);
  sheets.push({ name, list, xml: sheetXml({ rows: caseRows(list), widths: CASE_WIDTHS, validations: statusValidation(list.length) }) });
}
const leftover = [...byModule.values()].flat();
if (leftover.length) { const list = leftover; sheets.push({ name: "Other Modules", list, xml: sheetXml({ rows: caseRows(list), widths: CASE_WIDTHS, validations: statusValidation(list.length) }) }); }

// Bugs & Issues
const BUG_COLUMNS = ["Bug ID", "Title", "Module", "Severity", "Status", "Found by test case", "Steps to reproduce", "Expected", "Actual", "Fix / decision", "Retest result", "Evidence"];
sheets.push({ name: "Bugs & Issues", xml: sheetXml({ rows: [BUG_COLUMNS, ...bugs.map((b) => [b.id, b.title, b.module, b.severity, b.status, (b.cases || []).join(", "), b.steps, b.expected, b.actual, b.fix, b.retest, b.evidence || ""])], widths: [8, 38, 22, 10, 18, 18, 50, 36, 44, 44, 40, 30] }) });
// Automated regression
const SUITE_COLUMNS = ["Suite", "Command", "What it covers", "Tests run", "Passed", "Failed", "Skipped", "Result", "Run date", "Remarks"];
sheets.push({ name: "Automated Regression", xml: sheetXml({ rows: [SUITE_COLUMNS, ...suites.map((s) => [s.suite, s.command, s.covers, s.total, s.passed, s.failed, s.skipped, { value: s.failed === 0 && s.total > 0 ? "Pass" : s.total === 0 ? "Not Run" : "Fail", style: statusStyle(s.failed === 0 && s.total > 0 ? "Pass" : s.total === 0 ? "Not Run" : "Fail") }, s.date, s.remarks])], widths: [30, 52, 52, 10, 10, 10, 10, 10, 12, 50] }) });
// Module inventory
sheets.push({ name: "Module Inventory", xml: sheetXml({ rows: [["Module", "Screens / routes", "API areas", "Roles that can use it", "Covered by tracker tabs", "Not covered / limits"], ...inventory.map((i) => [i.module, i.screens, i.api, i.roles, i.tabs, i.limits])], widths: [26, 46, 40, 34, 34, 60] }) });

// Summary (first sheet), with live formulas and cached values
const count = (list, status) => list.filter((c) => c.status === status).length;
const q = (name) => `'${name.replace(/'/g, "''")}'`;
const sumRows = [];
const all = [...cases.values()];
const T = { total: all.length, pass: count(all, "Pass"), fail: count(all, "Fail"), blocked: count(all, "Blocked"), notRun: count(all, "Not Run") };
const sumOf = (colLetter, fn) => ({ f: sheets.filter((s) => s.list).map((s) => `${fn(s)}`).join("+") || "0" });
const F = (status) => sheets.filter((s) => s.list).map((s) => `COUNTIF(${q(s.name)}!K:K,"${status}")`).join("+");
sumRows.push([{ value: "HRMS - Complete Application Testing & QA Tracker", style: 7 }, "", "", "", "", ""]);
sumRows.push([{ value: `Generated ${new Date().toISOString().slice(0, 10)} from real Playwright runs against the Firebase Emulator with fictional data. Status values come from what each test actually did; nothing is marked Pass without being executed.`, style: 2 }, "", "", "", "", ""]);
sumRows.push(["", "", "", "", "", ""]);
sumRows.push([{ value: "Overall", style: 1 }, { value: "Count", style: 1 }, { value: "Share", style: 1 }, "", "", ""]);
const share = (n) => ({ f: `IF(B5=0,0,ROUND(B${0}/B5*100,1))`, v: 0 });
const overall = [["Total test cases", T.total, F("Pass") + "+" + F("Fail") + "+" + F("Blocked") + "+" + F("Not Run")], ["Passed", T.pass, F("Pass")], ["Failed", T.fail, F("Fail")], ["Blocked", T.blocked, F("Blocked")], ["Not Run", T.notRun, F("Not Run")]];
overall.forEach(([label, v, f], i) => sumRows.push([{ value: label, style: 2 }, { f, v, s: 8 }, i === 0 ? "" : { f: `IF(B5=0,0,ROUND(B${5 + i}/B5*100,1))`, v: T.total ? Math.round((v / T.total) * 1000) / 10 : 0, s: 8 }, "", "", ""]));
sumRows.push(["", "", "", "", "", ""]);
sumRows.push([{ value: "Module", style: 1 }, { value: "Total", style: 1 }, { value: "Pass", style: 1 }, { value: "Fail", style: 1 }, { value: "Blocked", style: 1 }, { value: "Not Run", style: 1 }]);
for (const s of sheets.filter((x) => x.list)) {
  const l = s.list;
  const fn = (status) => ({ f: `COUNTIF(${q(s.name)}!K:K,"${status}")`, v: count(l, status), s: 8 });
  sumRows.push([{ value: s.name, style: 2 }, { f: `COUNTA(${q(s.name)}!A:A)-1`, v: l.length, s: 8 }, fn("Pass"), fn("Fail"), fn("Blocked"), fn("Not Run")]);
}
sumRows.push(["", "", "", "", "", ""]);
const openBugs = bugs.filter((b) => !/fixed|closed|by design/i.test(b.status)).length;
sumRows.push([{ value: "Bugs & issues recorded", style: 2 }, { value: bugs.length, style: 8 }, "", "", "", ""]);
sumRows.push([{ value: "Still open", style: 2 }, { value: openBugs, style: 8 }, "", "", "", ""]);
sumRows.push(["", "", "", "", "", ""]);
sumRows.push([{ value: "Automated suites (separate from the counts above, see the Automated Regression tab)", style: 1 }, { value: "Tests", style: 1 }, { value: "Passed", style: 1 }, { value: "Failed", style: 1 }, "", ""]);
for (const s of suites) sumRows.push([{ value: s.suite, style: 2 }, { value: s.total, style: 8 }, { value: s.passed, style: 8 }, { value: s.failed, style: 8 }, "", ""]);
sheets.unshift({ name: "Test Summary", xml: sheetXml({ rows: sumRows, widths: [58, 12, 12, 12, 12, 12], header: false, filter: false, freeze: false }) });

// ---- package ----
const zip = new JSZip();
zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`);
zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
zip.file("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr fullCalcOnLoad="1"/></workbook>`);
zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
const fill = (rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
zip.file("xl/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="4"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts><fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill("1F3A5F")}${fill("C6EFCE")}${fill("FFC7CE")}${fill("FFEB9C")}${fill("E7E6E6")}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="9"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" horizontal="center"/></xf><xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" horizontal="center"/></xf><xf numFmtId="0" fontId="2" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" horizontal="center"/></xf><xf numFmtId="0" fontId="2" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" horizontal="center"/></xf><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" horizontal="center"/></xf></cellXfs></styleSheet>`);
sheets.forEach((s, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, s.xml));
fs.writeFileSync(out, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
console.log(JSON.stringify({ out, sheets: sheets.map((s) => s.name), totals: T }));
