import { test, expect } from "@playwright/test";

// Two-step sign-in against a stand-in for Firebase's sign-in service: a password that needs a
// code, a wrong code, and an account that must set the second step up. Nothing leaves this computer.
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const idToken = (extra = {}) => `${b64({ alg: "none", typ: "JWT" })}.${b64({ sub: "uid-hr", user_id: "uid-hr", iat: 1_800_000_000, auth_time: 1_800_000_000, exp: 4_000_000_000, firebase: { sign_in_provider: "password", ...extra } })}.x`;

const install = async (page, state) => {
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    // The API is called with credentials, so the origin has to be named.
    const cors = { "Access-Control-Allow-Origin": request.headers().origin || "http://localhost:5173", "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "authorization, content-type, x-client-version, x-firebase-gmpid, x-firebase-client, x-firebase-appcheck" };
    const reply = (body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: cors, body: JSON.stringify(body) });
    if (request.method() === "OPTIONS") return reply({});
    const body = request.postDataJSON?.() ?? null;
    if (url.host === "identitytoolkit.googleapis.com") {
      if (url.pathname.endsWith("accounts:signInWithPassword")) {
        return reply(state.enrolled
          ? { localId: "uid-hr", email: "hr@example.test", mfaPendingCredential: "pending", mfaInfo: [{ mfaEnrollmentId: "factor-1", displayName: "Authenticator app", totpInfo: {}, enrolledAt: "2026-01-01T00:00:00Z" }] }
          : { localId: "uid-hr", email: "hr@example.test", idToken: idToken(), refreshToken: "r", expiresIn: "3600", registered: true });
      }
      if (url.pathname.endsWith("accounts/mfaSignIn:finalize")) {
        state.codes.push(body.totpVerificationInfo?.verificationCode);
        return body.totpVerificationInfo?.verificationCode === "123456"
          ? reply({ idToken: idToken({ sign_in_second_factor: "totp" }), refreshToken: "r" })
          : reply({ error: { code: 400, message: "INVALID_CODE" } }, 400);
      }
      if (url.pathname.endsWith("accounts:lookup")) return reply({ users: [{ localId: "uid-hr", email: "hr@example.test", emailVerified: true, providerUserInfo: [{ providerId: "password", rawId: "hr@example.test" }] }] });
      if (url.pathname.endsWith("accounts/mfaEnrollment:start")) return reply({ totpSessionInfo: { sharedSecretKey: "FICTIONALSECRETKEY", verificationCodeLength: 6, hashingAlgorithm: "SHA1", periodSec: 30, sessionInfo: "s", finalizeEnrollmentTime: 4_000_000_000 } });
      return reply({});
    }
    if (url.host === "securetoken.googleapis.com") return reply({ id_token: idToken(), refresh_token: "r", expires_in: "3600" });
    if (url.host !== "localhost:5000") return route.abort();
    if (url.pathname === "/api/auth/login") {
      state.logins.push(body);
      return state.requireSecondStep
        ? reply({ success: false, code: "MFA_REQUIRED", message: "Set up two-step sign-in to continue." }, 403)
        : reply({ success: true, data: { token: body.idToken, user: { id: "HR1", name: "Test HR", role: "HR" } } });
    }
    return reply({ success: true, data: [] });
  });
};
const signIn = async (page) => {
  await page.goto("/login");
  await page.getByPlaceholder("Email Address").fill("hr@example.test");
  await page.getByPlaceholder("Password").fill("Fictional-pass-1");
  await page.getByRole("button", { name: "Login", exact: true }).click();
};

test("an account with two-step sign-in is let in only after the right code", async ({ page }) => {
  const state = { enrolled: true, codes: [], logins: [] };
  await install(page, state);
  await signIn(page);
  const field = page.getByLabel("6-digit code from your authenticator app");
  await field.fill("000000");
  await page.getByRole("button", { name: "Verify code" }).click();
  await expect.poll(() => state.codes).toEqual(["000000"]);
  await expect(page.getByText("That code is not right.", { exact: false })).toBeVisible();
  expect(state.logins).toEqual([]);
  await field.fill("123456");
  await page.getByRole("button", { name: "Verify code" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(state.logins).toHaveLength(1);
});

test("when the system requires a second step, it can be set up from the sign-in page", async ({ page }) => {
  const state = { enrolled: false, requireSecondStep: true, codes: [], logins: [] };
  await install(page, state);
  await signIn(page);
  await expect(page.getByText("This system requires two-step sign-in.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Set up authenticator app" }).click();
  await expect(page.getByTestId("two-step-key")).toHaveText("FICTIONALSECRETKEY");
  await expect(page).toHaveURL(/\/login$/);
});
