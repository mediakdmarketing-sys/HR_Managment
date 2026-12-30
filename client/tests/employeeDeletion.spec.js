import { test, expect } from "@playwright/test";

// Delete / archive / restore from the Employees page, against a fake API. All people and records
// are made up; nothing real is read, changed or sent.

const CATEGORY = (id, name, description, count, deletable, reason) => ({ id, name, description, count, deletable, ...(reason ? { reason } : {}) });

const fresh = () => ({
  calls: [], errors: [], reauth: 0, failWith: null,
  employees: [
    { id: "pw-hr", name: "Test HR", email: "hr@example.test", role: "HR", department: "HR", status: "Active", countryCode: "LK" },
    { id: "EMP001", name: "Nila Fictional", email: "nila@example.test", role: "Employee", department: "Software", status: "Active", countryCode: "LK" },
    { id: "EMP003", name: "Quin Clean", email: "quin@example.test", role: "Employee", department: "Web Development", status: "Active", countryCode: "LK" },
    { id: "EMP002", name: "Omar Placeholder", email: "omar@example.test", role: "Employee", department: "Software", status: "Archived", countryCode: "LK" },
  ],
});

const BLOCKING = ["PERSONNEL_DOCUMENTS", "ATTENDANCE", "PAYROLL", "TICKETS"];

// Quin Clean has nothing linked; everyone else has attendance, payroll and documents.
const impactFor = (employee) => {
  const impact = fullImpact(employee);
  if (employee.id === "EMP003") {
    for (const id of ["PERSONNEL_DOCUMENTS", "ATTENDANCE", "PAYROLL"]) impact.categories[id].count = 0;
  }
  const blockers = BLOCKING.filter((id) => impact.categories[id].count > 0).map((id) => ({ id, name: impact.categories[id].name, count: impact.categories[id].count }));
  impact.directDelete = {
    allowed: blockers.length === 0, blockers,
    reason: blockers.length ? `This employee has linked records (${blockers.map((item) => `${item.name.toLowerCase()}: ${item.count}`).join(", ")}). Use Archive, or Delete Selected Data, instead of deleting the profile directly.` : undefined,
  };
  return impact;
};

const fullImpact = (employee) => ({
  employeeId: employee.id, employeeName: employee.name, employeeEmail: employee.email, employeeStatus: employee.status,
  categories: {
    PROFILE: CATEGORY("PROFILE", "Employee Profile", "Core employee record and personal information", 1, false, "Archive the employee before deleting the profile"),
    PROFILE_PHOTO: CATEGORY("PROFILE_PHOTO", "Profile Photo", "Employee profile picture", 1, true),
    PERSONNEL_DOCUMENTS: CATEGORY("PERSONNEL_DOCUMENTS", "Personnel Documents", "Documents uploaded to the personnel file", 2, true),
    NOTIFICATIONS: CATEGORY("NOTIFICATIONS", "Notifications", "Notifications sent to this employee", 3, true),
    ATTENDANCE: CATEGORY("ATTENDANCE", "Attendance Records", "Historical attendance", 12, false, "Attendance records are retained for audit and compliance"),
    PAYROLL: CATEGORY("PAYROLL", "Payroll Records", "Salary and payroll history", 4, false, "Payroll records must be retained for legal and tax compliance"),
    LOGIN_ACCESS: CATEGORY("LOGIN_ACCESS", "Login Access", "Sign-in account (switched off, not erased)", 1, true),
    TICKETS: CATEGORY("TICKETS", "Support Tickets", "Tickets", 0, false, "retained"),
  },
});

const install = async (page, state) => {
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(message.text())) state.errors.push(message.text()); });
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    const path = url.pathname;
    state.calls.push({ method, path, body });
    const json = (data, status = 200, extra = {}) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data, ...extra }) });
    if (path === "/api/users/all") return json({ users: state.employees, total: state.employees.length });
    if (path === "/api/users/options") return json({ roles: ["Employee", "HR"], departments: ["Software", "HR"], statuses: ["Active", "Not Active"], countries: [{ code: "LK", name: "Sri Lanka" }], banksByCountry: {}, assignedTeamLeads: [] });
    const impact = path.match(/^\/api\/users\/(\w+)\/deletion-impact$/);
    if (impact) return json(impactFor(state.employees.find((item) => item.id === impact[1])));
    const direct = path.match(/^\/api\/users\/(\w+)\/delete-profile$/);
    if (direct && method === "POST") {
      if (state.linkedNow) return json("This employee has linked records (attendance records: 1). Use Archive, or Delete Selected Data, instead of deleting the profile directly.", 409, { code: "LINKED_RECORDS", blockers: [{ id: "ATTENDANCE", name: "Attendance Records", count: 1 }] });
      const employee = state.employees.find((item) => item.id === direct[1]);
      state.employees = state.employees.filter((item) => item.id !== direct[1]);
      return json({ success: true, employeeId: employee.id, employeeName: employee.name, employeeEmail: employee.email, loginRemoved: true, notifications: 1 });
    }
    const act = path.match(/^\/api\/users\/(\w+)\/(delete-all-eligible|delete-selected|archive|restore)$/);
    if (act && method === "POST") {
      if (state.reauth > 0) { state.reauth -= 1; return json("Please confirm your password to continue with this sensitive operation.", 403, { code: "REAUTH_REQUIRED" }); }
      if (state.failWith) return json(state.failWith.message, state.failWith.status);
      const employee = state.employees.find((item) => item.id === act[1]);
      if (act[2] === "archive") { employee.status = "Archived"; return json({ success: true, status: "Archived", loginDeactivated: true }); }
      if (act[2] === "restore") { employee.status = "Active"; return json({ success: true, status: "Active", loginRestored: true }); }
      if (act[2] === "delete-selected") return json({ success: true, deleted: Object.fromEntries(body.categories.map((id) => [id, 1])), skipped: {}, errors: [] });
      return json({ success: true, deleted: { PROFILE_PHOTO: 1, PERSONNEL_DOCUMENTS: 2, NOTIFICATIONS: 3, LOGIN_ACCESS: 1 }, retained: { PAYROLL: { count: 4, reason: "Payroll records must be retained for legal and tax compliance" } }, errors: [] });
    }
    return json([]);
  });
};

const open = async (page, state, viewport = { width: 1366, height: 900 }, afterInstall = null) => {
  await page.setViewportSize(viewport);
  await install(page, state);
  // Routes added later take priority over the catch-all in install().
  await afterInstall?.();
  await page.goto("/employees");
  await expect(page.getByRole("link", { name: "Nila Fictional" })).toBeVisible({ timeout: 20000 });
};
const actionCalls = (state) => state.calls.filter((call) => call.method === "POST");

test("HR sees accessible Archive, Delete and Restore actions; their own row is protected", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await expect(page.getByRole("button", { name: "Archive Nila Fictional" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Delete Nila Fictional" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Archive Test HR" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Delete Test HR" })).toBeDisabled();
  // Archived employees are out of the everyday list and found under the Archived filter.
  await expect(page.getByRole("link", { name: "Omar Placeholder" })).toHaveCount(0);
  await page.getByLabel("Filter by status").selectOption("Archived");
  await expect(page.getByRole("button", { name: "Restore Omar Placeholder" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Archive Omar Placeholder" })).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Omar Placeholder/ })).toContainText("Archived");
  await expect(page.getByRole("link", { name: "Omar Placeholder" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Nila Fictional" })).toHaveCount(0);
  expect(state.errors).toEqual([]);
});

test("Archive: preview, optional reason, confirmation, then the row shows Archived with a Restore action", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await page.getByRole("button", { name: "Archive Nila Fictional" }).click();
  const dialog = page.getByRole("dialog", { name: /Archive employee: Nila Fictional/ });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("All records, including payroll, are kept");
  await dialog.getByLabel("Reason (optional)").fill("Left the company");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Archive employee" }).click();
  const done = page.getByRole("dialog", { name: "Done" });
  await expect(done.getByText("The employee is archived and all records are kept.")).toBeVisible();
  await expect(done.getByText("Their sign-in access is switched off.")).toBeVisible();
  expect(actionCalls(state)).toEqual([{ method: "POST", path: "/api/users/EMP001/archive", body: { reason: "Left the company" } }]);
  await done.getByRole("button", { name: "Close", exact: true }).last().click();
  // Archived: gone from the everyday list, found under the Archived filter with a Restore action.
  await expect(page.getByRole("link", { name: "Nila Fictional" })).toHaveCount(0);
  await page.getByLabel("Filter by status").selectOption("Archived");
  await expect(page.getByRole("row", { name: /Nila Fictional/ })).toContainText("Archived");
  await expect(page.getByRole("button", { name: "Restore Nila Fictional" })).toBeVisible();
  expect(state.errors).toEqual([]);
});

test("Delete all eligible: protected records are shown as kept, DELETE must be typed, and the result is explained", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await page.getByRole("button", { name: "Delete Nila Fictional" }).click();
  const dialog = page.getByRole("dialog", { name: /Delete data: Nila Fictional/ });
  await dialog.getByRole("button", { name: /Delete all eligible data/ }).click();
  const review = page.getByRole("dialog", { name: /Delete all eligible data: Nila/ });
  const row = (name) => review.getByRole("listitem").filter({ hasText: name });
  await expect(row("Profile Photo")).toContainText("WILL DELETE");
  await expect(row("Login Access")).toContainText("WILL SWITCH OFF");
  await expect(row("Payroll Records")).toContainText("KEPT");
  await expect(row("Payroll Records")).toContainText("legal and tax compliance");
  await expect(row("Attendance Records")).toContainText("KEPT");
  await expect(review.getByRole("listitem").filter({ hasText: /^Employee Profile/ })).toContainText("stays");
  await expect(review.getByRole("listitem").filter({ hasText: "Support Tickets" })).toHaveCount(0); // no records, not listed
  await review.getByRole("button", { name: "Continue" }).click();
  const confirm = review.getByRole("button", { name: "Delete data" });
  await expect(confirm).toBeDisabled();
  await review.getByLabel("Type DELETE to confirm").fill("delete");
  await expect(confirm).toBeDisabled();
  await review.getByLabel("Type DELETE to confirm").fill("DELETE");
  await expect(confirm).toBeEnabled();
  expect(actionCalls(state)).toEqual([]);
  await confirm.click();
  const done = page.getByRole("dialog", { name: "Done" });
  await expect(done.getByText("Profile Photo: 1 deleted.")).toBeVisible();
  await expect(done.getByText("Sign-in access switched off.")).toBeVisible();
  await expect(done.getByText(/Payroll Records: 4 records kept/)).toBeVisible();
  expect(actionCalls(state)).toEqual([{ method: "POST", path: "/api/users/EMP001/delete-all-eligible", body: null }]);
  expect(state.errors).toEqual([]);
});

test("Delete selected: nothing is chosen at first, only deletable data has a checkbox, and only the choice is sent", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await page.getByRole("button", { name: "Delete Nila Fictional" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Delete selected data/ }).click();
  const dialog = page.getByRole("dialog", { name: /Delete selected data: Nila/ });
  await expect(dialog.getByRole("button", { name: "Continue" })).toBeDisabled();
  await expect(dialog.getByRole("checkbox")).toHaveCount(4); // photo, documents, notifications, login; profile, payroll, attendance have none
  await expect(dialog.getByRole("checkbox", { name: /Payroll/ })).toHaveCount(0);
  await dialog.getByRole("checkbox", { name: /Notifications/ }).check();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog).toContainText("permanently deletes: Notifications");
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete data" }).click();
  await expect(page.getByRole("dialog", { name: "Done" }).getByText("Notifications: 1 deleted.")).toBeVisible();
  expect(actionCalls(state)).toEqual([{ method: "POST", path: "/api/users/EMP001/delete-selected", body: { categories: ["NOTIFICATIONS"] } }]);
});

test("when the server needs a fresh password the password dialog opens, and cancelling changes nothing", async ({ page }) => {
  const state = fresh();
  state.reauth = 1;
  await open(page, state);
  await page.getByRole("button", { name: "Archive Nila Fictional" }).click();
  const dialog = page.getByRole("dialog", { name: /Archive employee/ });
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Archive employee" }).click();
  const password = page.getByRole("dialog", { name: "Confirm your password" });
  await expect(password).toBeVisible();
  await expect(password).toContainText("Nothing has been changed yet");
  expect(actionCalls(state)).toHaveLength(1); // the refused attempt only
  await password.getByRole("button", { name: "Cancel", exact: true }).last().click();
  await expect(password).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Nila Fictional/ })).not.toContainText("Archived");
  expect(state.employees.find((item) => item.id === "EMP001").status).toBe("Active");
  expect(actionCalls(state)).toHaveLength(1);
});

test("a wrong or unavailable password does not run the action and says why in plain words", async ({ page }) => {
  const state = fresh();
  state.reauth = 1;
  await open(page, state);
  await page.getByRole("button", { name: "Delete Nila Fictional" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Delete all eligible data/ }).click();
  const dialog = page.getByRole("dialog", { name: /Delete all eligible data: Nila/ });
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete data" }).click();
  const password = page.getByRole("dialog", { name: "Confirm your password" });
  await password.getByLabel("Your password").fill("not-the-password");
  await password.getByRole("button", { name: "Confirm", exact: true }).click();
  // No Firebase session exists in this fake environment, so the confirmation cannot succeed.
  await expect(password.getByText(/session has expired|Unable to confirm|Incorrect password/)).toBeVisible();
  expect(actionCalls(state)).toHaveLength(1);
});

test("a refused action is explained without technical text and nothing is shown as done", async ({ page }) => {
  const state = fresh();
  state.failWith = { status: 409, message: "This is the last active HR account. Create or keep another HR account first." };
  await open(page, state);
  await page.getByRole("button", { name: "Archive Nila Fictional" }).click();
  const dialog = page.getByRole("dialog", { name: /Archive employee/ });
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Archive employee" }).click();
  await expect(dialog.getByRole("alert")).toContainText("This is the last active HR account");
  await expect(dialog).not.toContainText("The employee is archived");
  await expect(page.getByRole("row", { name: /Nila Fictional/ })).not.toContainText("Archived");

  state.failWith = { status: 500, message: "Something went wrong on our side. Please try again." };
  await dialog.getByRole("button", { name: "Archive employee" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Something went wrong");
  expect(await dialog.getByRole("alert").innerText()).not.toMatch(/Error:|stack|firestore|undefined/i);
});

test("Restore an archived employee after confirmation", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await page.getByLabel("Filter by status").selectOption("Archived");
  await page.getByRole("button", { name: "Restore Omar Placeholder" }).click();
  const dialog = page.getByRole("dialog", { name: /Restore employee: Omar Placeholder/ });
  await expect(dialog).toContainText("becomes active again");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Restore employee" }).click();
  const done = page.getByRole("dialog", { name: "Done" });
  await expect(done.getByText("The employee is active again.")).toBeVisible();
  await expect(done.getByText("Their sign-in access is switched back on.")).toBeVisible();
  expect(actionCalls(state)).toEqual([{ method: "POST", path: "/api/users/EMP002/restore", body: null }]);
  await done.getByRole("button", { name: "Close", exact: true }).last().click();
  // Restored, so it leaves the Archived filter and is back in the everyday list.
  await expect(page.getByRole("link", { name: "Omar Placeholder" })).toHaveCount(0);
  await page.getByLabel("Filter by status").selectOption("All statuses");
  await expect(page.getByRole("row", { name: /Omar Placeholder/ })).toContainText("Active");
  await expect(page.getByRole("button", { name: "Archive Omar Placeholder" })).toBeVisible();
});

test("Escape and Cancel close the dialog without calling the server, and focus returns to the button", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  const trigger = page.getByRole("button", { name: "Delete Nila Fictional" });
  await trigger.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(actionCalls(state)).toEqual([]);
});

test("on a phone the dialog fits the screen and its buttons are reachable", async ({ page }) => {
  const state = fresh();
  await open(page, state, { width: 390, height: 844 });
  await page.getByRole("button", { name: "Delete Nila Fictional" }).click();
  const dialog = page.getByRole("dialog", { name: /Delete data: Nila/ });
  await dialog.getByRole("button", { name: /Delete selected data/ }).click();
  const review = page.getByRole("dialog", { name: /Delete selected data: Nila/ });
  await review.getByRole("checkbox", { name: /Notifications/ }).check();
  const box = await review.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(review.getByRole("button", { name: "Continue" })).toBeInViewport();
  await expect(review.getByRole("button", { name: "Continue" })).toBeEnabled();
});

// ---- Direct deletion of a profile that has no linked records ----

// The browser has no Firebase session here, so the password check is replaced with a stand-in that
// accepts one made-up password. It stands in for Firebase re-authentication only; the real check is
// not exercised by these tests.
const stubPasswordCheck = async (page, state) => {
  state.passwordChecks = [];
  await page.route("**/src/utils/reauth.js*", (route) => route.fulfill({
    contentType: "text/javascript",
    body: `
      export const confirmPassword = async (password) => {
        window.__passwordChecks = (window.__passwordChecks || 0) + 1;
        if (password !== "correct-test-password") throw new Error("Incorrect password. Please try again.");
      };
      export const isReauthRequired = (error) => error.response?.data?.code === "REAUTH_REQUIRED";
    `,
  }));
};
const openWithPasswordStub = async (page, state, viewport) => open(page, state, viewport, () => stubPasswordCheck(page, state));
const profileCalls = (state) => actionCalls(state).filter((call) => call.path.endsWith("/delete-profile"));

test("an employee with no linked records can be deleted directly: names shown, DELETE typed, password asked, list refreshed", async ({ page }) => {
  const state = fresh();
  await openWithPasswordStub(page, state);
  await expect(page.getByRole("link", { name: "Quin Clean" })).toBeVisible();
  await page.getByRole("button", { name: "Delete Quin Clean" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Delete employee profile/ }).click();

  const dialog = page.getByRole("dialog", { name: /Delete employee profile: Quin Clean/ });
  await expect(dialog).toContainText("Quin Clean");
  await expect(dialog).toContainText("quin@example.test");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog).toContainText("Quin Clean (quin@example.test) will be permanently deleted");
  const submit = dialog.getByRole("button", { name: "Delete employee profile" });
  await expect(submit).toBeDisabled();
  await dialog.getByLabel("Type DELETE to confirm").fill("delete me");
  await expect(submit).toBeDisabled();
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await submit.click();

  // The password is asked for before anything is sent.
  const password = page.getByRole("dialog", { name: "Confirm your password" });
  await expect(password).toContainText("Nothing has been deleted yet");
  expect(profileCalls(state)).toEqual([]);
  await password.getByLabel("Your password").fill("a-wrong-password");
  await password.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(password.getByText("Incorrect password. Please try again.")).toBeVisible();
  expect(profileCalls(state)).toEqual([]);
  await password.getByLabel("Your password").fill("correct-test-password");
  await password.getByRole("button", { name: "Confirm", exact: true }).click();

  const done = page.getByRole("dialog", { name: "Done" });
  await expect(done.getByText("The profile of Quin Clean (quin@example.test) was deleted.")).toBeVisible();
  await expect(done.getByText("Their sign-in account was removed.")).toBeVisible();
  await expect(done.getByText("recorded in the employee audit log")).toBeVisible();
  expect(profileCalls(state)).toEqual([{ method: "POST", path: "/api/users/EMP003/delete-profile", body: null }]);
  await done.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(page.getByRole("link", { name: "Quin Clean" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Nila Fictional" })).toBeVisible();
  expect(state.errors).toEqual([]);
});

test("cancelling the password step, or any earlier step, deletes nothing", async ({ page }) => {
  const state = fresh();
  await openWithPasswordStub(page, state);
  await page.getByRole("button", { name: "Delete Quin Clean" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Delete employee profile/ }).click();
  const dialog = page.getByRole("dialog", { name: /Delete employee profile: Quin Clean/ });
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete employee profile" }).click();
  const password = page.getByRole("dialog", { name: "Confirm your password" });
  await password.getByRole("button", { name: "Cancel", exact: true }).last().click();
  await expect(password).toHaveCount(0);
  await dialog.getByRole("button", { name: "Back" }).click();
  await dialog.getByRole("button", { name: "Back" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Quin Clean" })).toBeVisible();
  expect(profileCalls(state)).toEqual([]);
});

test("an employee with linked records cannot be deleted directly: the reason and records are listed, other options remain", async ({ page }) => {
  const state = fresh();
  await openWithPasswordStub(page, state);
  await page.getByRole("button", { name: "Delete Nila Fictional" }).click();
  const dialog = page.getByRole("dialog", { name: /Delete data: Nila/ });
  const unavailable = dialog.getByTestId("profile-delete-unavailable");
  await expect(unavailable).toContainText("Delete employee profile is not available");
  await expect(unavailable).toContainText("Use Archive, or Delete Selected Data");
  await expect(unavailable).toContainText("Attendance Records: 12 records");
  await expect(unavailable).toContainText("Payroll Records: 4 records");
  await expect(unavailable).toContainText("Personnel Documents: 2 records");
  await expect(dialog.getByRole("button", { name: /^Delete employee profile/ })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /Delete all eligible data/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Delete selected data/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Archive instead/ })).toBeVisible();
  expect(profileCalls(state)).toEqual([]);
});

test("if records appear after the preview the server refuses, the list is shown and nothing is deleted", async ({ page }) => {
  const state = fresh();
  await openWithPasswordStub(page, state);
  await page.getByRole("button", { name: "Delete Quin Clean" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Delete employee profile/ }).click();
  const dialog = page.getByRole("dialog", { name: /Delete employee profile: Quin Clean/ });
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete employee profile" }).click();
  state.linkedNow = true;
  const password = page.getByRole("dialog", { name: "Confirm your password" });
  await password.getByLabel("Your password").fill("correct-test-password");
  await password.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("This employee has linked records");
  await expect(page.getByRole("dialog", { name: "Done" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("link", { name: "Quin Clean" })).toBeVisible();
  expect(state.employees.some((item) => item.id === "EMP003")).toBe(true);
});

test("you cannot start deleting your own account", async ({ page }) => {
  const state = fresh();
  await openWithPasswordStub(page, state);
  const own = page.getByRole("button", { name: "Delete Test HR" });
  await expect(own).toBeDisabled();
  await expect(own).toHaveAttribute("title", "You cannot delete your own account");
});

test("on a phone the direct delete flow fits the screen", async ({ page }) => {
  const state = fresh();
  await openWithPasswordStub(page, state, { width: 390, height: 844 });
  await page.getByRole("button", { name: "Delete Quin Clean" }).click();
  const choose = page.getByRole("dialog", { name: /Delete data: Quin/ });
  await choose.getByRole("button", { name: /Delete employee profile/ }).click();
  const review = page.getByRole("dialog", { name: /Delete employee profile: Quin/ });
  const box = await review.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(review.getByRole("button", { name: "Continue" })).toBeInViewport();
});

test("in dark mode the delete dialog text and panels stay readable", async ({ page }) => {
  const state = fresh();
  await page.addInitScript(() => { try { localStorage.setItem("theme", "dark"); } catch { /* ignored */ } });
  await openWithPasswordStub(page, state);
  await expect(page.locator("html")).toHaveClass(/dark/);
  const luminance = ([r, g, b]) => {
    const [red, green, blue] = [r, g, b].map((value) => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  // Text colour against the real background: translucent backgrounds are blended over what is behind them.
  const contrast = async (locator) => {
    const [text, layers] = await locator.evaluate((element) => {
      // Modern colour syntax (oklch) is converted to plain RGBA by painting it on a canvas.
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      const parse = (value) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = "#000";
        context.fillStyle = value;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
        return [r, g, b, a / 255];
      };
      const stack = [];
      for (let node = element; node; node = node.parentElement) stack.push(parse(getComputedStyle(node).backgroundColor));
      return [parse(getComputedStyle(element).color), stack.reverse()];
    });
    const back = layers.reduce((under, [r, g, b, a = 1]) => [r * a + under[0] * (1 - a), g * a + under[1] * (1 - a), b * a + under[2] * (1 - a)], [255, 255, 255]);
    const [bright, dim] = [luminance(text), luminance(back)].sort((x, y) => y - x);
    return (bright + 0.05) / (dim + 0.05);
  };
  // The panel explaining why the profile cannot be deleted, and the confirmation warning.
  await page.getByRole("button", { name: "Delete Nila Fictional" }).click();
  const unavailable = page.getByTestId("profile-delete-unavailable");
  await expect(unavailable).toBeVisible();
  expect(await contrast(unavailable.locator("strong"))).toBeGreaterThan(4.5);
  expect(await contrast(unavailable.locator("li").first())).toBeGreaterThan(4.5);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Delete Quin Clean" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Delete employee profile/ }).click();
  const dialog = page.getByRole("dialog", { name: /Delete employee profile: Quin/ });
  await expect(dialog.locator(".bg-red-50").first()).toBeVisible();
  expect(await contrast(dialog.locator(".bg-red-50").first())).toBeGreaterThan(4.5);
  await dialog.getByRole("button", { name: "Continue" }).click();
  expect(await contrast(dialog.locator(".bg-red-50").first())).toBeGreaterThan(4.5);
});
