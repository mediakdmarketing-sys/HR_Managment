// Turns what was read from an uploaded Offer Letter into the values of the three Salary Terms forms.
// PURE. A value the document does not state stays empty, and a field on which two documents disagree is left
// empty too: every such field gets a flag { level: "missing" | "check" | "conflict", message } and nothing else does.
export const FLAG_LABELS = { missing: "Not found", check: "Check", conflict: "Conflict" };
const SOURCE_TYPE = { "Offer Letter": "offerLetter", "Employment Contract": "employmentContract" };
const RANK = { check: 1, missing: 2, conflict: 3 };

const addFlag = (flags, field, level, message) => {
  const current = flags[field];
  if (!current) flags[field] = { level, message };
  else if (!current.message.includes(message)) flags[field] = { level: RANK[level] > RANK[current.level] ? level : current.level, message: `${current.message} ${message}` };
};
const need = (flags, form, field, message = "Not found in the document. Enter it from the letter.") => {
  if (!String(form[field] ?? "").trim() && !flags[field]) addFlag(flags, field, "missing", message);
};
const copyFlags = (flags, list, fields) => {
  for (const item of list || []) if (fields[item.field]) addFlag(flags, fields[item.field], item.level, item.message);
};
const disagreement = (conflict) => `The documents disagree: ${conflict.values.map((item) => `${item.fileName} says ${item.value}`).join("; ")}.`;
const conflictOn = (conflicts, field, month) => (conflicts || []).find((item) => item.field === field && (!month || item.label === `Salary for ${month}`));
const fileNote = (document) => {
  const payDay = document.facts.otherTerms.find((term) => term.label === "Pay day");
  return `Filled from the uploaded file "${document.fileName}".${payDay ? ` Pay day: ${payDay.value}.` : ""}`.slice(0, 500);
};
const nameWarning = (flags, field, document) => {
  if (document.nameCheck === "differs") addFlag(flags, field, "conflict", `The letter appears to be addressed to "${document.facts.employeeName}", not to this employee.`);
  else if (document.nameCheck === "unknown") addFlag(flags, field, "check", "The name the letter is addressed to could not be read. Check it is this employee's.");
};

export const salaryPrefill = (document, line, conflicts = []) => {
  const { facts } = document;
  const flags = {};
  const form = {
    effectiveFromMonth: line.fromMonth || "", amount: line.amount || "", currency: line.currency || "",
    inclusiveOfAllowances: line.allInclusive === "yes" ? "yes" : line.allInclusive === "no" ? "no" : "unstated",
    sourceType: SOURCE_TYPE[document.category] || "other", documentName: (document.title || document.fileName).slice(0, 150),
    reference: facts.reference || "", issueDate: facts.issueDate || "", effectiveDate: line.effectiveDate || "",
    signedStatus: "", signedOn: facts.signedOn || "", note: fileNote(document), personnelDocumentId: document.documentId,
  };
  const lineFields = { fromMonth: "effectiveFromMonth", amount: "amount", currency: "currency", effectiveDate: "effectiveDate", allInclusive: "inclusiveOfAllowances", toMonth: "effectiveFromMonth" };
  copyFlags(flags, line.issues, lineFields);
  copyFlags(flags, facts.flags, { issueDate: "issueDate", signedOn: "signedOn", signedStatus: "signedStatus", reference: "reference" });
  const conflict = conflictOn(conflicts, "salary", line.fromMonth);
  if (conflict) {
    form.amount = "";
    addFlag(flags, "amount", "conflict", `${disagreement(conflict)} Enter the one that applies.`);
  }
  nameWarning(flags, "documentName", document);
  need(flags, form, "effectiveFromMonth");
  need(flags, form, "amount");
  need(flags, form, "currency");
  need(flags, form, "reference");
  need(flags, form, "issueDate");
  return { form, flags };
};

export const registerPrefill = (document, conflicts = []) => {
  const { facts } = document;
  const flags = {};
  const lines = facts.salaryLines.map((line, index) => {
    const conflict = conflictOn(conflicts, "salary", line.fromMonth);
    for (const issue of line.issues) addFlag(flags, "lines", issue.level, `Line ${index + 1}: ${issue.message}`);
    if (conflict) addFlag(flags, "lines", "conflict", `Line ${index + 1}: ${disagreement(conflict)}`);
    return { fromMonth: line.fromMonth || "", toMonth: line.toMonth || "", amount: conflict ? "" : line.amount || "", currency: line.currency || "", allInclusive: line.allInclusive };
  });
  const form = {
    type: SOURCE_TYPE[document.category] || "other", description: SOURCE_TYPE[document.category] ? "" : document.title || document.fileName,
    reference: (facts.reference || "").slice(0, 200), issueDate: facts.issueDate || "", effectiveDate: facts.startDate || "", endDate: "",
    signedStatus: "", signedOn: facts.signedOn || "", validity: "valid", identityConfirmed: false, relationshipKind: "standalone", relationshipDocumentId: "", contractId: "",
    lines: lines.length ? lines : [{ fromMonth: "", toMonth: "", amount: "", currency: "", allInclusive: "unknown" }], personnelDocumentId: document.documentId,
  };
  copyFlags(flags, facts.flags, { issueDate: "issueDate", signedOn: "signedOn", signedStatus: "signedStatus", reference: "reference", startDate: "effectiveDate", salary: "lines" });
  nameWarning(flags, "reference", document);
  need(flags, form, "reference");
  return { form, flags };
};

// The Full Day Rate form, only where the letter states a day rate; HR enters the reason and saves.
export const rateFill = (document) => {
  const { fullDayRate, increment, startDate } = document.facts;
  return {
    key: `${document.documentId}-${Date.now()}`,
    form: {
      effectiveFromMonth: fullDayRate.fromMonth || (startDate || "").slice(0, 7), fullDayRate: fullDayRate.amount,
      increment: increment?.amount || "", reason: `From the uploaded file ${document.fileName}`.slice(0, 500),
    },
  };
};

/**
 * What a letter says about the employee record, beside what the record holds. Only stated values are offered.
 * `differs` marks a value that would replace one already there.
 */
export const employeeFields = (document, employee, conflicts = []) => {
  const { facts } = document;
  const startDisputed = conflicts.some((item) => item.field === "startDate");
  return [
    { field: "name", label: "Name", found: facts.employeeName, current: employee?.name || "" },
    { field: "joiningDate", label: "Joining date", found: startDisputed ? "" : facts.startDate, current: employee?.joiningDate || "" },
    { field: "designation", label: "Job title", found: facts.jobTitle, current: employee?.designation || "" },
    { field: "department", label: "Department", found: facts.department, current: employee?.department || "" },
  ].filter((item) => item.found).map((item) => ({
    ...item,
    same: item.found.trim().toLowerCase() === item.current.trim().toLowerCase(),
    differs: Boolean(item.current) && item.found.trim().toLowerCase() !== item.current.trim().toLowerCase(),
  }));
};

/**
 * The document a form is filled from when HR just opens it: only when nothing disagrees. Documents that state
 * the same things count as one; a letter addressed to somebody else never counts. null means HR must choose.
 */
export const suggestedDocument = (reading) => {
  if (!reading || reading.conflicts.length) return null;
  return reading.documents.find((document) => document.facts && document.nameCheck !== "differs") || null;
};

/** The first stated salary for which no salary term has been saved yet. */
export const unsavedSalaryLine = (document, terms) => document?.facts.salaryLines
  .find((line) => line.fromMonth && !terms.some((term) => term.status !== "withdrawn" && term.effectiveFromMonth === line.fromMonth)) || null;
