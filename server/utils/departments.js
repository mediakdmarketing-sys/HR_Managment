// Departments.
//
// The managed list lives in the database (the `departments` collection, see
// services/departmentService.js) and HR changes it in Settings > Departments. This file holds:
//   - DEPARTMENTS: only the list a new system starts with. It is written to the database the first
//     time HR adds, renames or removes a department, and is what the app uses until then.
//   - the pure helpers that compare, clean and accept department names.
// Nothing else keeps a list of department names: forms, filters, import checks and templates all
// receive the current list from the server.
//
// Employees and jobs keep whatever department they already have. A department that is not on the
// list but is already in use (a "legacy" one) stays selectable and valid, and is never rewritten.

export const DEPARTMENTS = Object.freeze([
  "Web Development",
  "Admin",
  "Social Media",
  "GHL CRM",
  "Content Writer",
  "SEO",
  "CSR",
  "Commission Calculator",
  "Human Resources",
  "Marketing",
]);

export const DEPARTMENT_NAME_LIMIT = 60;

/** A name with single spaces and no edges. */
export const cleanDepartmentName = (value) => String(value ?? "").trim().replace(/\s+/g, " ");

const key = (value) => cleanDepartmentName(value).toLowerCase();

/** Comparison key for "is this the same department": ignores case, spacing and punctuation. */
export const departmentKey = (value) => key(value).replace(/[^\p{L}\p{N}]/gu, "");

/** Standard departments first, then departments already in use, without case-insensitive repeats. */
export const departmentOptions = (inUse = [], base = DEPARTMENTS) => {
  const seen = new Set();
  const options = [];
  for (const value of [...base, ...inUse]) {
    const text = cleanDepartmentName(value);
    if (!text || seen.has(key(text))) continue;
    seen.add(key(text));
    options.push(text);
  }
  return options;
};

/**
 * The accepted spelling of a department, or null when it is not on the list.
 * Listed names win, so "seo" or "SEO " becomes "SEO"; then departments already in use.
 */
export const canonicalDepartment = (value, inUse = [], base = DEPARTMENTS) => {
  const wanted = key(value);
  if (!wanted) return null;
  return departmentOptions(inUse, base).find((option) => key(option) === wanted) ?? null;
};

export const departmentList = (options = DEPARTMENTS) => options.join(", ");

/** The problem with a proposed department name, or "" when it is acceptable. */
export const departmentNameProblem = (value) => {
  const name = cleanDepartmentName(value);
  if (!name) return "Enter a department name.";
  if (name.length < 2) return "A department name needs at least 2 characters.";
  if (name.length > DEPARTMENT_NAME_LIMIT) return `A department name can be up to ${DEPARTMENT_NAME_LIMIT} characters.`;
  if (!/^[\p{L}\p{N}][\p{L}\p{N} &\-/.,'()+]*$/u.test(name)) {
    return "Use letters, numbers and spaces (and & - / . , ' ( ) +), starting with a letter or number.";
  }
  return "";
};
