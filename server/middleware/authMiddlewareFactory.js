import { isAllowedSignIn } from "../utils/signInProvider.js";
import { PASSWORD_CHANGE_MESSAGE, passwordChangeRequired } from "../utils/firstPassword.js";
import { SECOND_FACTOR_MESSAGE, secondFactorMissing } from "../utils/secondFactor.js";

// Failures that say nothing about the session itself (identity service or database unreachable).
// They are answered with 503 so a network blip does not sign HR out.
const TRANSIENT = new Set(["auth/internal-error", "auth/network-request-failed", "auth/insufficient-permission", "app/network-error", "app/network-timeout", 4, 8, 13, 14]);
export const isTransientAuthError = (error) => TRANSIENT.has(error?.code);

export const createFirebaseHrAuthenticator = ({
  firebaseAuth,
  firestore,
  isActiveHrRecord,
}) => async (req, res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ success: false, message: "No token provided" });
  }

  const hrRecordFor = (uid) => firestore.collection("employees").where("uid", "==", uid).limit(1).get();

  try {
    // true: also refuse tokens of disabled or deleted accounts and of revoked (signed-out)
    // sessions, instead of accepting them until they expire.
    const decoded = await firebaseAuth.verifyIdToken(header.slice(7), true);
    if (!isAllowedSignIn(decoded)) {
      return res.status(403).json({ success: false, message: "Sign in with your email and password." });
    }
    const snapshot = await hrRecordFor(decoded.uid);
    if (snapshot.empty || !isActiveHrRecord(snapshot.docs[0].data())) {
      return res.status(403).json({ success: false, message: "Active HR access is required" });
    }
    if (secondFactorMissing(decoded)) {
      return res.status(403).json({ success: false, code: "MFA_REQUIRED", message: SECOND_FACTOR_MESSAGE });
    }
    if (passwordChangeRequired(snapshot.docs[0].data(), req.originalUrl)) {
      return res.status(403).json({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: PASSWORD_CHANGE_MESSAGE });
    }
    req.user = { ...decoded, ...snapshot.docs[0].data(), id: snapshot.docs[0].id };
    req.user.auth_time = decoded.auth_time;
    // For long-lived responses (the live data stream): asks again whether this sign-in is still
    // allowed. Token age is not checked, so a legitimate stream outlives the one-hour token.
    req.sessionStillValid = async () => {
      const account = await firebaseAuth.getUser(decoded.uid);
      const validSince = account.tokensValidAfterTime ? Date.parse(account.tokensValidAfterTime) : 0;
      if (account.disabled || (decoded.auth_time || 0) * 1000 < validSince) return false;
      const current = await hrRecordFor(decoded.uid);
      return !current.empty && isActiveHrRecord(current.docs[0].data());
    };
    return next();
  } catch (error) {
    if (isTransientAuthError(error)) {
      return res.status(503).json({ success: false, message: "Sign-in could not be checked just now. Please try again." });
    }
    return res.status(401).json({ success: false, message: "Invalid Firebase token" });
  }
};
