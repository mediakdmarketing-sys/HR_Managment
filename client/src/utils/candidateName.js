// How a candidate's name is shown. The name is never guessed: without a confirmed or
// extracted name the candidate is shown by email address and flagged.

const SOURCE_LABELS = {
  hr_verified: "Verified by HR",
  cv: "From CV",
  email_body: "From application email",
};

export const candidateDisplayName = (candidate) =>
  String(candidate?.name || "").trim() || candidate?.email || "Name not recorded";

export const nameSourceLabel = (candidate) =>
  SOURCE_LABELS[candidate?.nameSource] || (candidate?.name ? "Not checked (recorded before name extraction)" : "No name found");

export const nameNeedsReview = (candidate) =>
  Boolean(candidate) && candidate.nameSource !== "hr_verified" &&
  (!candidate.name || !candidate.nameSource || Boolean(candidate.nameReview?.required));

export const suggestionLabel = (key) => ({ cv: "From CV", emailBody: "From email", current: "Current" }[key] || key);
