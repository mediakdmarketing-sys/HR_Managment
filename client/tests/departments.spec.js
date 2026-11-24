import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { buildXlsx } from "../src/utils/tableExport.js";

// The eight departments in the Add and Edit forms, the filter, search and the import, against a fake
// API that applies the same rules as the server (accepted spelling, unknown departments refused).
// Every person is made up; nothing real is read or saved.

const EIGHT = ["Web Development", "Admin", "Social Media", "GHL CRM", "Content Writer", "SEO", "CSR", "Commission Calculator"];
const key = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();

const fresh = () => ({
  calls: [],
  errors: [],
  employees: [
    // Older departments that are not on the new list stay as they are.
    { id: "EMP001", name: "Ravi Legacy", email: "ravi@example.test", role: "Employee", department: "Software", status: "Active", countryCode: "LK", bankName: "People's Bank", accountHolderName: "Ravi Legacy", accountNumberMasked: "******7890", countryOfEmployment: "Sri Lanka", assignedTeamLead: "Not assigned" },
    { id: "EMP002", name: "Mala Legacy", email: "mala@example.test", role: "Employee", department: "Digital Marketing", status: "Active", countryCode: "LK", assignedTeamLead: "Not assigned" },
  ],
  imports: [],
  nextId: 10,
});

const optionsFor = (state) => {
  const seen = new Set();
  return [...EIGHT, ...state.employees.map((employee) => employee.department)].filter((name) => name && !seen.has(key(name)) && seen.add(key(name)));
};
const canonical = (state, value) => optionsFor(state).find((name) => key(name) === key(value)) ?? null;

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
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    const refuse = () => json(`Choose a department from the list: ${optionsFor(state).join(", ")}.`, 422);

    if (path === "/api/users/options") {
      return json({ roles: ["Employee", "HR"], departments: optionsFor(state), managedDepartments: EIGHT, statuses: ["Active", "Not Active"], countries: [{ code: "LK", name: "Sri Lanka" }], banksByCountry: { LK: ["People's Bank"] }, assignedTeamLeads: [] });
    }
    if (path === "/api/users/all") return json({ users: state.employees, total: state.employees.length });
    if (path === "/api/users" && method === "POST") {
      const department = canonical(state, body.department);
      if (!department) return refuse();
      const created = { id: `EMP${state.nextId++}`, ...body, department, status: body.status || "Active" };
      state.employees.unshift(created);
      return json(created, 201);
    }
    const one = path.match(/^\/api\/users\/(EMP\d+)$/);
    if (one && method === "GET") return json(state.employees.find((employee) => employee.id === one[1]) || {});
    if (one && method === "PATCH") {
      const employee = state.employees.find((item) => item.id === one[1]);
      // An unchanged department is never rewritten, even when it is not on the list.
      const department = body.department === employee.department ? employee.department : canonical(state, body.department);
      if (!department) return refuse();
      Object.assign(employee, body, { department });
      return json(employee);
    }
    if (path === "/api/users/import" && method === "POST") {
      state.imports.push(body);
      const [head, ...lines] = body.content.trim().split(/\r?\n/).map((line) => line.split(","));
      const index = Object.fromEntries(head.map((name, position) => [name.trim().toLowerCase(), position]));
      const taken = new Set(state.employees.map((employee) => employee.email));
      const rows = lines.map((cells, position) => {
        const email = cells[index.email]?.trim();
        const rowNumber = position + 2;
        if (!canonical(state, cells[index.department])) return { rowNumber, status: "failed", message: "Choose a department from the list." };
        if (taken.has(email)) return { rowNumber, status: "duplicate", message: "An employee with this ID or email already exists, or it repeats an earlier row. It will be skipped." };
        taken.add(email);
        return { rowNumber, status: body.dryRun ? "ready" : "imported", message: body.dryRun ? "Ready to import." : "Employee record created." };
      });
      const count = (status) => rows.filter((row) => row.status === status).length;
      if (!body.dryRun) {
        for (const [position, cells] of lines.entries()) {
          if (rows[position].status === "imported") state.employees.push({ id: `EMP${state.nextId++}`, name: cells[index.name], email: cells[index.email], role: "Employee", department: canonical(state, cells[index.department]), status: "Active" });
        }
      }
      return json({ dryRun: Boolean(body.dryRun), ready: count("ready"), imported: count("imported"), duplicates: count("duplicate"), skipped: 0, failed: count("failed"), rows });
    }
    return json([]);
  });
};

const open = async (page, state, viewport = { width: 1366, height: 900 }) => {
  await page.setViewportSize(viewport);
  await install(page, state);
  await page.goto("/employees");
  await expect(page.getByRole("link", { name: "Ravi Legacy" })).toBeVisible({ timeout: 20000 });
};
const optionTexts = (locator) => locator.locator("option").allInnerTexts();

test("the Add employee form offers all eight departments once each, starting from Web Development", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await page.getByRole("button", { name: "Add employee" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add employee" });
  const select = dialog.locator('[name="department"]');
  const options = await optionTexts(select);
  expect(options.slice(0, 8)).toEqual(EIGHT);
  // Existing departments stay available; no name appears twice, whatever its case.
  expect(options).toEqual([...EIGHT, "Software", "Digital Marketing"]);
  expect(new Set(options.map(key)).size).toBe(options.length);
  await expect(select).toHaveValue("Web Development");
  expect(state.errors).toEqual([]);
});

test("a new employee can be created in each of the eight departments and shows that department", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  for (const [index, department] of EIGHT.entries()) {
    await page.getByRole("button", { name: "Add employee" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add employee" });
    await dialog.locator('[name="name"]').fill(`Fictional Person ${index}`);
    await dialog.locator('[name="email"]').fill(`person${index}@example.test`);
    await dialog.locator('[name="department"]').selectOption(department);
    await dialog.getByRole("button", { name: "Add employee", exact: true }).click();
    await expect(page.getByRole("link", { name: `Fictional Person ${index}` })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole("row", { name: new RegExp(`Fictional Person ${index}\\b`) })).toContainText(department);
  }
  const posted = state.calls.filter((call) => call.method === "POST" && call.path === "/api/users").map((call) => call.body.department);
  expect(posted).toEqual(EIGHT);
  expect(state.errors).toEqual([]);
});

test("the department filter lists all eight plus existing ones and each one filters the table", async ({ page }) => {
  const state = fresh();
  EIGHT.forEach((department, index) => state.employees.push({ id: `EMP${100 + index}`, name: `Filter Person ${index}`, email: `f${index}@example.test`, role: "Employee", department, status: "Active" }));
  await open(page, state);
  const filter = page.getByLabel("Filter by department");
  expect(await optionTexts(filter)).toEqual(["All departments", ...EIGHT, "Software", "Digital Marketing"]);
  for (const [index, department] of EIGHT.entries()) {
    await filter.selectOption(department);
    await expect(page.getByRole("link", { name: /Filter Person/ })).toHaveCount(1);
    await expect(page.getByRole("link", { name: `Filter Person ${index}` })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ravi Legacy" })).toHaveCount(0);
  }
  await filter.selectOption("Software");
  await expect(page.getByRole("link", { name: "Ravi Legacy" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Filter Person/ })).toHaveCount(0);
});

test("search finds people by department name as well as by name and email", async ({ page }) => {
  const state = fresh();
  state.employees.push({ id: "EMP200", name: "Sana Search", email: "sana@example.test", role: "Employee", department: "SEO", status: "Active" });
  await open(page, state);
  await page.getByPlaceholder("Search by name, email or department...").fill("seo");
  await expect(page.getByRole("link", { name: "Sana Search" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ravi Legacy" })).toHaveCount(0);
  await page.getByPlaceholder("Search by name, email or department...").fill("ravi@");
  await expect(page.getByRole("link", { name: "Ravi Legacy" })).toBeVisible();
});

test("the Edit form offers all eight departments, keeps an existing one, and each can be saved", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await page.getByRole("button", { name: "Edit Ravi Legacy" }).click();
  let dialog = page.getByRole("dialog", { name: "Edit Ravi Legacy" });
  const select = dialog.locator('select[name="department"]');
  await expect(select).toHaveValue("Software", { timeout: 20000 });
  const options = (await optionTexts(select)).filter((text) => !/^Select /.test(text));
  expect(options.slice(0, 8)).toEqual(EIGHT);
  expect(options).toContain("Software");
  expect(new Set(options.map(key)).size).toBe(options.length);

  // Saving without touching the department leaves the existing value exactly as it was.
  await dialog.locator('input[name="name"]').fill("Ravi Legacy");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(state.employees.find((employee) => employee.id === "EMP001").department).toBe("Software");
  expect(state.calls.filter((call) => call.method === "PATCH").at(-1).body.department).toBe("Software");

  for (const department of EIGHT) {
    await page.getByRole("button", { name: "Edit Ravi Legacy" }).click();
    dialog = page.getByRole("dialog", { name: "Edit Ravi Legacy" });
    await expect(dialog.locator('select[name="department"]')).not.toHaveValue("", { timeout: 20000 });
    await dialog.locator('select[name="department"]').selectOption(department);
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(state.employees.find((employee) => employee.id === "EMP001").department).toBe(department);
    await expect(page.getByRole("row", { name: /Ravi Legacy/ })).toContainText(department);
  }
  // The other employee was never touched.
  expect(state.employees.find((employee) => employee.id === "EMP002").department).toBe("Digital Marketing");
  expect(state.errors).toEqual([]);
});

const openImport = async (page, state) => {
  await open(page, state);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  return page.getByRole("dialog", { name: "Import employees" });
};
const csv = (rows) => ["name,email,role,department,status", ...rows.map((row) => row.join(","))].join("\n");
const upload = (page, name, mimeType, buffer) => page.locator('input[type="file"]').setInputFiles({ name, mimeType, buffer });

test("a CSV with every department is accepted, checked on the server and imported", async ({ page }) => {
  const state = fresh();
  const dialog = await openImport(page, state);
  await expect(dialog).toContainText("Department must be one of: Web Development, Admin, Social Media, GHL CRM, Content Writer, SEO, CSR, Commission Calculator");
  // Differences in case are accepted; the server stores the standard spelling.
  const rows = EIGHT.map((department, index) => [`Import Person ${index}`, `import${index}@example.test`, "Employee", index % 2 ? department.toLowerCase() : department, "Active"]);
  await upload(page, "staff.csv", "text/csv", Buffer.from(csv(rows)));
  await expect(page.getByText(/Editable data preview \(8 row/)).toBeVisible();
  await expect(page.getByText(/Department must be one of/).nth(1)).toHaveCount(0);
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByTestId("import-check")).toContainText("Nothing has been saved yet");
  await page.getByRole("button", { name: "Import 8 ready records" }).click();
  await expect.poll(() => state.imports.length).toBe(2);
  expect(state.imports[1].dryRun).toBeUndefined();
  for (const department of EIGHT) expect(state.imports[1].content.toLowerCase()).toContain(department.toLowerCase());
  await expect.poll(() => state.employees.filter((employee) => employee.name.startsWith("Import Person")).map((employee) => employee.department).sort()).toEqual([...EIGHT].sort());
});

test("an unknown department is reported on its row and a duplicate is flagged by the server check", async ({ page }) => {
  const state = fresh();
  const dialog = await openImport(page, state);
  const rows = [
    ["Good One", "good@example.test", "Employee", "SEO", "Active"],
    ["Bad One", "bad@example.test", "Employee", "Marketing Wizards", "Active"],
    ["Repeat One", "good@example.test", "Employee", "CSR", "Active"],
  ];
  await upload(page, "mixed.csv", "text/csv", Buffer.from(csv(rows)));
  const problem = dialog.getByText(/Row 3: Department must be one of/);
  await expect(problem).toBeVisible();
  await expect(problem).toContainText("Commission Calculator");
  // A row with an error stops the import until it is fixed.
  await expect(page.getByRole("button", { name: /^Import \d+ ready record/ })).toHaveCount(0);
  await page.getByLabel("Row 3 department").fill("CSR");
  await expect(dialog.getByText(/Row 3: Department must be one of/)).toHaveCount(0);
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByTestId("import-check")).toContainText("Row 4: duplicate");
  expect(state.employees.some((employee) => employee.email === "bad@example.test")).toBe(false);
});

test("a department that existing employees already use is still accepted in an import", async ({ page }) => {
  const state = fresh();
  const dialog = await openImport(page, state);
  await upload(page, "legacy.csv", "text/csv", Buffer.from(csv([["Legacy Joiner", "lj@example.test", "Employee", "software", "Active"]])));
  await expect(page.getByText(/Editable data preview \(1 row/)).toBeVisible();
  await expect(dialog.getByText(/Department must be one of/)).toHaveCount(1); // only the instructions
});

test("an Excel file with every department is accepted and the Excel template has a department dropdown", async ({ page }) => {
  const state = fresh();
  const dialog = await openImport(page, state);
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download Excel template" }).click();
  const file = await (await download).path();
  const text = fs.readFileSync(file).toString("utf8");
  expect(text).toContain("<dataValidation ");
  const formula = text.match(/<formula1>"([^<]*)"<\/formula1>/)[1];
  expect(formula.split(",")).toEqual(EIGHT);
  // The sample row uses a listed department so the template imports as it is.
  expect(text).toContain("Web Development");

  const headers = ["name", "email", "role", "department", "status"];
  const bytes = buildXlsx(headers, EIGHT.map((department, index) => [`Sheet Person ${index}`, `sheet${index}@example.test`, "Employee", department, "Active"]), "Staff", { raw: true });
  await upload(page, "staff.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", Buffer.from(bytes));
  await expect(page.getByText(/Editable data preview \(8 row/)).toBeVisible();
  await page.getByRole("button", { name: "Check records" }).click();
  await expect(page.getByTestId("import-check")).toContainText("Nothing has been saved yet");
  expect(state.imports[0].dryRun).toBe(true);
  expect(state.imports[0].content).toContain("Commission Calculator");
});

test("on a phone the department filter and Add form fit the screen", async ({ page }) => {
  const state = fresh();
  await open(page, state, { width: 390, height: 844 });
  await expect(page.getByLabel("Filter by department")).toBeVisible();
  await page.getByRole("button", { name: "Add employee" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add employee" });
  await expect(dialog.locator('[name="department"]')).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("an employee whose department differs from a standard one only by capitals is shown correctly and not rewritten", async ({ page }) => {
  const state = fresh();
  state.employees.push(
    { id: "EMP301", name: "Lower Case", email: "lc@example.test", role: "Employee", department: "web development", status: "Active", countryCode: "LK", bankName: "People's Bank", accountHolderName: "Lower Case", accountNumberMasked: "******7890", countryOfEmployment: "Sri Lanka", assignedTeamLead: "Not assigned" },
    { id: "EMP302", name: "Spaced Out", email: "so@example.test", role: "Employee", department: "ghl   CRM", status: "Active", countryCode: "LK", bankName: "People's Bank", accountHolderName: "Spaced Out", accountNumberMasked: "******7890", countryOfEmployment: "Sri Lanka", assignedTeamLead: "Not assigned" },
  );
  await open(page, state);

  // The dropdown shows the standard department, once, and saving without choosing leaves the stored value alone.
  await page.getByRole("button", { name: "Edit Lower Case" }).click();
  let dialog = page.getByRole("dialog", { name: "Edit Lower Case" });
  let select = dialog.locator('select[name="department"]');
  await expect(select).toHaveValue("Web Development", { timeout: 20000 });
  expect((await optionTexts(select)).filter((text) => key(text) === "web development")).toEqual(["Web Development"]);
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(state.calls.filter((call) => call.method === "PATCH").at(-1).body.department).toBe("web development");
  expect(state.employees.find((employee) => employee.id === "EMP301").department).toBe("web development");

  // Extra spaces and capitals in the middle are matched too.
  await page.getByRole("button", { name: "Edit Spaced Out" }).click();
  dialog = page.getByRole("dialog", { name: "Edit Spaced Out" });
  await expect(dialog.locator('select[name="department"]')).toHaveValue("GHL CRM", { timeout: 20000 });
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // Choosing a department stores the standard spelling.
  await page.getByRole("button", { name: "Edit Lower Case" }).click();
  dialog = page.getByRole("dialog", { name: "Edit Lower Case" });
  select = dialog.locator('select[name="department"]');
  await expect(select).toHaveValue("Web Development", { timeout: 20000 });
  await select.selectOption("SEO");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(state.employees.find((employee) => employee.id === "EMP301").department).toBe("SEO");
  // Nobody else changed.
  expect(state.employees.find((employee) => employee.id === "EMP302").department).toBe("ghl   CRM");
  expect(state.errors).toEqual([]);
});
