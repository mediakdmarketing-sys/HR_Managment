// An account set up with a temporary password may do nothing else until its owner has chosen a new one.
const ALLOWED = /^\/api\/auth\/(me|first-password)\/?(\?|$)/;

export const PASSWORD_CHANGE_MESSAGE = "Choose your own password to continue.";

export const passwordChangeRequired = (record, url) => record?.mustChangePassword === true && !ALLOWED.test(String(url || ""));

export const newPasswordProblem = (value) => {
  const password = typeof value === "string" ? value : "";
  if (password.length < 12) return "Use at least 12 characters.";
  if (password.length > 128) return "Use 128 characters or fewer.";
  if (!/[a-z]/i.test(password) || !/\d/.test(password)) return "Include at least one letter and one number.";
  return "";
};
