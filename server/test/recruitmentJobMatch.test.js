import assert from "node:assert/strict";
import test from "node:test";
import { matchJobForEmail } from "../utils/recruitmentJobMatch.js";

const jobs = [
  { id: "dev", title: "Developer", status: "Open" },
  { id: "senior", title: "Senior Developer", status: "Open" },
  { id: "design", title: "Graphic Designer", status: "Open" },
  { id: "closed", title: "Accountant", status: "Closed" },
];
const match = (subject, text = "") => matchJobForEmail({ subject, text, jobs })?.id ?? null;

test("titles in the subject match, longest title first", () => {
  assert.equal(match("Application for Senior Developer"), "senior");
  assert.equal(match("Senior developer application - Jane"), "senior");
  assert.equal(match("CV for the Developer role"), "dev");
  assert.equal(match("Applying for the position of Graphic Designer."), "design");
  assert.equal(match("Position: Graphic Designer (remote)"), "design");
});

test("a title in the body is used when the subject names none", () => {
  assert.equal(match("My CV", "Hello, I would like to apply for the Graphic Designer vacancy."), "design");
});

test("closed jobs, partial words and unrelated mail never match", () => {
  assert.equal(match("Application for Accountant"), null);
  assert.equal(match("Developers conference invitation"), null, "'Developers' is not the title 'Developer'");
  assert.equal(match("Hello", "Weekly newsletter"), null);
  assert.equal(matchJobForEmail({ subject: "Developer", jobs: [] }), null);
});

test("case, punctuation and accents do not matter", () => {
  assert.equal(match("APPLICATION FOR SENIOR-DEVELOPER!!"), "senior");
  assert.equal(matchJobForEmail({ subject: "Application: Café Manager", jobs: [{ id: "c", title: "Cafe Manager", status: "Open" }] })?.id, "c");
});

test("two equally good matches are treated as ambiguous", () => {
  const twins = [{ id: "a", title: "Sales Executive", status: "Open" }, { id: "b", title: "Sales Executive", status: "Open" }];
  assert.equal(matchJobForEmail({ subject: "Sales Executive application", jobs: twins }), null);
});
