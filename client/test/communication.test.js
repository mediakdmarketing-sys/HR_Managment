import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalPlaceholder, channelLabel, countsSummary, newConfirmationKey, renderSample, statusTone, unknownPlaceholders,
} from "../src/utils/communication.js";

test("status tones separate success, failure, partial and simulated", () => {
  assert.equal(statusTone("Completed"), "green");
  assert.equal(statusTone("Sent"), "green");
  assert.equal(statusTone("Failed"), "red");
  assert.equal(statusTone("Partially successful"), "amber");
  assert.equal(statusTone("Simulated"), "slate");
  assert.equal(statusTone("Delivered"), "green");
});

test("sample previews only fill known sample values and leave the rest visible", () => {
  assert.equal(renderSample("Hi {{candidate_name}}, {{unknown}}", { candidate_name: "[Sample] Jane" }), "Hi [Sample] Jane, {{unknown}}");
  assert.deepEqual(unknownPlaceholders("{{candidate_name}} {{salary}} {{salary}}", ["candidate_name"]), ["{{salary}}"]);
});

// The bulk interview template's list and accepted PDF spellings, as GET /templates returns them.
const BULK = ["first_name", "last_name", "candidate_name", "job_title", "company_name", "interview_date", "interview_time", "timezone", "recruiter_name", "recruiter_phone", "hr_contact"];
const ALIASES = {
  FirstName: "first_name", LastName: "last_name", FullName: "candidate_name", Position: "job_title", CompanyName: "company_name",
  InterviewDate: "interview_date", InterviewTime: "interview_time", RecruiterName: "recruiter_name", RecruiterPhone: "recruiter_phone",
  candidateName: "candidate_name", jobTitle: "job_title", companyName: "company_name",
};
const PDF_NAMES = ["FirstName", "Position", "InterviewDate", "InterviewTime", "CompanyName", "RecruiterName", "RecruiterPhone", "LastName", "FullName"];

test("the PDF placeholder names are accepted for the bulk interview template", () => {
  const text = PDF_NAMES.map((name) => `{{${name}}}`).join(" ");
  assert.deepEqual(unknownPlaceholders(text, BULK, ALIASES), []);
  assert.deepEqual(unknownPlaceholders("{{firstname}} {{POSITION}} {{ InterviewDate }}", BULK, ALIASES), [], "case and spacing are ignored");
  assert.equal(canonicalPlaceholder("RecruiterPhone", BULK, ALIASES), "recruiter_phone");
  assert.equal(canonicalPlaceholder("first_name", BULK, ALIASES), "first_name");
});

test("unknown, malformed and bracket placeholders are reported as written", () => {
  assert.deepEqual(unknownPlaceholders("Hi {{Salary}} {{First Name}} {{first-name}}", BULK, ALIASES), ["{{Salary}}", "{{First Name}}", "{{first-name}}"]);
  assert.deepEqual(unknownPlaceholders("Time: [DATE/TIME]\n[Company Name]", BULK, ALIASES), ["[DATE/TIME]", "[Company Name]"]);
  // A PDF name whose value this template cannot supply is still unknown for that template.
  assert.deepEqual(unknownPlaceholders("{{RecruiterName}}", ["candidate_name"], ALIASES), ["{{RecruiterName}}"]);
});

test("sample previews fill PDF names from the canonical sample values", () => {
  const sample = { first_name: "[Sample] Jane", job_title: "[Sample] Developer", recruiter_phone: "[Sample] +94 11" };
  assert.equal(renderSample("Hello {{FirstName}}, {{Position}} · {{RecruiterPhone}} {{Other}}", sample, ALIASES, BULK), "Hello [Sample] Jane, [Sample] Developer · [Sample] +94 11 {{Other}}");
});

test("counts, channels and confirmation keys", () => {
  assert.equal(countsSummary({ sent: 2, failed: 1, simulated: 0, notConfigured: 0, notSent: 1, pending: 0 }), "2 sent · 1 failed · 1 not sent");
  assert.equal(countsSummary(null), "—");
  assert.equal(channelLabel("email"), "Email");
  assert.equal(channelLabel("both"), "Email + SMS (discontinued)", "campaigns from before SMS was removed keep a readable label");
  const key = newConfirmationKey();
  assert.match(key, /^[A-Za-z0-9-]{8,100}$/);
  assert.notEqual(key, newConfirmationKey());
});
