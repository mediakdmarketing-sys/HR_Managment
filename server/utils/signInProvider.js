// The HRMS has one way to sign in: email and password. A token created another way (Google,
// anonymous, phone, custom token) is refused even if its account is linked to an HR record,
// because those routes do not go through the password rules.
export const isAllowedSignIn = (decoded) => {
  const provider = decoded?.firebase?.sign_in_provider;
  return !provider || provider === "password";
};
