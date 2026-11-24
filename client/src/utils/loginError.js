// Why a sign-in failed, in words. `error` comes from Firebase (error.code) or from the HRMS server (axios).
// A wrong email and a wrong password get the same message, so it does not reveal which accounts exist.
const WRONG_CREDENTIALS = ["auth/invalid-credential", "auth/invalid-login-credentials", "auth/user-not-found", "auth/wrong-password"];

export const loginErrorMessage = (error) => {
  if (error?.response?.data?.message) return error.response.data.message;
  if (WRONG_CREDENTIALS.includes(error?.code)) return "The email or password is not correct.";
  if (error?.code === "auth/too-many-requests") return "Too many attempts. Wait a few minutes, then try again.";
  if (error?.code === "auth/user-disabled") return "This account has been disabled. Contact HR.";
  // No answer at all: the sign-in service or the HRMS server could not be reached.
  if (error?.code === "auth/network-request-failed" || (error?.request && !error.response)) return "The server could not be reached. Check that it has finished starting, then try again.";
  return "Login failed";
};
