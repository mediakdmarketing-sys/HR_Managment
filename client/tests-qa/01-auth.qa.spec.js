import process from "node:process";
import { test } from "@playwright/test";
import { tc, expect, resetData, signIn, signInAs, watch } from "./support.js";

test.beforeAll(async () => { if (!process.env.QA_SKIPS_ONLY) await resetData(); });

const M = "Authentication & Roles";
const stored = (page) => page.evaluate(() => ({ token: localStorage.getItem("token"), user: JSON.parse(localStorage.getItem("user") || "null") }));

tc("AUTH-001", { module: M, feature: "Login page", role: "Signed out", severity: "High", scenario: "The login page shows the email, password and forgot-password controls",
  pre: "Not signed in", steps: "1. Open /login", data: "-", expected: "Email Address and Password fields, a Login button and a Forgot Password link are visible" }, async ({ page, note, shot }) => {
  await page.goto("/login");
  // The first page of a run waits for the development server to compile the app.
  await expect(page.getByPlaceholder("Email Address")).toBeVisible({ timeout: 30000 });
  await expect(page.getByPlaceholder("Password")).toBeVisible();
  await expect(page.getByRole("button", { name: "Login", exact: true })).toBeVisible();
  await expect(page.getByText("Forgot Password?")).toBeVisible();
  await shot(page, "login");
  note("Email, password, Login button and Forgot Password link shown.");
});

tc("AUTH-002", { module: M, feature: "Login", role: "HR", severity: "Critical", scenario: "An active HR user signs in and reaches the dashboard",
  pre: "Account hana@example.test (HR, full access) exists", steps: "1. Open /login\n2. Enter the email and password\n3. Click Login", data: "hana@example.test / QA test password", expected: "Redirected to /dashboard; the token and user (role HR) are stored" }, async ({ page, note, shot }) => {
  const seen = watch(page);
  await signInAs(page);
  const { token, user } = await stored(page);
  expect(token).toBeTruthy();
  expect(user.role).toBe("HR");
  await expect(page.getByText(/Kavitha|Hana/).first()).toBeVisible({ timeout: 15000 });
  await shot(page, "dashboard");
  note(`Dashboard opened; stored role ${user.role}; console errors ${seen.errors.length}; failed requests ${seen.failed.length}.`);
  expect(seen.pageErrors).toEqual([]);
});

tc("AUTH-003", { module: M, feature: "Login", role: "Signed out", severity: "High", scenario: "A wrong password is refused with a clear message",
  pre: "Not signed in", steps: "1. Open /login\n2. Enter a valid email and a wrong password\n3. Click Login", data: "hana@example.test / wrong password", expected: "An error message is shown, the page stays on /login and no token is stored" }, async ({ page, note, shot }) => {
  await signIn(page, "hana@example.test", "not-the-password");
  await expect(page.getByText(/not correct|incorrect|invalid|wrong/i).first()).toBeVisible({ timeout: 15000 });
  await expect(page).toHaveURL(/login/);
  expect((await stored(page)).token).toBeNull();
  await shot(page, "wrong-password");
  note("Refused with an error toast; still on /login; no token stored.");
});

tc("AUTH-004", { module: M, feature: "Login validation", role: "Signed out", severity: "Medium", scenario: "Empty fields are refused before any request is sent",
  pre: "Not signed in", steps: "1. Open /login\n2. Click Login with both fields empty", data: "(empty)", expected: "\"Please fill all fields\" and no sign-in request" }, async ({ page, note }) => {
  let sent = 0;
  page.on("request", (request) => { if (/identitytoolkit|\/auth\/login/.test(request.url())) sent += 1; });
  await page.goto("/login");
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect(page.getByText("Please fill all fields")).toBeVisible();
  expect(sent).toBe(0);
  note("Message shown; 0 sign-in requests sent.");
});

tc("AUTH-005", { module: M, feature: "Login validation", role: "Signed out", severity: "Medium", scenario: "A badly formed email address is refused",
  pre: "Not signed in", steps: "1. Open /login\n2. Enter 'not-an-email' and any password\n3. Click Login", data: "not-an-email / abc", expected: "The form is not submitted and no sign-in request is made" }, async ({ page, note }) => {
  let sent = 0;
  page.on("request", (request) => { if (/identitytoolkit|\/auth\/login/.test(request.url())) sent += 1; });
  await signIn(page, "not-an-email", "abc");
  // The email box is a real email field: the browser itself refuses to submit a badly formed address.
  const invalid = await page.getByPlaceholder("Email Address").evaluate((input) => input.validity.typeMismatch);
  expect(invalid).toBe(true);
  expect(sent).toBe(0);
  await expect(page).toHaveURL(/login/);
  note("The browser's own email validation blocked the form (typeMismatch=true); 0 sign-in requests were sent.");
});

tc("AUTH-006", { module: M, feature: "Login", role: "Signed out", severity: "High", scenario: "An email that has no account is refused without revealing more",
  pre: "Not signed in", steps: "1. Open /login\n2. Enter an unknown email and a password\n3. Click Login", data: "nobody@example.test", expected: "A generic failure message; no token" }, async ({ page, note }) => {
  await signIn(page, "nobody@example.test", "whatever-123");
  await expect(page.getByText(/not correct|incorrect|invalid|not found|wrong/i).first()).toBeVisible({ timeout: 15000 });
  expect((await stored(page)).token).toBeNull();
  note("Generic failure; no token.");
});

for (const [id, who, email, text, severity] of [
  ["AUTH-007", "Employee", "quin@example.test", /does not have access to the HR system/, "Critical"],
  ["AUTH-008", "Finance", "fiona@example.test", /does not have access to the HR system/, "High"],
]) {
  tc(id, { module: M, feature: "Role restriction at login", role: who, severity, scenario: `A ${who} account cannot sign in to the HR system`,
    pre: `${email} exists and is Active with role ${who}`, steps: "1. Open /login\n2. Sign in with this account", data: `${email} / QA test password`, expected: "Refused: \"This account does not have access to the HR system\"; no token is stored" }, async ({ page, note, shot }) => {
    await signIn(page, email);
    await expect(page.getByText(text)).toBeVisible({ timeout: 15000 });
    expect((await stored(page)).token).toBeNull();
    await expect(page).toHaveURL(/login/);
    await shot(page, "refused");
    note(`${who} refused with the access message; no token stored.`);
  });
}

tc("AUTH-009", { module: M, feature: "Role restriction at login", role: "HR (inactive)", severity: "Critical", scenario: "An inactive HR account cannot sign in",
  pre: "ian@example.test is role HR with status Inactive", steps: "1. Open /login\n2. Sign in with this account", data: "ian@example.test", expected: "Refused (user not found or inactive); no token" }, async ({ page, note }) => {
  await signIn(page, "ian@example.test");
  await expect(page.getByText(/not found|inactive|not correct|access/i).first()).toBeVisible({ timeout: 15000 });
  expect((await stored(page)).token).toBeNull();
  note("Refused; no token stored.");
});

tc("AUTH-010", { module: M, feature: "Login", role: "HR (limited)", severity: "High", scenario: "An HR user with a limited permission list can sign in",
  pre: "hugo@example.test is HR with permissions [reports] only", steps: "1. Sign in as hugo@example.test", data: "hugo@example.test", expected: "Dashboard opens (HR role); permissions limit actions later, not sign-in" }, async ({ page, note }) => {
  await signInAs(page, "hugo@example.test");
  expect((await stored(page)).user.role).toBe("HR");
  note("Signed in; stored role HR.");
});

tc("AUTH-011", { module: M, feature: "Session", role: "HR", severity: "High", scenario: "A page refresh keeps the signed-in session",
  pre: "Signed in as HR", steps: "1. Sign in\n2. Open /employees\n3. Refresh the browser", data: "-", expected: "Still on /employees, still signed in" }, async ({ page, note }) => {
  await signInAs(page);
  await page.goto("/employees");
  await page.reload();
  await expect(page).toHaveURL(/employees/);
  expect((await stored(page)).token).toBeTruthy();
  note("Same page and session after refresh.");
});

tc("AUTH-012", { module: M, feature: "Logout", role: "HR", severity: "High", scenario: "Logout asks for confirmation; Cancel keeps the session; confirming ends it",
  pre: "Signed in as HR", steps: "1. Click Logout\n2. Choose Cancel (or close)\n3. Click Logout again\n4. Choose \"Yes, log out\"", data: "-", expected: "Cancel keeps the session; confirming goes to /login and clears token and user" }, async ({ page, note, shot }) => {
  await signInAs(page);
  await page.getByRole("button", { name: "Logout" }).first().click();
  await expect(page.getByText("Are you sure you want to log out?")).toBeVisible();
  await shot(page, "confirm");
  await page.keyboard.press("Escape");
  const cancel = page.getByRole("button", { name: /^(Cancel|No)/ });
  if (await cancel.count()) await cancel.first().click();
  expect((await stored(page)).token).toBeTruthy();
  await page.getByRole("button", { name: "Logout" }).first().click();
  await page.getByRole("button", { name: "Yes, log out" }).click();
  await expect(page).toHaveURL(/login/, { timeout: 15000 });
  const after = await stored(page);
  expect(after.token).toBeNull();
  expect(after.user).toBeNull();
  note("Cancel kept the session; confirming cleared the token and user and showed /login.");
});

tc("AUTH-013", { module: M, feature: "Route protection", role: "Signed out", severity: "Critical", scenario: "Every HR page redirects to the login page when signed out",
  pre: "Not signed in", steps: "1. Open each of /dashboard, /employees, /attendance, /leave, /salary, /payslip, /expenses, /templates, /settings, /recruitment/jobs, /recruitment/assessments", data: "-", expected: "Each lands on /login with no data shown" }, async ({ page, note }) => {
  const paths = ["/dashboard", "/employees", "/attendance", "/leave", "/salary", "/payslip", "/expenses", "/templates", "/settings", "/notifications", "/work-reports", "/performance", "/recruitment/jobs", "/recruitment/assessments", "/recruitment/candidates"];
  for (const path of paths) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/login/, { timeout: 15000 });
  }
  note(`${paths.length} protected pages all redirected to /login.`);
});

tc("AUTH-014", { module: M, feature: "Logout", role: "HR", severity: "High", scenario: "After logout the Back button does not show HR data",
  pre: "Signed in, visited /employees", steps: "1. Sign in\n2. Open /employees\n3. Log out\n4. Press Back", data: "-", expected: "Stays on /login or returns to /login; the employee list is not shown" }, async ({ page, note }) => {
  await signInAs(page);
  await page.goto("/employees");
  await page.getByRole("button", { name: "Logout" }).first().click();
  await page.getByRole("button", { name: "Yes, log out" }).click();
  await expect(page).toHaveURL(/login/, { timeout: 15000 });
  await page.goBack();
  await expect(page).toHaveURL(/login/, { timeout: 15000 });
  await expect(page.getByText("Quin Clean")).toHaveCount(0);
  note("Back led to /login; no employee data visible.");
});

tc("AUTH-015", { module: M, feature: "Tampering", role: "HR", severity: "Critical", scenario: "Editing the stored role in the browser does not change what the server allows",
  pre: "Signed in as HR", steps: "1. Sign in\n2. In the browser's storage change user.role to \"Employee\"\n3. Reload /dashboard", data: "localStorage user.role = Employee", expected: "The app asks the server who the user is and restores the role from it; no extra access is gained" }, async ({ page, note }) => {
  await signInAs(page);
  await page.evaluate(() => { const user = JSON.parse(localStorage.getItem("user")); user.role = "Employee"; localStorage.setItem("user", JSON.stringify(user)); });
  await page.goto("/dashboard");
  await page.waitForLoadState("networkidle");
  const now = await stored(page);
  note(`After reload the stored role is ${now.user?.role} and the URL is ${new URL(page.url()).pathname}.`);
  expect(["HR", undefined, null]).toContain(now.user?.role ?? null);
});

tc("AUTH-016", { module: M, feature: "Tampering", role: "HR", severity: "Critical", scenario: "A forged or expired token is rejected and the user is sent to login",
  pre: "Never signed in on this browser", steps: "1. Open /login\n2. In the browser's storage set token = 'abc.def.ghi' and a user with role HR\n3. Open /employees", data: "token = abc.def.ghi", expected: "Redirected to /login; no HR data displayed" }, async ({ page, note }) => {
  // Someone who never signed in writes a token and an HR user into the browser's storage by hand.
  await page.goto("/login");
  await page.evaluate(() => {
    localStorage.setItem("token", "abc.def.ghi");
    localStorage.setItem("user", JSON.stringify({ id: "HR1", name: "Hana Admin", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.goto("/employees");
  await expect(page).toHaveURL(/login/, { timeout: 20000 });
  await expect(page.getByText("Quin Clean")).toHaveCount(0);
  note("Forged token + HR user in storage: redirected to /login, no employee data shown.");
});

tc("AUTH-017", { module: M, feature: "Forgot password", role: "Signed out", severity: "Medium", scenario: "The forgot-password page validates the email and gives a neutral answer",
  pre: "Not signed in; no email can leave this computer", steps: "1. Open /forgot-password\n2. Submit an empty form\n3. Submit a badly formed email", data: "x", expected: "A validation message and no request for bad input" }, async ({ page, note, shot }) => {
  await page.goto("/forgot-password");
  await expect(page.getByRole("heading").first()).toBeVisible();
  const input = page.getByRole("textbox").first();
  await input.fill("not-an-email");
  let sent = 0;
  page.on("request", (request) => { if (/forgot-password/.test(request.url())) sent += 1; });
  await page.getByRole("button").filter({ hasText: /send|reset|submit|continue/i }).first().click();
  expect(await input.evaluate((element) => element.validity.typeMismatch)).toBe(true);
  expect(sent).toBe(0);
  await shot(page, "forgot");
  note("The browser's email validation blocked the form; no reset request was sent.");
});

tc("AUTH-018", { module: M, feature: "Reset password", role: "Signed out", severity: "Medium", scenario: "A reset link with an invalid code does not allow a password change",
  pre: "Not signed in", steps: "1. Open /reset-password?oobCode=bogus", data: "oobCode=bogus", expected: "An invalid/expired link message, no form to set a password" }, async ({ page, note, shot }) => {
  await page.goto("/reset-password?oobCode=bogus&mode=resetPassword");
  await expect(page.getByText(/invalid|expired|no longer|not valid|request a new/i).first()).toBeVisible({ timeout: 15000 });
  await shot(page, "reset-invalid");
  note("Invalid-link message shown.");
});

tc("AUTH-019", { module: M, feature: "Public pages", role: "Signed out", severity: "Low", scenario: "The home page and an unknown address behave sensibly when signed out",
  pre: "Not signed in", steps: "1. Open /\n2. Open /no-such-page", data: "-", expected: "Home page loads; the unknown address goes to login" }, async ({ page, note }) => {
  const seen = watch(page);
  await page.goto("/");
  await expect(page.locator("body")).not.toBeEmpty();
  await page.goto("/no-such-page");
  await expect(page).toHaveURL(/login/, { timeout: 15000 });
  note(`Home loaded; unknown page redirected to login; page errors ${seen.pageErrors.length}.`);
});

tc("AUTH-020", { module: M, feature: "Login", role: "HR", severity: "Medium", scenario: "Signed-in users who open /login or an unknown page land on the dashboard",
  pre: "Signed in as HR", steps: "1. Sign in\n2. Open /no-such-page", data: "-", expected: "Redirected to /dashboard" }, async ({ page, note }) => {
  await signInAs(page);
  await page.goto("/no-such-page");
  await expect(page).toHaveURL(/dashboard/, { timeout: 15000 });
  note("Unknown address went to /dashboard.");
});

tc.skip("AUTH-021", { module: M, feature: "Two-step sign-in", role: "HR", severity: "High", scenario: "Second-factor (MFA) prompt at sign-in", pre: "An account with a second factor", steps: "1. Sign in with an account that has MFA enrolled", data: "-", expected: "A code prompt appears and a wrong code is refused" }, "The Authentication emulator cannot enrol a real second factor; the automated suite tests the prompt with a mocked API (tests/twoStepSignIn.spec.js).");
tc.skip("AUTH-022", { module: M, feature: "Password reset email", role: "Signed out", severity: "High", scenario: "A password-reset email is delivered and the link works", pre: "Real email sending", steps: "1. Request a reset\n2. Open the email link", data: "-", expected: "Email arrives; password changes" }, "Real email must not be sent in this audit; the reset flow is covered by server/test/emulator/passwordReset.emu.test.js without sending.");
tc.skip("AUTH-023", { module: M, feature: "Session expiry", role: "HR", severity: "Medium", scenario: "The session ends after the maximum session length", pre: "Signed in", steps: "1. Wait for the session limit", data: "-", expected: "Signed out with a notice", }, "Needs a long wait; the session limit is checked by tests-emulator/session.emulator.spec.js and server/test/emulator/session.emu.test.js.");
