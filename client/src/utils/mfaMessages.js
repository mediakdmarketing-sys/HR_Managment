// Plain-language wording for two-step sign-in failures. No Firebase imports, so it is unit-tested.
// Firebase's own wording ("Missing phoneEnrollmentInfo", "Firebase: Error (auth/...)") means nothing to the
// person signing in, and it is a sign the request itself was wrong, not the code they typed (QA A-1).
const isProviderJargon = (message) => /phoneEnrollmentInfo|^Firebase:|auth\/[a-z-]+/i.test(String(message || ""));
const GENERIC = "Two-step sign-in could not be completed. Check your authenticator app code and try again; if it keeps failing, ask HR to reset it.";

export const mfaErrorMessage = (error) => ({
  "auth/invalid-verification-code": "That code is not right. Check your authenticator app and try again.",
  "auth/totp-challenge-timeout": "The code step took too long. Start again.",
  "auth/operation-not-allowed": "Two-step sign-in has not been switched on for this system yet.",
  "auth/unverified-email": "Verify your email address first.",
  "auth/requires-recent-login": "Confirm your password again to make this change.",
  "auth/too-many-requests": "Too many attempts. Please wait a few minutes and try again.",
}[error?.code] || (error?.message && !isProviderJargon(error.message) ? error.message : GENERIC));
