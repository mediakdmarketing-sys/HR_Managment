// Department helpers for the browser. The list of departments itself is not kept here: HR manages
// it in Settings > Departments, and the server sends the current names with the employee options,
// the job form and the Departments page. (Server copy of these helpers: server/utils/departments.js.)
//
// Employees and jobs keep whatever department they already have. A department that is not on the
// list but is already in use (a "legacy" one) stays selectable and valid, and is never rewritten.

/** A name with single spaces and no edges. */
export const cleanDepartmentName = (value) => String(value ?? "").trim().replace(/\s+/g, " ");

const key = (value) => cleanDepartmentName(value).toLowerCase();

/** Comparison key for "is this the same department": ignores case, spacing and punctuation. */
export const departmentKey = (value) => key(value).replace(/[^\p{L}\p{N}]/gu, "");

/** The listed departments first, then departments already in use, without case-insensitive repeats. */
export const departmentOptions = (inUse = [], base = []) => {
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

/** The accepted spelling of a department, or null when it is not among the given names. */
export const canonicalDepartment = (value, inUse = [], base = []) => {
  const wanted = key(value);
  if (!wanted) return null;
  return departmentOptions(inUse, base).find((option) => key(option) === wanted) ?? null;
};

export const departmentList = (options = []) => options.join(", ");

/** The problem with a proposed department name, or "" when it is acceptable (the server checks again). */
export const departmentNameProblem = (value) => {
  const name = cleanDepartmentName(value);
  if (!name) return "Enter a department name.";
  if (name.length < 2) return "A department name needs at least 2 characters.";
  if (name.length > 60) return "A department name can be up to 60 characters.";
  if (!/^[\p{L}\p{N}][\p{L}\p{N} &\-/.,'()+]*$/u.test(name)) {
    return "Use letters, numbers and spaces (and & - / . , ' ( ) +), starting with a letter or number.";
  }
  return "";
};
