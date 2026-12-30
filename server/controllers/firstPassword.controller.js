import { firebaseAuth, firestore } from "../config/firebase.js";
import { newPasswordProblem } from "../utils/firstPassword.js";

// The change is made by the server, so the requirement is lifted only when the password really changed.
export const setFirstPassword = async (req, res) => {
  if (req.user.mustChangePassword !== true) return res.status(409).json({ success: false, message: "Your password does not need to be changed here." });
  if (Date.now() / 1000 - (req.user.auth_time || 0) > 600) return res.status(401).json({ success: false, message: "Sign in again, then choose your new password." });
  const problem = newPasswordProblem(req.body?.newPassword);
  if (problem) return res.status(400).json({ success: false, message: problem });
  try {
    await firebaseAuth.updateUser(req.user.uid, { password: req.body.newPassword });
    await firestore.collection("employees").doc(req.user.id).update({ mustChangePassword: false, passwordChangedAt: new Date().toISOString() });
    return res.json({ success: true, message: "Your password was changed. Sign in with it now." });
  } catch (error) {
    console.error("First password change failed:", error.code || "error");
    return res.status(500).json({ success: false, message: "The password could not be changed. Please try again." });
  }
};
