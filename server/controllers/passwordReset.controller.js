import { firebaseAuth, firestore } from "../config/firebase.js";
import { appLinkBase } from "../config/origins.js";
import { isMailConfigured, scrubSmtpError, sendPasswordResetMail } from "../services/mailService.js";
import { isActiveHrRecord } from "../utils/employeeDirectory.js";

// Firebase won't let this project point its reset emails at our own page, so the server
// creates the reset code with the Admin SDK and emails a link to /reset-password itself.
const WINDOW_MS = 15 * 60 * 1000;
const LIMITS = { email: 3, ip: 10 };
const attempts = new Map();

const isLimited = (key, limit) => {
  const now = Date.now();
  const times = (attempts.get(key) || []).filter((time) => now - time < WINDOW_MS);
  attempts.set(key, [...times, now]);
  return times.length >= limit;
};

export const requestPasswordReset = async (req, res) => {
  // Do not fall back to Firebase's generic reset email; only HR-linked records may reset.
  if (!(await isMailConfigured())) {
    return res.status(503).json({ success: false, code: "MAIL_NOT_CONFIGURED", message: "Email is not configured" });
  }

  // Without a configured address the live server sends nothing rather than guess a site.
  const base = appLinkBase(req.get("origin"));
  if (!base) {
    console.error("Password reset is not available: set APP_URL (or CLIENT_URL) to the app's https address.");
    return res.status(503).json({ success: false, code: "APP_URL_NOT_CONFIGURED", message: "Password reset is not available right now." });
  }

  const email = String(req.body.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ success: false, message: "Enter a valid email address." });
  }
  if (isLimited(`ip:${req.ip}`, LIMITS.ip) || isLimited(`email:${email}`, LIMITS.email)) {
    return res.status(429).json({ success: false, message: "Too many reset requests. Please try again in 15 minutes." });
  }

  // Same reply whether or not the account exists, so the form can't be used to find accounts.
  const done = () => res.json({ success: true });
  try {
    const user = await firebaseAuth.getUserByEmail(email).catch((error) => {
      if (error.code === "auth/user-not-found") return null;
      throw error;
    });
    if (!user || user.disabled) return done();
    const employeeSnapshot = await firestore
      .collection("employees")
      .where("uid", "==", user.uid)
      .limit(1)
      .get();
    if (
      employeeSnapshot.empty ||
      !isActiveHrRecord(employeeSnapshot.docs[0].data())
    ) {
      return done();
    }

    const firebaseLink = await firebaseAuth.generatePasswordResetLink(email);
    const code = new URL(firebaseLink).searchParams.get("oobCode");
    const link = `${base}/reset-password?mode=resetPassword&oobCode=${encodeURIComponent(code)}`;
    await sendPasswordResetMail({ to: email, name: user.displayName, link });
    return done();
  } catch (error) {
    // SMTP errors can quote the server's reply; never log credentials or the reset link.
    console.error("Password reset email failed:", scrubSmtpError(error.message));
    return res.status(500).json({ success: false, message: "We couldn't send the email. Please try again later." });
  }
};
