// Who the assigned approver is, as an employee ID. Records name their team lead; two people can share a
// name, so the saved ID picks between them, and a name that stays ambiguous gives nobody the right.
export const approverIdOf = (employee, people) => {
  const name = String(employee?.assignedTeamLead || "").trim();
  if (!name || name === "Not assigned") return "";
  const matches = people.filter((person) => String(person.name || "").trim() === name && person.id !== employee.id);
  if (matches.some((person) => person.id === employee.assignedTeamLeadId)) return employee.assignedTeamLeadId;
  return matches.length === 1 ? matches[0].id : "";
};
