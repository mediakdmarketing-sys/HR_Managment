import { isRecentlyAuthenticated } from "./employeeDirectory.js";

/**
 * Proof that the signed-in user has just typed their password. The sign-in token is verified by
 * Firebase on every request (signature, expiry); its auth_time is when the password was last
 * checked and its sign-in provider must be "password". Nothing the browser says about a password
 * is believed: only a token Firebase issued after a real re-authentication carries a recent
 * auth_time.
 */
export const hasRecentPasswordProof = (user, now = Date.now()) =>
  isRecentlyAuthenticated(user?.auth_time, now) && user?.firebase?.sign_in_provider === "password";
