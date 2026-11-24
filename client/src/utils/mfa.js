// Two-step sign-in with an authenticator app (time-based codes), through Firebase Authentication.
// It works only once the project allows TOTP as a second factor; until then nobody can enrol and
// sign-in is unchanged.
import { getMultiFactorResolver, multiFactor, sendEmailVerification, TotpMultiFactorGenerator } from "firebase/auth";
import { firebaseAuth } from "../config/firebase";

export const isSecondFactorRequired = (error) => error?.code === "auth/multi-factor-auth-required";

/** Finishes a sign-in (or password confirmation) that stopped to ask for the code. */
export const resolveSecondFactor = async (error, code) => {
  const resolver = getMultiFactorResolver(firebaseAuth, error);
  const hint = resolver.hints.find((item) => item.factorId === TotpMultiFactorGenerator.FACTOR_ID);
  if (!hint) throw new Error("This account uses a second step this app does not support. Ask your administrator.");
  return resolver.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code));
};

export const enrolledFactors = (user) => multiFactor(user).enrolledFactors;

export const beginEnrollment = async (user) => {
  const session = await multiFactor(user).getSession();
  const secret = await TotpMultiFactorGenerator.generateSecret(session);
  return { secret, key: secret.secretKey, link: secret.generateQrCodeUrl(user.email, "HRMS") };
};

export const finishEnrollment = (user, secret, code) =>
  multiFactor(user).enroll(TotpMultiFactorGenerator.assertionForEnrollment(secret, code), "Authenticator app");

export const removeFactor = (user, factor) => multiFactor(user).unenroll(factor);
export const sendVerification = (user) => sendEmailVerification(user);

export { mfaErrorMessage } from "./mfaMessages";
