// Department helpers: the browser has no list of its own (HR manages it in Settings > Departments),
// its helpers behave exactly like the server's, names are spelt one way, repeats are removed whatever
// their case, and the Excel import template offers the current list as a dropdown.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as browserList from "../src/utils/departments.js";
import { canonicalDepartment, cleanDepartmentName, departmentKey, departmentList, departmentNameProblem, departmentOptions } from "../src/utils/departments.js";
import * as serverList from "../../server/utils/departments.js";
import { buildXlsx } from "../src/utils/tableExport.js";
import { readXlsx } from "../src/utils/xlsxRead.js";

const LISTED = [...serverList.DEPARTMENTS];

test("the browser keeps no department names of its own, and its helpers give the server's answers on the same input", () => {
  assert.equal("DEPARTMENTS" in browserList, false, "the browser must not hold a copy of the list");
  for (const input of [[], ["seo", "Operations", "  operations "], ["Digital Marketing", "web development"]]) {
    assert.deepEqual(departmentOptions(input, LISTED), serverList.departmentOptions(input, LISTED));
    for (const value of ["SEO", " seo ", "ghl crm", "Operations", "Nothing", "", "Human-Resources"]) {
      assert.equal(canonicalDepartment(value, input, LISTED), serverList.canonicalDepartment(value, input, LISTED), value);
      assert.equal(departmentNameProblem(value), serverList.departmentNameProblem(value), value);
    }
  }
  assert.equal(departmentKey("Human-Resources"), serverList.departmentKey("human  resources"));
  assert.equal(cleanDepartmentName("  A   B "), serverList.cleanDepartmentName("  A   B "));
});


test("options are the listed names first, then departments in use, with no repeats in any case", () => {
  assert.deepEqual(departmentOptions(), []);
  assert.deepEqual(departmentOptions(["seo", "SEO", "Operations", " operations ", "", null, undefined], ["SEO", "Admin"]), ["SEO", "Admin", "Operations"]);
  assert.equal(new Set(departmentOptions(LISTED.map((name) => name.toUpperCase()), LISTED).map((name) => name.toLowerCase())).size, LISTED.length);
});

test("a department is accepted in any case and spacing, and comes back in the listed spelling", () => {
  assert.equal(canonicalDepartment("web development", [], LISTED), "Web Development");
  assert.equal(canonicalDepartment("  GHL   crm ", [], LISTED), "GHL CRM");
  assert.equal(canonicalDepartment("human resources", [], LISTED), "Human Resources");
  assert.equal(canonicalDepartment("Operations", [], LISTED), null);
  assert.equal(canonicalDepartment("Operations", ["Operations"], LISTED), "Operations");
  assert.equal(canonicalDepartment("", [], LISTED), null);
  assert.equal(canonicalDepartment(undefined, [], LISTED), null);
  assert.equal(departmentList(["A", "B"]), "A, B");
});

test("a proposed department name is checked before it is sent", () => {
  assert.equal(departmentNameProblem("Quality Assurance"), "");
  assert.equal(departmentNameProblem("R&D (Labs)"), "");
  for (const bad of ["", "  ", "A", "x".repeat(61), "<b>", "-Admin"]) assert.notEqual(departmentNameProblem(bad), "", JSON.stringify(bad));
});

test("the Excel template gives the department column a dropdown holding the whole current list", async () => {
  const headers = ["name", "department"];
  const bytes = buildXlsx(headers, [["Example", "Web Development"]], "Import template", { raw: true, lists: { 1: [...LISTED] } });
  const text = new TextDecoder().decode(bytes);
  assert.match(text, /<dataValidations count="1">/);
  assert.match(text, /sqref="B2:B1000"/);
  const formula = text.match(/<formula1>"([^<]*)"<\/formula1>/)[1];
  assert.deepEqual(formula.split(","), LISTED);
  assert.ok(formula.length <= 255, "Excel lists are limited to 255 characters");
  // The workbook still reads back as the same rows.
  const rows = await readXlsx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  assert.deepEqual(rows, [headers, ["Example", "Web Development"]]);
});

test("a dropdown that Excel could not store is left out instead of breaking the file", () => {
  const long = Array.from({ length: 40 }, (_, index) => `Department number ${index}`);
  const bytes = buildXlsx(["department"], [["x"]], "T", { raw: true, lists: { 0: long } });
  assert.equal(new TextDecoder().decode(bytes).includes("<dataValidation"), false);
  const withComma = new TextDecoder().decode(buildXlsx(["department"], [["x"]], "T", { raw: true, lists: { 0: ["A, B", "C"] } }));
  assert.match(withComma, /<formula1>"C"<\/formula1>/);
});
