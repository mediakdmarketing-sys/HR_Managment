import { success, error } from "../utils/apiResponse.js";
import { firebaseAuth, firestore } from "../config/firebase.js";
import { isActiveHrRecord } from "../utils/employeeDirectory.js";
import { isTransientAuthError } from "../middleware/authMiddlewareFactory.js";
import { isAllowedSignIn } from "../utils/signInProvider.js";
import { SECOND_FACTOR_MESSAGE, secondFactorMissing } from "../utils/secondFactor.js";
import { hrAccess } from "../services/hrAccess.js";
import { isSupportedTimeZone } from "../utils/officialTime.js";
import { TIME_ZONE_PREFERENCE_FIELD, timeZonePreferenceOf } from "../utils/timeZonePreference.js";

// export const register = async (req, res) => {
//   try {
//     const { name, email, phone, password } = req.body;

//     const user = await authService.registerUser(name, email, phone, password);

//     success(res, "User registered successfully", user, 201);
//   } catch (err) {
//     error(res, err.message);
//   }
// };

export const login = async (req, res) => {
  try {
    const { idToken } = req.body;

    if (!idToken) {
      return error(res, "Firebase ID token is required", 400);
    }

    const decoded = await firebaseAuth.verifyIdToken(idToken, true);
    if (!isAllowedSignIn(decoded)) return error(res, "Sign in with your email and password.", 401);
    const snapshot = await firestore
      .collection("employees")
      .where("uid", "==", decoded.uid)
      .limit(1)
      .get();
    if (snapshot.empty || !isActiveHrRecord(snapshot.docs[0].data())) {
      // The person has just proved who they are, so saying why they are refused reveals nothing (QA P-1).
      const record = snapshot.empty ? null : snapshot.docs[0].data();
      if (record?.status === "Active" && record.role !== "HR") {
        return error(res, "This account does not have access to the HR system. Please ask HR if you need access.", 403);
      }
      return error(res, "User not found or inactive", 401);
    }
    const user = { id: snapshot.docs[0].id, ...snapshot.docs[0].data() };
    if (secondFactorMissing(decoded)) return res.status(403).json({ success: false, code: "MFA_REQUIRED", message: SECOND_FACTOR_MESSAGE });

    // Tells the other HR users the first time a newly added person gets in; never blocks the sign-in.
    if (user.hrFirstSignInNoticePending === true) {
      await hrAccess.noticeFirstSignIn(user).catch((failure) => console.error("First sign-in notice failed:", failure.code || "error"));
    }

    success(res, "Login successful", {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        timeZone: timeZonePreferenceOf(user),
        ...(user.mustChangePassword === true ? { mustChangePassword: true } : {}),
      },
      token: idToken,
    });
  } catch {
    // The provider's error text (token expiry, project details) is not sent to the browser.
    error(res, "Sign-in could not be verified. Please sign in again.", 401);
  }
};

// Who the server says the signed-in person is: the browser checks its stored role against this (QA P-2).
export const me = (req, res) => {
  const { id, name, email, role, mustChangePassword } = req.user;
  return success(res, "Signed in", { user: { id, name, email, role, timeZone: timeZonePreferenceOf(req.user), ...(mustChangePassword === true ? { mustChangePassword } : {}) } });
};

// Saves the signed-in person's own time zone. The record written is always the one the sign-in token
// belongs to: nothing in the request can name another user.
export const saveMyTimeZone = async (req, res) => {
  const { timeZone } = req.body || {};
  if (!isSupportedTimeZone(timeZone)) return error(res, "Choose Sri Lanka time or New York time.", 400);
  try {
    await firestore.collection("employees").doc(req.user.id).update({ [TIME_ZONE_PREFERENCE_FIELD]: timeZone });
    return success(res, "Time zone saved", { timeZone });
  } catch (failure) {
    console.error("Time zone could not be saved:", failure.code || "error");
    return error(res, "The time zone could not be saved. Please try again.", 500);
  }
};

export const logout = async (req, res) => {
  try {
    res.clearCookie("token", {
      httpOnly: true,
      secure: false,
      sameSite: "lax",
    });

    const header = req.headers?.authorization;
    if (header?.startsWith("Bearer ")) {
      let decoded = null;
      try {
        // Only a session that is still valid may end the account's sessions.
        decoded = await firebaseAuth.verifyIdToken(header.slice(7), true);
      } catch (failure) {
        if (isTransientAuthError(failure)) throw failure;
        // Already expired, revoked or disabled: there is nothing left to end.
      }
      // Ends every session of this account, on all devices.
      if (decoded) await firebaseAuth.revokeRefreshTokens(decoded.uid);
    }

    success(res, "Logout successful", null, 200);
  } catch (failure) {
    console.error("Sign-out could not end the session:", failure.code || "error");
    error(res, "You are signed out on this device, but the session could not be ended on the server. Please try again.", 503);
  }
};
