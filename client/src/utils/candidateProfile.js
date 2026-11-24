// The editable fields of a candidate profile: their groups, a draft copy for the edit form and
// the checks made before saving.
export const PROFILE_GROUPS = [
  { title: "Contact", fields: [["name", "Full name"], ["email", "Email"], ["phone", "Phone"]] },
  { title: "Professional", fields: [["role", "Role"], ["experience", "Experience"], ["location", "Location"]] },
  { title: "Record", fields: [["source", "Source"]] },
];
export const PROFILE_KEYS = PROFILE_GROUPS.flatMap((group) => group.fields.map(([key]) => key));
export const profileDraftOf = (candidate) => Object.fromEntries(PROFILE_KEYS.map((key) => [key, candidate[key] || ""]));

export const profileErrors = (draft) => {
  const errors = {};
  if (!String(draft.name || "").trim()) errors.name = "Enter the candidate's name.";
  const email = String(draft.email || "").trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Enter a valid email address.";
  return errors;
};
