// Rule-based CV details: only what the CV states, nothing invented. Sample CVs are fictional.
import assert from "node:assert/strict";
import { test } from "node:test";
import { extractCvProfile } from "../utils/cvProfile.js";

const FULL_CV = [
  "Nimal Perera",
  "Email: nimal.perera@example.test | Phone: +94 77 123 4567",
  "Address: 12 Lake Road, Colombo",
  "",
  "Professional Summary",
  "Full-stack developer with 6 years of experience building web applications.",
  "",
  "Skills",
  "Communication, Team leadership; Problem solving",
  "",
  "Technical Skills",
  "• JavaScript, TypeScript, React",
  "• Node.js | PostgreSQL",
  "",
  "Work Experience",
  "Senior Developer, Acme Ltd (2021 - present)",
  "Built payment services.",
  "Position: Software Engineer",
  "",
  "Education",
  "BSc (Hons) in Computer Science, University of Colombo, 2018",
  "G.C.E. A/L, Royal College",
  "",
  "Certifications",
  "AWS Certified Developer – Associate",
  "",
  "References",
  "Available on request",
].join("\n");

test("a structured CV yields its stated details", () => {
  const { fields, found } = extractCvProfile(FULL_CV);
  assert.equal(fields.fullName, "Nimal Perera");
  assert.equal(fields.firstName, "Nimal");
  assert.equal(fields.lastName, "Perera");
  assert.equal(fields.email, "nimal.perera@example.test");
  assert.equal(fields.phone, "+94 77 123 4567");
  assert.equal(fields.location, "12 Lake Road, Colombo");
  assert.match(fields.summary, /Full-stack developer/);
  assert.deepEqual(fields.skills, ["Communication", "Team leadership", "Problem solving"]);
  assert.deepEqual(fields.technicalSkills, ["JavaScript", "TypeScript", "React", "Node.js", "PostgreSQL"]);
  assert.match(fields.experience, /Senior Developer, Acme Ltd/);
  assert.deepEqual(fields.jobTitles, ["Software Engineer"]);
  assert.match(fields.education, /BSc \(Hons\) in Computer Science/);
  assert.equal(fields.qualifications.length, 2);
  assert.deepEqual(fields.certifications, ["AWS Certified Developer – Associate"]);
  assert.equal(fields.yearsOfExperience, 6);
  assert.equal(found.includes("experience"), true);
  assert.equal(fields.experience.includes("Available on request"), false, "a later section leaked into experience");
});

test("a sparse CV returns only what it states; nothing is guessed", () => {
  const { fields, found } = extractCvProfile("Curriculum Vitae\nI enjoy working with people and learning new things.\nContact me at sam@example.test");
  assert.equal(fields.email, "sam@example.test");
  assert.equal(fields.phone, null);
  assert.equal(fields.location, null);
  assert.deepEqual(fields.skills, []);
  assert.equal(fields.experience, null);
  assert.equal(fields.yearsOfExperience, null, "years of experience must be stated, not inferred");
  assert.deepEqual(found.filter((key) => key !== "fullName" && key !== "firstName" && key !== "lastName"), ["email"]);
});

test("empty or unreadable text gives an empty profile", () => {
  for (const text of ["", "   \n  ", null]) {
    const { fields, found } = extractCvProfile(text);
    assert.deepEqual(found, []);
    assert.equal(fields.fullName, null);
    assert.deepEqual(fields.certifications, []);
  }
});

test("dates and years are not taken as phone numbers or experience", () => {
  const { fields } = extractCvProfile("Jane Doe\nWorked 2015 2020 at Example\nGraduated in 2014");
  assert.equal(fields.phone, null);
  assert.equal(fields.yearsOfExperience, null);
});
