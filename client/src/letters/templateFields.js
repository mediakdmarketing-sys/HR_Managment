// What belongs to one person rather than to the letter's wording. A saved template leaves these out.
const PERSONAL = new Set([
  "date", "referenceNo", "title", "fullName", "address", "nationalId", "email", "phone", "startDate", "endDate",
  "salaryAmount", "salaryWords", "initialSalaryAmount", "initialSalaryWords", "salaryChangeMonth", "currentlyEmployed", "lastWorkingDate", "agreementDate", "format",
  ...[1, 2].flatMap((number) => ["Name", "Position", "Company", "Relation", "Email", "Phone"].map((key) => `referee${number}${key}`)),
]);

export const templateFieldsOf = (letter) => Object.fromEntries(
  Object.entries(letter).filter(([key, value]) => !PERSONAL.has(key) && (typeof value === "string" || typeof value === "boolean")),
);

// A template fills in the wording; the person's own details stay as they are.
export const applyTemplate = (letter, template) => ({
  ...letter,
  ...Object.fromEntries(Object.entries(template.fields || {}).filter(([key]) => key in letter && !PERSONAL.has(key))),
});
