import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanPersonName, extractNameFromCv, extractNameFromEmailBody, resolveCandidateName, splitName,
} from "../utils/candidateName.js";

test("CV: labelled name wins; otherwise the name heading at the top", () => {
  assert.deepEqual(extractNameFromCv("CURRICULUM VITAE\nName: Nimal Perera\nSoftware Developer"), { name: "Nimal Perera", confidence: "high", method: "cv_label" });
  assert.deepEqual(extractNameFromCv("JANE A. DOE\nSoftware Developer\njane@example.test | +94 77 123 4567"), { name: "Jane A. Doe", confidence: "medium", method: "cv_heading" });
  assert.equal(extractNameFromCv("Curriculum Vitae\nSoftware Developer\nSkills: React")?.name, undefined);
  assert.equal(extractNameFromCv("Senior Software Engineer\n5 years experience"), null);
  assert.equal(extractNameFromCv(""), null);
});

test("email body: introduction, label or signature; greetings are not names", () => {
  assert.equal(extractNameFromEmailBody("Dear Hiring Manager,\nMy name is kasun silva and I am applying for the role.").name, "Kasun Silva");
  assert.equal(extractNameFromEmailBody("Hello,\nName: Ayesha Fernando\nPosition: Designer").name, "Ayesha Fernando");
  assert.deepEqual(extractNameFromEmailBody("Please find my CV attached.\n\nKind regards,\nRuwan Jayasinghe\n+94 71 000 0000"), { name: "Ruwan Jayasinghe", confidence: "medium", method: "email_signature" });
  assert.equal(extractNameFromEmailBody("Dear Sir,\nI would like to apply.\nThanks"), null);
  assert.equal(extractNameFromEmailBody("Regards,\nHR Team"), null);
});

test("name cleaning rejects job titles, contact lines and lower-case phrases", () => {
  assert.equal(cleanPersonName("Graphic Designer"), null);
  assert.equal(cleanPersonName("jane@example.test"), null);
  assert.equal(cleanPersonName("john smith from colombo"), null);
  assert.equal(cleanPersonName("Madonna"), null, "single words are not reliable full names");
  assert.equal(cleanPersonName("MARY-ANNE O'NEIL"), "Mary-Anne O'Neil");
});

test("resolution: CV beats email; conflicts and weak sources are flagged; nothing is invented", () => {
  const fromCv = resolveCandidateName({ found: { cv: { name: "Nimal Perera", confidence: "high" }, body: { name: "Nimal Perera", confidence: "medium" } } });
  assert.deepEqual([fromCv.name, fromCv.nameSource, fromCv.nameConfidence, fromCv.nameReview], ["Nimal Perera", "cv", "high", null]);

  const conflict = resolveCandidateName({ found: { cv: { name: "Nimal Perera", confidence: "medium" }, body: { name: "Kamal Perera", confidence: "high" } } });
  assert.equal(conflict.name, "Nimal Perera");
  assert.equal(conflict.nameReview.required, true);
  assert.deepEqual(conflict.nameReview.suggestions, { cv: "Nimal Perera", emailBody: "Kamal Perera" });

  const signatureOnly = resolveCandidateName({ found: { body: { name: "Ruwan Jay", confidence: "medium" } } });
  assert.equal(signatureOnly.nameSource, "email_body");
  assert.equal(signatureOnly.nameReview.required, true, "a signature-only name is confirmed by HR");

  const nothing = resolveCandidateName({ found: {} });
  assert.equal(nothing.name, null);
  assert.match(nothing.nameReview.reason, /No reliable name/);
});

test("an HR-verified name is never overwritten; a later CV only raises a review", () => {
  const current = { name: "Nimal Perera", nameSource: "hr_verified" };
  assert.equal(resolveCandidateName({ current, found: { cv: { name: "Nimal Perera", confidence: "high" } } }), null);
  const differs = resolveCandidateName({ current, found: { cv: { name: "Nimal K. Perera", confidence: "high" } } });
  assert.equal(differs.name, undefined, "HR-verified name changed");
  assert.equal(differs.nameReview.required, true);
});

test("an email cannot replace a CV name; a better source upgrades an earlier one", () => {
  const cvName = { name: "Nimal Perera", nameSource: "cv" };
  const lower = resolveCandidateName({ current: cvName, found: { body: { name: "Nimmi P", confidence: "high" } } });
  assert.equal(lower.name, undefined);
  assert.equal(lower.nameReview.required, true);
  const upgrade = resolveCandidateName({ current: { name: "Ruwan J", nameSource: "email_body" }, found: { cv: { name: "Ruwan Jayasinghe", confidence: "high" } } });
  assert.equal(upgrade.name, "Ruwan Jayasinghe");
  assert.equal(upgrade.nameSource, "cv");
  // Older records named from the sender display name (no source) are upgraded by any extracted name.
  const legacy = resolveCandidateName({ current: { name: "Mum's Laptop" }, found: { cv: { name: "Ruwan Jayasinghe", confidence: "high" } } });
  assert.equal(legacy.name, "Ruwan Jayasinghe");
});

test("first and last names for personalisation", () => {
  assert.deepEqual(splitName("Mary Anne Smith"), { firstName: "Mary", lastName: "Anne Smith" });
  assert.deepEqual(splitName(null), { firstName: "", lastName: "" });
});
