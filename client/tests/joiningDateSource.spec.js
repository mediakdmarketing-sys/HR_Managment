import { test, expect } from "@playwright/test";

// Phase 3A.2 in the browser: the joining date's source on the Edit form, the Add employee form and the
// import dialog, against a fake API (nothing is saved anywhere). The server's own rules are covered
// by server/test/joiningDateSource.test.js and joiningDateRoutes.test.js; the messages here are the same.
// All people and documents are fictional.

const MESSAGE_TYPE = "Choose where the joining date comes from";
const OPTIONS = { roles: ["Employee"], departments: ["Web Development"], statuses: ["Active", "Not Active"], countries: [{ code: "LK", name: "Sri Lanka" }], banksByCountry: { LK: ["People's Bank"] }, assignedTeamLeads: [] };
const fresh = () => ({
  employees: [{ id: "EMP900", name: "Nila Fictional", email: "nila@example.test", role: "Employee", department: "Web Development", status: "Active", countryCode: "LK", countryOfEmployment: "Sri Lanka", assignedTeamLead: "Not assigned", joiningDate: "2026-11-05" }],
  calls: [], errors: [],
});

const install = async (page, state) => {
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
    if (path.startsWith("/api/users")) state.calls.push({ method, path, body });
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    if (path === "/api/users/options") return json(OPTIONS);
    if (path === "/api/users/all") return json({ users: state.employees, total: state.employees.length });
    if (path === "/api/users" && method === "POST") return json({ id: "EMP901", ...body, status: "Active" }, 201);
    const one = path.match(/^\/api\/users\/(EMP\d+)$/);
    if (one && method === "GET") return json(state.employees.find((employee) => employee.id === one[1]) || {});
    if (one && method === "PATCH") return json({ ...state.employees[0], ...body });
    if (path === "/api/users/import" && method === "POST") {
      return body.dryRun
        ? json({ dryRun: true, ready: 1, duplicates: 0, skipped: 0, failed: 0, rows: [{ rowNumber: 2, status: "ready", message: "Ready to import." }] })
        : json({ imported: 1, duplicates: 0, skipped: 0, failed: 0, rows: [{ rowNumber: 2, status: "imported", message: "Employee record created." }] });
    }
    return json([]);
  });
};
const patches = (state) => state.calls.filter((call) => call.method === "PATCH");

const fillSource = async (scope, { type = "Offer Letter", reference = "Offer Letter EMP900", documentDate = "2026-11-05", signedOn = "2026-12-15", reason = "Corrected to the signed Offer Letter", description } = {}) => {
  await scope.getByLabel("Source type").selectOption({ label: type });
  await scope.getByLabel("Source reference").fill(reference);
  await scope.getByLabel("Source document date").fill(documentDate);
  if (signedOn) await scope.getByLabel("Source signing date").fill(signedOn);
  if (description) await scope.getByLabel("Source description").fill(description);
  if (reason) await scope.getByLabel("Source reason").fill(reason);
};

test.describe("joining date source (desktop)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("Edit asks for the source only when the joining date changes, and refuses without it", async ({ page }) => {
    const state = fresh();
    await install(page, state);
    await page.goto("/employees");
    await page.getByRole("button", { name: "Edit Nila Fictional" }).click({ timeout: 20000 });
    const dialog = page.getByRole("dialog", { name: "Edit Nila Fictional" });
    await expect(dialog.locator('input[name="joiningDate"]')).toHaveValue("2026-11-05", { timeout: 20000 });
    // An unchanged date asks for nothing.
    await expect(dialog.getByTestId("joining-source")).toHaveCount(0);
    await dialog.locator('input[name="designation"]').fill("Analyst");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(patches(state)).toHaveLength(1);
    expect(patches(state)[0].body.joiningDateSource).toBeUndefined();

    // Changing the date shows the source; saving without it is refused on screen and sends nothing.
    await page.getByRole("button", { name: "Edit Nila Fictional" }).click();
    const again = page.getByRole("dialog", { name: "Edit Nila Fictional" });
    await expect(again.locator('input[name="joiningDate"]')).toHaveValue("2026-11-05", { timeout: 20000 });
    await again.locator('input[name="joiningDate"]').fill("2026-12-01");
    const source = again.getByTestId("joining-source");
    await expect(source).toBeVisible();
    await again.getByRole("button", { name: "Save changes" }).click();
    await expect(again.getByRole("alert").first()).toContainText(MESSAGE_TYPE);
    expect(patches(state)).toHaveLength(1);
    // A reason that is too short is refused with the server's message.
    await fillSource(source, { reason: "short" });
    await again.getByRole("button", { name: "Save changes" }).click();
    await expect(again.getByRole("alert").first()).toContainText("reason of at least 10 characters");
    expect(patches(state)).toHaveLength(1);
    // A complete source saves, and travels with the change.
    await fillSource(source);
    await again.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(patches(state)).toHaveLength(2);
    const sent = patches(state)[1].body;
    expect(sent.joiningDate).toBe("2026-12-01");
    expect(sent.joiningDateSource).toEqual({ type: "offer_letter", reference: "Offer Letter EMP900", documentDate: "2026-11-05", signedOn: "2026-12-15", description: "", reason: "Corrected to the signed Offer Letter" });
    expect(state.errors).toEqual([]);
  });

  test("HR record and Other also ask for a description", async ({ page }) => {
    const state = fresh();
    await install(page, state);
    await page.goto("/employees");
    await page.getByRole("button", { name: "Edit Nila Fictional" }).click({ timeout: 20000 });
    const dialog = page.getByRole("dialog", { name: "Edit Nila Fictional" });
    await expect(dialog.locator('input[name="joiningDate"]')).toHaveValue("2026-11-05", { timeout: 20000 });
    await dialog.locator('input[name="joiningDate"]').fill("");
    const source = dialog.getByTestId("joining-source");
    await expect(source).toContainText("clearing the joining date");
    await expect(source.getByLabel("Source description")).toHaveCount(0);
    await fillSource(source, { type: "HR record", reference: "HR file 7" });
    await expect(source.getByLabel("Source description")).toBeVisible();
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(dialog.getByRole("alert").first()).toContainText("Describe the source");
    await source.getByLabel("Source description").fill("Found in the paper file");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(patches(state)[0].body.joiningDate).toBe("");
    expect(patches(state)[0].body.joiningDateSource.type).toBe("hr_record");
  });

  test("the Add employee form asks for the source once a joining date is entered, with the same messages", async ({ page }) => {
    const state = fresh();
    await install(page, state);
    await page.goto("/employees");
    await page.getByRole("button", { name: "Add employee" }).first().click({ timeout: 20000 });
    const dialog = page.getByRole("dialog", { name: "Add employee" });
    await dialog.locator('[name="name"]').fill("Ravi Fictional");
    await dialog.locator('[name="email"]').fill("ravi@example.test");
    await expect(dialog.getByTestId("add-joining-source")).toHaveCount(0);
    await dialog.locator('[name="joiningDate"]').fill("2026-12-01");
    const source = dialog.getByTestId("add-joining-source");
    await expect(source).toBeVisible();
    await dialog.getByRole("button", { name: "Add employee", exact: true }).click();
    await expect(source.getByTestId("add-joining-source-error")).toContainText(MESSAGE_TYPE);
    expect(state.calls.filter((call) => call.method === "POST")).toHaveLength(0);
    await fillSource(source, { type: "Employee Agreement", reference: "EA-4", documentDate: "2026-11-20", signedOn: "", reason: "" });
    await dialog.getByRole("button", { name: "Add employee", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const posted = state.calls.filter((call) => call.method === "POST" && call.path === "/api/users");
    expect(posted).toHaveLength(1);
    expect(posted[0].body.joiningDate).toBe("2026-12-01");
    expect(posted[0].body.joiningDateSource).toMatchObject({ type: "employee_agreement", reference: "EA-4", documentDate: "2026-11-20" });
    expect(state.errors).toEqual([]);
  });

  test("the import dialog applies one common source to the preview and the import, and refuses a half-filled one", async ({ page }) => {
    const state = fresh();
    await install(page, state);
    await page.goto("/employees");
    await page.getByRole("button", { name: "Import", exact: true }).click({ timeout: 20000 });
    const dialog = page.getByRole("dialog", { name: "Import employees" });
    const common = dialog.getByTestId("import-joining-source");
    await expect(common).toBeVisible();
    const csv = "employeeId,name,email,role,department,status,joiningDate\n,Ravi Fictional,ravi@example.test,Employee,Web Development,Active,2026-12-01\n";
    await page.locator('input[type="file"]').setInputFiles({ name: "march staff.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await expect(page.getByText("Editable data preview (1 row(s))")).toBeVisible();

    // Half filled: refused on screen with the server's message; nothing is sent.
    await common.getByLabel("Source reference").fill("Contracts batch 12");
    await page.getByRole("button", { name: "Check records" }).click();
    await expect(page.getByRole("alert").first()).toContainText(MESSAGE_TYPE);
    expect(state.calls.filter((call) => call.path === "/api/users/import")).toHaveLength(0);

    await fillSource(common, { type: "Employment Contract", reference: "Contracts batch 12", documentDate: "2026-11-30", signedOn: "", reason: "" });
    await page.getByRole("button", { name: "Check records" }).click();
    await expect(page.getByTestId("import-check")).toContainText("Nothing has been saved yet");
    const preview = state.calls.find((call) => call.path === "/api/users/import");
    expect(preview.body.dryRun).toBe(true);
    expect(preview.body.joiningDateSource).toMatchObject({ type: "employment_contract", reference: "Contracts batch 12", documentDate: "2026-11-30" });
    expect(preview.body.fileName).toBe("march staff.csv");
    await page.getByRole("button", { name: /^Import 1 ready record/ }).click();
    await expect.poll(() => state.calls.filter((call) => call.path === "/api/users/import").length).toBe(2);
    const real = state.calls.filter((call) => call.path === "/api/users/import")[1].body;
    expect(real.dryRun).toBeUndefined();
    expect(real.joiningDateSource.reference).toBe("Contracts batch 12");
    expect(state.errors).toEqual([]);
  });
});
