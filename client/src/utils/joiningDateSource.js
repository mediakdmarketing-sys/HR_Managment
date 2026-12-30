// Where a joining date comes from: the client's mirror of server/utils/joiningDateSource.js, used by the
// Employee Edit form, the Add Employee form and the import dialog so they show the same messages the
// server returns. The rules below are kept identical to the server's (a unit test compares them) and
// both sides run the same fixture of cases (server/test/fixtures/joiningDateSource.cases.json).
import { officialToday } from "./officialTime.js";

export const SOURCE_TYPES = Object.freeze([
  { value: "offer_letter", label: "Offer Letter" },
  { value: "employment_contract", label: "Employment Contract" },
  { value: "employee_agreement", label: "Employee Agreement" },
  { value: "signed_amendment", label: "Later signed amendment" },
  { value: "hr_record", label: "HR record" },
  { value: "other", label: "Other" },
]);
export const SOURCE_TYPE_VALUES = Object.freeze(SOURCE_TYPES.map((type) => type.value));
// "HR record" and "Other" have no document of their own, so they need a description and a reason.
export const DESCRIPTION_REQUIRED_TYPES = Object.freeze(["hr_record", "other"]);
export const MODES = Object.freeze(["edit", "create", "import"]);

export const LIMITS = Object.freeze({ reference: 200, description: 500, reason: 500, minReason: 10 });

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (value) => {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const text = (value) => (typeof value === "string" ? value.trim() : "");

export const MESSAGES = Object.freeze({
  type: "Choose where the joining date comes from: Offer Letter, Employment Contract, Employee Agreement, a later signed amendment, HR record or Other.",
  reference: "Enter the reference of the source document (its title or number).",
  referenceLong: `The source reference must be ${LIMITS.reference} characters or fewer.`,
  documentDate: "Enter the date of the source document as a valid YYYY-MM-DD date.",
  documentFuture: "The date of the source document cannot be in the future.",
  signedOn: "The signing date must be a valid YYYY-MM-DD date.",
  signedFuture: "The signing date cannot be in the future.",
  description: "Describe the source. This is required for HR record and Other.",
  descriptionLong: `The source description must be ${LIMITS.description} characters or fewer.`,
  reasonEdit: `Enter a reason of at least ${LIMITS.minReason} characters for this change.`,
  reasonRequired: `Enter a reason of at least ${LIMITS.minReason} characters. It is required for HR record and Other.`,
  reasonLong: `The reason must be ${LIMITS.reason} characters or fewer.`,
  mode: "The joining date source was checked in an unknown way.",
});

/**
 * Checks one source. `mode`: "edit" (a reason is always required), "create" or "import" (a reason is
 * required only for HR record and Other). `today` is the New York date, so a future date is the
 * same wherever the check runs. Returns { ok: true, value } or { ok: false, error }; never throws.
 */
export const validateJoiningDateSource = (raw, { mode, today = officialToday() } = {}) => {
  if (!MODES.includes(mode)) return { ok: false, error: MESSAGES.mode };
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const type = text(input.type);
  if (!SOURCE_TYPE_VALUES.includes(type)) return { ok: false, error: MESSAGES.type };
  const reference = text(input.reference);
  if (!reference) return { ok: false, error: MESSAGES.reference };
  if (reference.length > LIMITS.reference) return { ok: false, error: MESSAGES.referenceLong };
  const documentDate = text(input.documentDate);
  if (!isIsoDate(documentDate)) return { ok: false, error: MESSAGES.documentDate };
  if (documentDate > today) return { ok: false, error: MESSAGES.documentFuture };
  const signedOn = text(input.signedOn);
  if (signedOn) {
    if (!isIsoDate(signedOn)) return { ok: false, error: MESSAGES.signedOn };
    if (signedOn > today) return { ok: false, error: MESSAGES.signedFuture };
  }
  const describes = DESCRIPTION_REQUIRED_TYPES.includes(type);
  const description = text(input.description);
  if (describes && !description) return { ok: false, error: MESSAGES.description };
  if (description.length > LIMITS.description) return { ok: false, error: MESSAGES.descriptionLong };
  const reason = text(input.reason);
  if (reason.length > LIMITS.reason) return { ok: false, error: MESSAGES.reasonLong };
  if (mode === "edit" && reason.length < LIMITS.minReason) return { ok: false, error: MESSAGES.reasonEdit };
  if (mode !== "edit" && describes && reason.length < LIMITS.minReason) return { ok: false, error: MESSAGES.reasonRequired };
  return { ok: true, value: { type, reference, documentDate, signedOn, description, reason } };
};

/** An empty source, for a form that has not asked yet. */
export const emptySource = () => ({ type: "", reference: "", documentDate: "", signedOn: "", description: "", reason: "" });
/** True when HR has typed nothing in any source field. */
export const sourceIsBlank = (source) => !source || Object.values(source).every((value) => !String(value ?? "").trim());
