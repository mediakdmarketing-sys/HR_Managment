import { test, expect } from "@playwright/test";

// Bulk employee delete on the Employees page, against a fake API. All people are made up; nothing
// real is read, changed or sent. The browser has no Firebase session here, so the password check is
// replaced by a stand-in that accepts one made-up password (the real re-authentication path is
// covered by the emulator suites, not by this file).

const person = (id, name, extra = {}) => ({ id, name, email: `${id.toLowerCase()}@example.test`, role: "Employee", department: "Software", status: "Active", countryCode: "LK", ...extra });

const fresh = () => ({
  calls: [], errors: [], deleteOrder: [], inFlight: 0, maxInFlight: 0,
  delayMs: 0, failDelete: {}, reauthAtCall: null, linkedAtDelete: new Set(), previewFails: new Set(), passwordChecks: 0,
  linked: { LIN1: [{ id: "ATTENDANCE", name: "Attendance Records", count: 12 }], LIN2: [{ id: "PAYROLL", name: "Payroll Records", count: 4 }, { id: "TICKETS", name: "Support Tickets", count: 1 }] },
  employees: [
    { id: "pw-hr", name: "Test HR", email: "hr@example.test", role: "HR", department: "HR", status: "Active", countryCode: "LK" },
    person("CLN1", "Cleo Clean"),
    person("CLN2", "Dana Clean"),
    person("CLN3", "Eli Clean"),
    person("LIN1", "Lena Linked"),
    person("LIN2", "Maya Linked"),
  ],
});

const impactFor = (state, employee) => {
  const blockers = state.linked[employee.id] || [];
  return {
    employeeId: employee.id, employeeName: employee.name, employeeEmail: employee.email, employeeStatus: employee.status,
    categories: {
      PROFILE: { id: "PROFILE", name: "Employee Profile", count: 1, deletable: false },
      PROFILE_PHOTO: { id: "PROFILE_PHOTO", name: "Profile Photo", count: 1, deletable: true },
      NOTIFICATIONS: { id: "NOTIFICATIONS", name: "Notifications", count: 3, deletable: true },
      LOGIN_ACCESS: { id: "LOGIN_ACCESS", name: "Login Access", count: 1, deletable: true },
    },
    directDelete: {
      allowed: blockers.length === 0, blockers,
      reason: blockers.length ? `This employee has linked records (${blockers.map((item) => `${item.name.toLowerCase()}: ${item.count}`).join(", ")}). Use Archive, or Delete Selected Data, instead of deleting the profile directly.` : undefined,
    },
  };
};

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
    const path = url.pathname;
    state.calls.push({ method, path });
    const json = (data, status = 200, extra = {}) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data, ...extra }) });
    if (path === "/api/users/all") return json({ users: state.employees, total: state.employees.length });
    if (path === "/api/users/options") return json({ roles: ["Employee", "HR"], departments: ["Software", "HR"], statuses: ["Active", "Not Active"], countries: [{ code: "LK", name: "Sri Lanka" }], banksByCountry: {}, assignedTeamLeads: [] });
    const impact = path.match(/^\/api\/users\/(\w+)\/deletion-impact$/);
    if (impact) {
      if (state.previewFails.has(impact[1])) return json("Something broke.", 500);
      return json(impactFor(state, state.employees.find((item) => item.id === impact[1])));
    }
    const direct = path.match(/^\/api\/users\/(\w+)\/delete-profile$/);
    if (direct && method === "POST") {
      const id = direct[1];
      state.inFlight += 1;
      state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
      try {
        if (state.delayMs) await new Promise((resolve) => setTimeout(resolve, state.delayMs));
        const callNumber = state.deleteOrder.length + 1;
        if (state.reauthAtCall === callNumber) { state.reauthAtCall = null; return json("Recent password verification required", 403, { code: "REAUTH_REQUIRED" }); }
        state.deleteOrder.push(id);
        if (state.linkedAtDelete.has(id)) return json("This employee has linked records (attendance records: 1). Use Archive, or Delete Selected Data, instead of deleting the profile directly.", 409, { code: "LINKED_RECORDS", blockers: [{ id: "ATTENDANCE", name: "Attendance Records", count: 1 }] });
        if (state.failDelete[id]) { const failing = state.failDelete[id]; if (failing.once) delete state.failDelete[id]; state.deleteOrder.pop(); state.deleteOrder.push(`${id}:failed`); return json(failing.message, failing.status); }
        const employee = state.employees.find((item) => item.id === id);
        if (!employee) return json("This employee has already been deleted.", 404);
        state.employees = state.employees.filter((item) => item.id !== id);
        return json({ success: true, complete: true, employeeId: id, employeeName: employee.name, employeeEmail: employee.email, loginRemoved: true, notifications: 1 });
      } finally {
        state.inFlight -= 1;
      }
    }
    return json([]);
  });
  await page.route("**/src/utils/reauth.js*", (route) => route.fulfill({
    contentType: "text/javascript",
    body: `
      export const confirmPassword = async (password) => {
        if (password !== "correct-test-password") throw new Error("Incorrect password. Please try again.");
      };
      export const isReauthRequired = (error) => error.response?.data?.code === "REAUTH_REQUIRED";
    `,
  }));
};

const open = async (page, state, viewport = { width: 1366, height: 900 }) => {
  await page.setViewportSize(viewport);
  await install(page, state);
  await page.goto("/employees");
  await expect(page.getByRole("link", { name: "Cleo Clean" })).toBeVisible({ timeout: 20000 });
};

const select = async (page, ...names) => { for (const name of names) await page.getByRole("checkbox", { name: `Select ${name}` }).check(); };
const profileCalls = (state) => state.calls.filter((call) => call.method === "POST" && call.path.endsWith("/delete-profile"));
const openBulkDialog = async (page) => {
  await page.getByRole("button", { name: /Delete selected \(\d+\)/ }).click();
  return page.getByRole("dialog", { name: /Delete \d+ selected employee/ });
};
const confirmAndPassword = async (page, dialog, password = "correct-test-password") => {
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: /^Delete \d+ employee/ }).click();
  const passwordDialog = page.getByRole("dialog", { name: "Confirm your password" });
  await passwordDialog.getByLabel("Your password").fill(password);
  await passwordDialog.getByRole("button", { name: "Confirm", exact: true }).click();
};
const finished = (page) => page.getByRole("dialog", { name: "Bulk deletion finished" });

test("checkboxes: the bulk action appears only with a selection; select-all is per page; own account cannot be ticked", async ({ page }) => {
  const state = fresh();
  for (let index = 1; index <= 14; index += 1) state.employees.push(person(`PGE${index}`, `Page Person ${String(index).padStart(2, "0")}`));
  await open(page, state);

  await expect(page.getByRole("button", { name: /Delete selected/ })).toHaveCount(0);
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Select Test HR" })).toBeDisabled();

  const header = page.getByRole("checkbox", { name: "Select all employees on this page" });
  await select(page, "Cleo Clean");
  await expect(page.getByTestId("bulk-bar")).toContainText("1 selected");
  expect(await header.evaluate((element) => element.indeterminate)).toBe(true);
  await expect(header).not.toBeChecked();

  // Select all ticks the 10 shown rows except the signed-in account; the other page is untouched.
  await header.check();
  const shown = await page.locator("tbody tr").count();
  const selectedShown = await page.locator("tbody input[type=checkbox]:checked").count();
  expect(shown).toBe(10);
  expect(selectedShown).toBe(shown - 1);
  await expect(page.getByTestId("bulk-bar")).toContainText(`${shown - 1} selected`);
  await expect(header).toBeChecked();

  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByTestId("bulk-bar")).toContainText(`${shown - 1} selected`);
  expect(await page.locator("tbody input[type=checkbox]:checked").count()).toBe(0);
  await expect(header).not.toBeChecked();
  await header.check();
  const secondPage = await page.locator("tbody input[type=checkbox]:checked").count();
  await expect(page.getByTestId("bulk-bar")).toContainText(`${shown - 1 + secondPage} selected`);

  // Unticking the header clears this page only; Clear selection removes everything.
  await header.uncheck();
  await expect(page.getByTestId("bulk-bar")).toContainText(`${shown - 1} selected`);
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);
  expect(profileCalls(state)).toEqual([]);

  // A filter that hides a ticked employee also drops it from the selection.
  await page.getByRole("button", { name: "Previous" }).click();
  await select(page, "Cleo Clean", "Dana Clean");
  await page.getByPlaceholder("Search by name, email or department...").fill("Dana");
  await expect(page.getByTestId("bulk-bar")).toContainText("1 selected");
  expect(state.errors).toEqual([]);
});

test("deleting several employees with no linked records: names and impact shown, DELETE typed, password asked first, one at a time, list refreshed", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await select(page, "Cleo Clean", "Dana Clean", "Eli Clean");
  const dialog = await openBulkDialog(page);
  await expect(dialog).toContainText("Delete 3 selected employees");
  for (const name of ["Cleo Clean", "Dana Clean", "Eli Clean"]) await expect(dialog.getByRole("listitem").filter({ hasText: name })).toContainText("Will be deleted");
  await expect(dialog.getByRole("listitem").filter({ hasText: "Cleo Clean" })).toContainText("Profile Photo: 1");
  await expect(dialog.getByRole("listitem").filter({ hasText: "Cleo Clean" })).toContainText("Sign-in account");
  await expect(dialog.getByTestId("bulk-preview-summary")).toContainText("3");

  const submit = dialog.getByRole("button", { name: "Delete 3 employees" });
  await expect(submit).toBeDisabled();
  await dialog.getByLabel("Type DELETE to confirm").fill("delete");
  await expect(submit).toBeDisabled();
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await submit.click();

  const password = page.getByRole("dialog", { name: "Confirm your password" });
  await expect(password).toContainText("Nothing has been deleted yet");
  expect(profileCalls(state)).toEqual([]);
  await password.getByLabel("Your password").fill("a-wrong-password");
  await password.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(password.getByText("Incorrect password. Please try again.")).toBeVisible();
  expect(profileCalls(state)).toEqual([]);
  await password.getByLabel("Your password").fill("correct-test-password");
  await password.getByRole("button", { name: "Confirm", exact: true }).click();

  const done = finished(page);
  await expect(done.getByTestId("bulk-result-summary")).toContainText("Deleted");
  for (const id of ["CLN1", "CLN2", "CLN3"]) await expect(done.getByTestId(`bulk-result-${id}`)).toContainText("Deleted");
  expect(state.deleteOrder).toEqual(["CLN1", "CLN2", "CLN3"]);
  expect(state.maxInFlight).toBe(1);
  await done.getByRole("button", { name: "Close", exact: true }).last().click();

  await expect(page.getByRole("link", { name: "Cleo Clean" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Lena Linked" })).toBeVisible();
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);
  expect(state.errors).toEqual([]);
});

test("employees with linked records are shown as blocked, never sent for deletion, and stay in the list", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await select(page, "Cleo Clean", "Lena Linked", "Maya Linked");
  const dialog = await openBulkDialog(page);
  await expect(dialog.getByTestId("bulk-preview-LIN1")).toContainText("Blocked");
  await expect(dialog.getByTestId("bulk-preview-LIN1")).toContainText("Attendance Records: 12 records");
  await expect(dialog.getByTestId("bulk-preview-LIN2")).toContainText("Payroll Records: 4 records");
  await expect(dialog.getByTestId("bulk-preview-LIN2")).toContainText("Support Tickets: 1 record");
  await expect(dialog.getByTestId("bulk-preview-CLN1")).toContainText("Will be deleted");
  await expect(dialog.getByRole("button", { name: "Delete 1 employee" })).toBeDisabled();
  await confirmAndPassword(page, dialog);

  const done = finished(page);
  await expect(done.getByTestId("bulk-result-CLN1")).toContainText("Deleted");
  await expect(done.getByTestId("bulk-result-LIN1")).toContainText("Blocked");
  await expect(done.getByTestId("bulk-result-LIN1")).toContainText("linked records");
  await expect(done.getByTestId("bulk-result-LIN2")).toContainText("Blocked");
  await expect(done.getByTestId("bulk-result-summary")).toContainText("Not processed");
  expect(profileCalls(state).map((call) => call.path)).toEqual(["/api/users/CLN1/delete-profile"]);
  await done.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(page.getByRole("link", { name: "Lena Linked" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Maya Linked" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Cleo Clean" })).toHaveCount(0);
});

test("when nothing selected can be deleted, the dialog says so and sends nothing", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await select(page, "Lena Linked", "Maya Linked");
  const dialog = await openBulkDialog(page);
  await expect(dialog).toContainText("None of the selected employees can be deleted directly");
  await expect(dialog.getByRole("button", { name: /^Delete \d+ employee/ })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(profileCalls(state)).toEqual([]);
});

test("cancelling the dialog or the password prompt deletes nothing and keeps the selection", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await select(page, "Cleo Clean", "Dana Clean");
  let dialog = await openBulkDialog(page);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("bulk-bar")).toContainText("2 selected");

  dialog = await openBulkDialog(page);
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete 2 employees" }).click();
  const password = page.getByRole("dialog", { name: "Confirm your password" });
  await password.getByRole("button", { name: "Cancel", exact: true }).last().click();
  await expect(password).toHaveCount(0);
  await expect(dialog).toBeVisible();
  expect(profileCalls(state)).toEqual([]);
  expect(state.employees.length).toBe(6);
});

test("a failure for one employee does not affect the others, and Retry deletes only the failed one after the password is asked again", async ({ page }) => {
  const state = fresh();
  state.failDelete.CLN2 = { status: 500, message: "Something broke.", once: true };
  await open(page, state);
  await select(page, "Cleo Clean", "Dana Clean", "Eli Clean");
  const dialog = await openBulkDialog(page);
  await confirmAndPassword(page, dialog);

  const done = finished(page);
  await expect(done.getByTestId("bulk-result-CLN1")).toContainText("Deleted");
  await expect(done.getByTestId("bulk-result-CLN2")).toContainText("Failed");
  await expect(done.getByTestId("bulk-result-CLN2")).toContainText("Something broke.");
  await expect(done.getByTestId("bulk-result-CLN3")).toContainText("Deleted");
  expect(state.deleteOrder).toEqual(["CLN1", "CLN2:failed", "CLN3"]);

  await done.getByRole("button", { name: "Retry 1 failed or not processed" }).click();
  const password = page.getByRole("dialog", { name: "Confirm your password" });
  await expect(password).toContainText("delete 1 employee");
  await password.getByLabel("Your password").fill("correct-test-password");
  await password.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(done.getByTestId("bulk-result-CLN2")).toContainText("Deleted");
  await expect(done.getByRole("button", { name: /Retry/ })).toHaveCount(0);
  expect(state.deleteOrder).toEqual(["CLN1", "CLN2:failed", "CLN3", "CLN2"]);
  await done.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(page.getByRole("link", { name: "Dana Clean" })).toHaveCount(0);
});

test("a password confirmation that expires mid-run leaves the rest not processed, and Retry continues them", async ({ page }) => {
  const state = fresh();
  state.reauthAtCall = 2; // the second employee's request is refused before anything is deleted
  await open(page, state);
  await select(page, "Cleo Clean", "Dana Clean", "Eli Clean");
  const dialog = await openBulkDialog(page);
  await confirmAndPassword(page, dialog);

  const done = finished(page);
  await expect(done.getByTestId("bulk-result-CLN1")).toContainText("Deleted");
  await expect(done.getByTestId("bulk-result-CLN2")).toContainText("Not processed");
  await expect(done.getByTestId("bulk-result-CLN3")).toContainText("Not processed");
  await expect(done).toContainText("password confirmation expired");
  expect(state.deleteOrder).toEqual(["CLN1"]);
  await done.getByRole("button", { name: "Retry 2 failed or not processed" }).click();
  const password = page.getByRole("dialog", { name: "Confirm your password" });
  await password.getByLabel("Your password").fill("correct-test-password");
  await password.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(done.getByTestId("bulk-result-CLN3")).toContainText("Deleted");
  expect(state.deleteOrder).toEqual(["CLN1", "CLN2", "CLN3"]);
});

test("records that appear after the preview still block that employee, and the rest are deleted", async ({ page }) => {
  const state = fresh();
  state.linkedAtDelete.add("CLN2");
  await open(page, state);
  await select(page, "Cleo Clean", "Dana Clean", "Eli Clean");
  const dialog = await openBulkDialog(page);
  await confirmAndPassword(page, dialog);
  const done = finished(page);
  await expect(done.getByTestId("bulk-result-CLN2")).toContainText("Blocked");
  await expect(done.getByTestId("bulk-result-CLN2")).toContainText("Attendance Records: 1 record");
  await expect(done.getByTestId("bulk-result-CLN1")).toContainText("Deleted");
  await expect(done.getByTestId("bulk-result-CLN3")).toContainText("Deleted");
  await expect(done.getByRole("button", { name: /Retry/ })).toHaveCount(0); // blocked is not retried
});

test("an employee whose records cannot be checked is never deleted", async ({ page }) => {
  const state = fresh();
  state.previewFails.add("CLN2");
  await open(page, state);
  await select(page, "Cleo Clean", "Dana Clean");
  const dialog = await openBulkDialog(page);
  await expect(dialog.getByTestId("bulk-preview-CLN2")).toContainText("Not checked");
  await expect(dialog.getByTestId("bulk-preview-CLN2")).toContainText("will not be deleted");
  await confirmAndPassword(page, dialog);
  const done = finished(page);
  await expect(done.getByTestId("bulk-result-CLN1")).toContainText("Deleted");
  await expect(done.getByTestId("bulk-result-CLN2")).toContainText("Not processed");
  expect(profileCalls(state).map((call) => call.path)).toEqual(["/api/users/CLN1/delete-profile"]);
  await expect(done.getByRole("button", { name: /Retry/ })).toHaveCount(0);
});

test("pressing Confirm twice, or Stop, never deletes anyone twice or out of order", async ({ page }) => {
  const state = fresh();
  state.delayMs = 400;
  await open(page, state);
  await select(page, "Cleo Clean", "Dana Clean", "Eli Clean");
  const dialog = await openBulkDialog(page);
  await dialog.getByLabel("Type DELETE to confirm").fill("DELETE");
  await dialog.getByRole("button", { name: "Delete 3 employees" }).click();
  const password = page.getByRole("dialog", { name: "Confirm your password" });
  await password.getByLabel("Your password").fill("correct-test-password");
  await password.getByRole("button", { name: "Confirm", exact: true }).dblclick();

  const running = page.getByRole("dialog", { name: "Deleting employees…" });
  await running.getByRole("button", { name: "Stop after current employee" }).click();
  const done = finished(page);
  await expect(done.getByTestId("bulk-result-summary")).toBeVisible({ timeout: 15000 });
  expect(state.maxInFlight).toBe(1);
  expect(state.deleteOrder.filter((entry) => entry === "CLN1").length).toBe(1);
  expect(new Set(state.deleteOrder).size).toBe(state.deleteOrder.length);
  // Stop was pressed during the first request: it finishes, the others are not processed.
  await expect(done.getByTestId("bulk-result-CLN1")).toContainText("Deleted");
  await expect(done.getByTestId("bulk-result-CLN2")).toContainText("Not processed");
  await expect(done.getByTestId("bulk-result-CLN3")).toContainText("Not processed");
  expect(state.employees.map((employee) => employee.id)).toContain("CLN2");
});

test("single Delete and Archive still work from the same row, with the bulk selection untouched", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await select(page, "Dana Clean");
  await page.getByRole("button", { name: "Delete Eli Clean" }).click();
  await expect(page.getByRole("dialog", { name: /Delete data: Eli Clean/ })).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("button", { name: /Delete employee profile/ })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Archive Eli Clean" })).toBeEnabled();
  await expect(page.getByTestId("bulk-bar")).toContainText("1 selected");
});
