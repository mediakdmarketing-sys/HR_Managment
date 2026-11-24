// The two kinds of leave that can be requested. The list is fixed by company policy: nobody can add a type,
// and there are no balances. The three fixed paid holidays are never requested; they apply by themselves.
export const PERSONAL_LEAVE_TYPE = "Personal Leave";
export const CULTURAL_LEAVE_TYPE = "Cultural holiday";

export const LEAVE_TYPES = [
  { id: "personal", name: PERSONAL_LEAVE_TYPE, paid: false, description: "Every other leave. Always unpaid, and it must be approved before it starts." },
  { id: "cultural", name: CULTURAL_LEAVE_TYPE, paid: true, description: "Two paid days a year after 3 completed months, with manager approval given before the day." },
];

export const normalizeLeavePolicyName = (value) =>
  typeof value === "string"
    ? value.trim().replace(/\s+/g, " ").toLowerCase()
    : "";

export const isCulturalLeave = (type) => normalizeLeavePolicyName(type) === normalizeLeavePolicyName(CULTURAL_LEAVE_TYPE);
