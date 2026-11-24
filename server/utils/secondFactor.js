// Two-step sign-in. With REQUIRE_MFA=true every request needs a sign-in that used a second step.
// Leave it unset until TOTP is enabled for the Firebase project and HR users have been told:
// accounts without it can set it up from the sign-in page.
export const SECOND_FACTOR_MESSAGE = "Set up two-step sign-in to continue.";

export const secondFactorMissing = (decoded, env = process.env) =>
  env.REQUIRE_MFA === "true" && !decoded?.firebase?.sign_in_second_factor;
