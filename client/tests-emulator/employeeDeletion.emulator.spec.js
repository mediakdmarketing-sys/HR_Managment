import { Buffer } from "node:buffer";
import { test, expect } from "@playwright/test";

// Employee deletion in a real browser with the app's real sign-in code (Firebase client SDK) talking
// to the local Firebase Authentication EMULATOR, and the real HRMS routes talking to the local
// Firestore EMULATOR (project "demo-hrms-test"). Fictional people only. Nothing reaches the real
// Firebase project: every request that is not to this computer is blocked.
//
// Run with: npm run test:e2e:emulator
const API = "http://localhost:5055";
const PASSWORD = "Test-pass-12345";

const state = async () => (await fetch(`${API}/__test/state`)).json();
const claims = (token) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());

const prepare = async (page) => {
  page.requests = [];
  page.errors = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (!["localhost", "127.0.0.1"].includes(url.hostname)) return route.abort();
    return route.continue();
  });
  page.on("request", (request) => { if (request.url().startsWith(`${API}/api/`)) page.requests.push({ method: request.method(), path: new URL(request.url()).pathname, authorization: request.headers().authorization }); });
  page.on("pageerror", (error) => page.errors.push(error.message));
  const reply = await fetch(`${API}/__test/reset`, { method: "POST" });
  expect(reply.ok).toBe(true);
};

const signIn = async (page, email = "hana@example.test") => {
  await page.goto("/login");
  await page.getByPlaceholder("Email Address").fill(email);
  await page.getByPlaceholder("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/, { timeout: 30000 });
  await page.goto("/employees");
  await expect(page.getByRole("link", { name: "Quin Clean" })).toBeVisible({ timeout: 30000 });
};

const deleteCalls = (page) => page.requests.filter((request) => request.path.endsWith("/delete-profile"));
const startDirectDelete = async (page, name = "Quin Clean") => {
  await page.getByRole("button", { name: `Delete ${name}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Delete employee profile/ }).click();
  const dialog = page.getByRole("dialog", { name: new RegExp(`Delete employee profile: ${name}`) });
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete employee profile" }).click();
  return page.getByRole("dialog", { name: "Confirm your password" });
};

test("a wrong password is refused by Firebase and nothing is sent; the right password deletes the profile, its sign-in account and writes the audit log", async ({ page }) => {
  await prepare(page);
  await signIn(page);
  const loginToken = await page.evaluate(() => localStorage.getItem("token"));
  const before = await state();
  expect(before.employees).toContain("EMP001");
  expect(before.accounts.map((account) => account.email)).toContain("quin@example.test");

  const password = await startDirectDelete(page);
  await expect(password).toContainText("Nothing has been deleted yet");
  expect(deleteCalls(page)).toHaveLength(0);

  await password.getByLabel("Your password").fill("definitely-not-the-password");
  await password.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(password.getByText("Incorrect password. Please try again.")).toBeVisible({ timeout: 15000 });
  expect(deleteCalls(page)).toHaveLength(0);
  const afterWrong = await state();
  expect(afterWrong.employees).toContain("EMP001");

  await page.waitForTimeout(1500); // so the new auth_time differs from the one at sign-in
  await password.getByLabel("Your password").fill(PASSWORD);
  await password.getByRole("button", { name: "Confirm", exact: true }).click();
  const done = page.getByRole("dialog", { name: "Done" });
  await expect(done.getByText("The profile of Quin Clean (quin@example.test) was deleted.")).toBeVisible({ timeout: 30000 });
  await expect(done.getByText("Their sign-in account was removed.")).toBeVisible();

  // The request carried a token Firebase issued after the password check: newer auth_time than at sign-in.
  expect(deleteCalls(page)).toHaveLength(1);
  const sent = deleteCalls(page)[0].authorization.replace("Bearer ", "");
  expect(claims(sent).auth_time).toBeGreaterThan(claims(loginToken).auth_time);
  expect(claims(sent).firebase.sign_in_provider).toBe("password");

  const after = await state();
  expect(after.employees).not.toContain("EMP001");
  expect(after.employees).toEqual(expect.arrayContaining(["HR1", "HR2", "EMP002", "EMP003"]));
  expect(after.accounts.map((account) => account.email)).not.toContain("quin@example.test");
  expect(after.audit).toContain("EMPLOYEE_PROFILE_DELETED:EMP001");
  expect(after.attendance).toEqual(["EMP002_2027-01-04"]);
  expect(after.payroll["EMP002_2027-01"].netPay).toBe(100000);

  await done.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(page.getByRole("link", { name: "Quin Clean" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Nila Fictional" })).toBeVisible();
  expect(page.errors).toEqual([]);
});

test("cancelling the password confirmation deletes nothing", async ({ page }) => {
  await prepare(page);
  await signIn(page);
  const password = await startDirectDelete(page);
  await password.getByRole("button", { name: "Cancel", exact: true }).last().click();
  await expect(password).toHaveCount(0);
  expect(deleteCalls(page)).toHaveLength(0);
  const after = await state();
  expect(after.employees).toContain("EMP001");
  expect(after.accounts.map((account) => account.email)).toContain("quin@example.test");
  expect(after.audit.filter((entry) => entry.includes("DELETED"))).toEqual([]);
});

test("when the browser has no Firebase session (expired or signed out) the confirmation says so and nothing is deleted", async ({ page }) => {
  await prepare(page);
  await signIn(page);
  // The Firebase session ends (as when it expires or is revoked); the page itself is still open.
  await page.evaluate(async () => { const { firebaseAuth } = await import("/src/config/firebase.js"); await firebaseAuth.signOut(); });
  const password = await startDirectDelete(page);
  await password.getByLabel("Your password").fill(PASSWORD);
  await password.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(password.getByText("Your session has expired. Please log in again.")).toBeVisible({ timeout: 15000 });
  expect(deleteCalls(page)).toHaveLength(0);
  expect((await state()).employees).toContain("EMP001");
});

test("an employee with attendance and payroll cannot be deleted: the screen explains why, and the server refuses a direct request too", async ({ page }) => {
  await prepare(page);
  await signIn(page);
  await page.getByRole("button", { name: "Delete Nila Fictional" }).click();
  const dialog = page.getByRole("dialog", { name: /Delete data: Nila Fictional/ });
  const unavailable = dialog.getByTestId("profile-delete-unavailable");
  await expect(unavailable).toContainText("Delete employee profile is not available");
  await expect(unavailable).toContainText("Attendance Records: 1 record");
  await expect(unavailable).toContainText("Payroll Records: 1 record");
  await expect(unavailable).toContainText("Use Archive, or Delete Selected Data");
  await expect(dialog.getByRole("button", { name: /^Delete employee profile/ })).toHaveCount(0);

  // A request sent without the screen (a fresh token, so the password check passes) is still refused.
  const outcome = await page.evaluate(async () => {
    const { firebaseAuth } = await import("/src/config/firebase.js");
    const token = await firebaseAuth.currentUser.getIdToken();
    const response = await fetch("http://localhost:5055/api/users/EMP002/delete-profile", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    return { status: response.status, body: await response.json() };
  });
  expect(outcome.status).toBe(409);
  expect(outcome.body.code).toBe("LINKED_RECORDS");
  expect(outcome.body.blockers.map((blocker) => blocker.id).sort()).toEqual(["ATTENDANCE", "PAYROLL"]);
  const after = await state();
  expect(after.employees).toContain("EMP002");
  expect(after.attendance).toEqual(["EMP002_2027-01-04"]);
  expect(after.payroll["EMP002_2027-01"].netPay).toBe(100000);
  expect(after.audit).toContain("EMPLOYEE_PROFILE_DELETION_FAILED:EMP002");
});

test("you cannot delete your own account: the button is off and the server refuses a direct request", async ({ page }) => {
  await prepare(page);
  await signIn(page);
  await expect(page.getByRole("button", { name: "Delete Hana Admin" })).toBeDisabled();
  const outcome = await page.evaluate(async () => {
    const { firebaseAuth } = await import("/src/config/firebase.js");
    const token = await firebaseAuth.currentUser.getIdToken();
    const response = await fetch("http://localhost:5055/api/users/HR1/delete-profile", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    return response.status;
  });
  expect(outcome).toBe(400);
  const after = await state();
  expect(after.employees).toContain("HR1");
  expect(after.accounts.map((account) => account.email)).toContain("hana@example.test");
});

test("Archive and Restore still work with the real sign-in code and switch the sign-in account off and on", async ({ page }) => {
  await prepare(page);
  await signIn(page);
  await page.getByRole("button", { name: "Archive Omar Placeholder" }).click();
  const dialog = page.getByRole("dialog", { name: /Archive employee: Omar Placeholder/ });
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Archive employee" }).click();
  // A fresh sign-in is recent enough, so no password prompt is needed.
  await expect(page.getByRole("dialog", { name: "Done" }).getByText("The employee is archived and all records are kept.")).toBeVisible({ timeout: 30000 });
  expect((await state()).accounts.find((account) => account.email === "omar@example.test").disabled).toBe(true);
  await page.getByRole("dialog", { name: "Done" }).getByRole("button", { name: "Close", exact: true }).last().click();

  await page.getByLabel("Filter by status").selectOption("Archived");
  const reminder = page.getByRole("button", { name: "Dismiss reminder" });
  if (await reminder.isVisible()) await reminder.click();
  await page.getByRole("button", { name: "Restore Omar Placeholder" }).click();
  const restore = page.getByRole("dialog", { name: /Restore employee: Omar Placeholder/ });
  await restore.getByRole("button", { name: "Continue" }).click();
  await restore.getByRole("button", { name: "Restore employee" }).click();
  await expect(page.getByRole("dialog", { name: "Done" }).getByText("The employee is active again.")).toBeVisible({ timeout: 30000 });
  const after = await state();
  expect(after.accounts.find((account) => account.email === "omar@example.test").disabled).toBe(false);
  expect(after.audit).toEqual(expect.arrayContaining(["EMPLOYEE_ARCHIVED:EMP003", "EMPLOYEE_RESTORED:EMP003"]));
});

test("an employee whose department differs only by capitals shows the standard name in Edit, and saving without a change keeps the stored value", async ({ page }) => {
  await prepare(page);
  await signIn(page);
  await page.getByRole("button", { name: "Edit Omar Placeholder" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit Omar Placeholder" });
  await expect(dialog.locator('select[name="department"]')).toHaveValue("Web Development", { timeout: 30000 });
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 30000 });
  const stored = await (await fetch(`${API}/__test/state`)).json();
  expect(stored.employees).toContain("EMP003");
  // Read the stored value through the real API.
  const department = await page.evaluate(async () => {
    const { firebaseAuth } = await import("/src/config/firebase.js");
    const token = await firebaseAuth.currentUser.getIdToken();
    return (await (await fetch("http://localhost:5055/api/users/EMP003", { headers: { Authorization: `Bearer ${token}` } })).json()).data.department;
  });
  expect(department).toBe("web development");

  // Choosing a department stores the standard spelling.
  await page.getByRole("button", { name: "Edit Omar Placeholder" }).click();
  const again = page.getByRole("dialog", { name: "Edit Omar Placeholder" });
  await expect(again.locator('select[name="department"]')).toHaveValue("Web Development", { timeout: 30000 });
  await again.locator('select[name="department"]').selectOption("Content Writer");
  await again.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 30000 });
  const changed = await page.evaluate(async () => {
    const { firebaseAuth } = await import("/src/config/firebase.js");
    const token = await firebaseAuth.currentUser.getIdToken();
    return (await (await fetch("http://localhost:5055/api/users/EMP003", { headers: { Authorization: `Bearer ${token}` } })).json()).data.department;
  });
  expect(changed).toBe("Content Writer");
});

test("bulk delete: a wrong password sends nothing; with the right one only the employees without linked records are deleted, each with its own audit entry", async ({ page }) => {
  await prepare(page);
  await signIn(page);
  const before = await state();
  expect(before.employees).toEqual(expect.arrayContaining(["EMP001", "EMP002", "EMP003"]));

  for (const name of ["Quin Clean", "Omar Placeholder", "Nila Fictional"]) await page.getByRole("checkbox", { name: `Select ${name}` }).check();
  await page.getByRole("button", { name: /Delete selected \(3\)/ }).click();
  const dialog = page.getByRole("dialog", { name: /Delete 3 selected employees/ });
  // The real deletion-impact route decides: Nila has attendance and payroll, so she is blocked.
  await expect(dialog.getByTestId("bulk-preview-EMP002")).toContainText("Blocked", { timeout: 30000 });
  await expect(dialog.getByTestId("bulk-preview-EMP002")).toContainText("Attendance Records: 1 record");
  await expect(dialog.getByTestId("bulk-preview-EMP001")).toContainText("Will be deleted");
  await expect(dialog.getByTestId("bulk-preview-EMP003")).toContainText("Will be deleted");
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete 2 employees" }).click();

  const password = page.getByRole("dialog", { name: "Confirm your password" });
  await password.getByLabel("Your password").fill("definitely-not-the-password");
  await password.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(password.getByText("Incorrect password. Please try again.")).toBeVisible({ timeout: 15000 });
  expect(deleteCalls(page)).toHaveLength(0);
  expect((await state()).employees).toEqual(expect.arrayContaining(["EMP001", "EMP002", "EMP003"]));

  await page.waitForTimeout(1500); // so the new auth_time differs from the one at sign-in
  await password.getByLabel("Your password").fill(PASSWORD);
  await password.getByRole("button", { name: "Confirm", exact: true }).click();
  const done = page.getByRole("dialog", { name: "Bulk deletion finished" });
  await expect(done.getByTestId("bulk-result-EMP001")).toContainText("Deleted", { timeout: 30000 });
  await expect(done.getByTestId("bulk-result-EMP003")).toContainText("Deleted");
  await expect(done.getByTestId("bulk-result-EMP002")).toContainText("Blocked");

  // Only the two clean employees were sent to the server, one request each.
  expect(deleteCalls(page).map((request) => request.path).sort()).toEqual(["/api/users/EMP001/delete-profile", "/api/users/EMP003/delete-profile"]);
  const after = await state();
  expect(after.employees).not.toContain("EMP001");
  expect(after.employees).not.toContain("EMP003");
  expect(after.employees).toEqual(expect.arrayContaining(["HR1", "HR2", "EMP002"]));
  expect(after.accounts.map((account) => account.email)).not.toEqual(expect.arrayContaining(["quin@example.test"]));
  expect(after.audit).toEqual(expect.arrayContaining(["EMPLOYEE_PROFILE_DELETED:EMP001", "EMPLOYEE_PROFILE_DELETED:EMP003"]));
  expect(after.audit).not.toContain("EMPLOYEE_PROFILE_DELETED:EMP002");
  expect(after.attendance).toEqual(["EMP002_2027-01-04"]);
  expect(after.payroll["EMP002_2027-01"].netPay).toBe(100000);

  await done.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(page.getByRole("link", { name: "Quin Clean" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Nila Fictional" })).toBeVisible();
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);
  expect(page.errors).toEqual([]);
});
