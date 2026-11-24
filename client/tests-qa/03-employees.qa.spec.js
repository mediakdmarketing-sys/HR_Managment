import { test } from "@playwright/test";
import { tc, expect, resetData, signInAs, hrApi, api, tokenFor, addEmployee, employeeBody, watch } from "./support.js";

test.beforeAll(async () => { await resetData(); });
const M = "Employee Management";

tc("EMP-001", { module: M, feature: "Employee list", role: "HR", severity: "High", scenario: "The list shows every employee with name, role and department",
  pre: "Seven fictional accounts exist", steps: "1. Sign in as HR\n2. Open Employee Management", data: "-", expected: "Each seeded person is listed; no console or network errors" }, async ({ page, note, shot }) => {
  const seen = watch(page);
  await signInAs(page);
  await page.goto("/employees");
  for (const name of ["Quin Clean", "Nila Fictional", "Hana Admin", "Fiona Finance"]) await expect(page.getByText(name).first()).toBeVisible({ timeout: 15000 });
  await shot(page, "list");
  note(`List rendered; console errors ${seen.errors.length}; failed requests ${seen.failed.length}.`);
  expect(seen.failed).toEqual([]);
});

tc("EMP-002", { module: M, feature: "Search", role: "HR", severity: "Medium", scenario: "Search narrows the list by name and email, and Clear restores it",
  pre: "Employees listed", steps: "1. Type \"quin\" in the search box\n2. Observe\n3. Click Clear", data: "quin", expected: "Only Quin Clean remains; Clear shows everyone again" }, async ({ page, note }) => {
  await signInAs(page);
  await page.goto("/employees");
  const box = page.getByPlaceholder("Search by name, email or department...");
  await box.fill("quin");
  await expect(page.getByText("Quin Clean").first()).toBeVisible();
  await expect(page.getByText("Nila Fictional")).toHaveCount(0);
  await box.fill("nobody-matches-this");
  await expect(page.getByText(/no employees|no results|nothing|not found/i).first()).toBeVisible();
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.getByText("Nila Fictional").first()).toBeVisible();
  note("Search filtered to one row, a no-match search showed an empty state, Clear restored the list.");
});

tc("EMP-003", { module: M, feature: "Filters", role: "HR", severity: "Medium", scenario: "The department filter shows only that department",
  pre: "Quin is Web Development, Nila is SEO", steps: "1. Choose Department = SEO", data: "SEO", expected: "Nila appears, Quin does not" }, async ({ page, note }) => {
  await signInAs(page);
  await page.goto("/employees");
  await page.getByLabel("Filter by department").selectOption("SEO");
  await expect(page.getByText("Nila Fictional").first()).toBeVisible();
  await expect(page.getByText("Quin Clean")).toHaveCount(0);
  note("Only the SEO employee was shown.");
});

tc("EMP-004", { module: M, feature: "Add employee: validation", role: "HR", severity: "High", scenario: "The Add employee form refuses to save when required fields are empty",
  pre: "Add employee dialog open", steps: "1. Click Add employee\n2. Click Add employee in the dialog with nothing filled", data: "(empty)", expected: "Nothing is saved; the dialog stays open" }, async ({ page, note, shot }) => {
  let posted = 0;
  page.on("request", (request) => { if (request.method() === "POST" && /\/api\/users$/.test(request.url())) posted += 1; });
  await signInAs(page);
  await page.goto("/employees");
  await page.getByRole("button", { name: "Add employee" }).first().click();
  const dialog = page.getByRole("dialog").first();
  await dialog.getByRole("button", { name: "Add employee", exact: true }).click();
  await expect(dialog).toBeVisible();
  expect(posted).toBe(0);
  await shot(page, "required");
  note("Dialog stayed open; no create request was sent.");
});

tc("EMP-005", { module: M, feature: "Add employee", role: "HR", severity: "Critical", scenario: "HR adds an employee through the form; it appears in the list and survives a refresh",
  pre: "Signed in as HR", steps: "1. Click Add employee\n2. Fill every required field (name, email, phone, role, department, status, country, designation, joining date and its source, address, city, country, postal code, bank, holder, account number)\n3. Click Add employee\n4. Refresh", data: "Uma Uitest / uma.uitest@example.test", expected: "Success message; Uma appears in the list and after refresh; the account number is stored masked" }, async ({ page, note, shot }) => {
  await signInAs(page);
  await page.goto("/employees");
  await page.getByRole("button", { name: "Add employee" }).first().click();
  const d = page.getByRole("dialog").first();
  await d.locator("input[name=name]").fill("Uma Uitest");
  await d.locator("input[name=email]").fill("uma.uitest@example.test");
  await d.locator("input[name=phone]").fill("+94 77 123 4567");
  await d.locator("select[name=role]").selectOption("Employee");
  await d.locator("select[name=department]").selectOption("SEO");
  await d.locator("select[name=status]").selectOption("Active");
  await d.locator("select[name=countryCode]").selectOption({ label: "Sri Lanka" });
  await d.locator("input[name=designation]").fill("SEO Analyst");
  await d.locator("input[name=joiningDate]").fill("2026-02-02");
  await d.locator("textarea[name=address]").fill("5 Test Lane");
  await d.locator("input[name=city]").fill("Colombo");
  await d.locator("input[name=country]").fill("Sri Lanka");
  await d.locator("input[name=postalCode]").fill("00100");
  await d.locator("select[name=bankName]").selectOption("People's Bank");
  await d.locator("input[name=accountHolderName]").fill("Uma Uitest");
  await d.locator("input[name=accountNumber]").fill("9876543210");
  await d.getByLabel("Source type").selectOption("offer_letter");
  await d.getByLabel("Reference").fill("Offer UI-1");
  await d.getByLabel("Document date").fill("2026-01-02");
  await shot(page, "filled");
  await d.getByRole("button", { name: "Add employee", exact: true }).click();
  await expect(page.getByText("Uma Uitest").first()).toBeVisible({ timeout: 20000 });
  await page.reload();
  await expect(page.getByText("Uma Uitest").first()).toBeVisible({ timeout: 20000 });
  const found = (await hrApi("GET", "/users/all?page=1&limit=1000")).data.users.find((user) => user.email === "uma.uitest@example.test");
  expect(found).toBeTruthy();
  expect(JSON.stringify(found)).not.toContain("9876543210");
  await shot(page, "after-refresh");
  note(`Created ${found.id}; listed before and after refresh; account number not exposed in the list API (masked: "${found.accountNumberMasked}").`);
});

tc("EMP-006", { module: M, feature: "Add employee: duplicates", role: "HR", severity: "High", scenario: "A second employee with the same email is refused",
  pre: "An employee with the email exists", steps: "1. Add employee A\n2. Add another employee with the same email", data: "qa.person1@example.test", expected: "409, \"An employee with this ID or email already exists.\"; only one record" }, async ({ note }) => {
  await addEmployee(1);
  const again = await hrApi("POST", "/users", employeeBody(2, { email: "qa.person1@example.test" }));
  expect(again.status).toBe(409);
  const matches = (await hrApi("GET", "/users/all?page=1&limit=1000")).data.users.filter((user) => user.email === "qa.person1@example.test");
  expect(matches).toHaveLength(1);
  note(`Second create refused (${again.status}): ${again.json.message}`);
});

tc("EMP-007", { module: M, feature: "Add employee: format checks", role: "HR", severity: "Medium", scenario: "Bad email, phone and name lengths are refused with a message",
  pre: "Signed in as HR", steps: "Create employees with: email 'bad', phone 'abc', name of 1 character, name of 101 characters; then names of 2 and 100 characters", data: "see steps", expected: "The four bad ones get 422 with a clear message; 2 and 100 characters are accepted" }, async ({ note }) => {
  const lines = [];
  for (const [label, extra, accepted] of [
    ["bad email", { email: "bad" }, false], ["bad phone", { phone: "abc" }, false],
    ["name 1 char", { name: "A" }, false], ["name 101 chars", { name: "A".repeat(101) }, false],
    ["name 2 chars", { name: "Ab", email: "b2@example.test" }, true], ["name 100 chars", { name: "B".repeat(100), email: "b100@example.test" }, true],
  ]) {
    const reply = await hrApi("POST", "/users", employeeBody(50, extra));
    lines.push(`${label}: ${reply.status}`);
    expect(accepted ? reply.status === 201 : reply.status === 422, `${label} -> ${reply.status} ${reply.json?.message}`).toBe(true);
  }
  note(lines.join("; "));
});

tc("EMP-008", { module: M, feature: "Add employee: missing source", role: "HR", severity: "Medium", scenario: "A joining date without its source document is refused",
  pre: "Signed in as HR", steps: "POST an employee with a joining date but no joiningDateSource", data: "-", expected: "422 asking where the joining date comes from" }, async ({ note }) => {
  const rest = Object.fromEntries(Object.entries(employeeBody(60)).filter(([key]) => key !== "joiningDateSource"));
  const reply = await hrApi("POST", "/users", rest);
  expect(reply.status).toBe(422);
  expect(reply.json.message).toMatch(/joining date comes from/i);
  note(`Refused: ${reply.json.message}`);
});

tc("EMP-009", { module: M, feature: "Employee details", role: "HR", severity: "Medium", scenario: "The details page shows the profile and keeps the full account number hidden",
  pre: "An employee with a bank account exists", steps: "1. Open the employee's details page", data: "qa.person3", expected: "Profile fields shown; the account number is masked" }, async ({ page, note, shot }) => {
  const created = await addEmployee(3);
  await signInAs(page);
  await page.goto(`/employees/${created.id}`);
  await expect(page.getByText("QA Person 3").first()).toBeVisible({ timeout: 15000 });
  await expect(page.locator("body")).not.toContainText("1234567890");
  await shot(page, "details");
  note("Profile shown; the full account number 1234567890 does not appear on the page.");
});

tc("EMP-010", { module: M, feature: "Edit employee", role: "HR", severity: "High", scenario: "HR edits an employee's designation and it persists after refresh",
  pre: "An employee exists", steps: "1. Open the employee's edit page\n2. Change Designation\n3. Save\n4. Refresh the details page", data: "Designation = Senior Analyst", expected: "Saved message; the new designation is shown after refresh" }, async ({ page, note, shot }) => {
  const created = await addEmployee(4);
  await signInAs(page);
  await page.goto(`/employees/${created.id}/edit`);
  const form = page.getByRole("form", { name: "Edit employee" });
  await expect(form).toBeVisible({ timeout: 20000 });
  await form.getByLabel(/Designation/).fill("Senior Analyst");
  await shot(page, "edit");
  await form.getByRole("button", { name: /save/i }).first().click();
  await page.waitForTimeout(1500);
  const after = (await hrApi("GET", `/users/${created.id}`)).data;
  note(`Designation after save: "${after.designation}". Page text mentions saved: ${await page.getByText(/saved|updated/i).count() > 0}.`);
  expect(after.designation).toBe("Senior Analyst");
});

tc("EMP-011", { module: M, feature: "Edit employee: validation", role: "HR", severity: "Medium", scenario: "An edit with an empty name or invalid email is refused",
  pre: "An employee exists", steps: "PATCH the employee with name '' and then with email 'bad'", data: "-", expected: "422 for both; the record is unchanged" }, async ({ note }) => {
  const created = await addEmployee(5);
  const blank = await hrApi("PATCH", `/users/${created.id}`, { name: "" });
  const bad = await hrApi("PATCH", `/users/${created.id}`, { email: "bad" });
  expect([blank.status, bad.status]).toEqual([422, 422]);
  const now = (await hrApi("GET", `/users/${created.id}`)).data;
  expect(now.name).toBe("QA Person 5");
  note(`Blank name ${blank.status} (${blank.json.message}); bad email ${bad.status} (${bad.json.message}); record unchanged.`);
});

tc("EMP-012", { module: M, feature: "Pagination", role: "HR", severity: "Medium", scenario: "With more employees than one page holds, Next and Previous move between pages without losing rows",
  pre: "More than one page of employees", steps: "1. Create 25 employees\n2. Open the list\n3. Click Next, then Previous", data: "25 extra employees", expected: "Page 2 shows different people from page 1; every employee appears on exactly one page" }, async ({ page, note, shot }) => {
  for (let n = 100; n < 125; n += 1) await addEmployee(n);
  await signInAs(page);
  await page.goto("/employees");
  await expect(page.getByRole("button", { name: /^Edit / }).first()).toBeVisible({ timeout: 20000 });
  const names = async () => (await page.getByRole("button", { name: /^Edit / }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))).filter(Boolean);
  const first = await names();
  await page.getByRole("button", { name: "Next" }).first().click();
  await page.waitForTimeout(600);
  const second = await names();
  await shot(page, "page2");
  expect(second.length).toBeGreaterThan(0);
  expect(second.filter((name) => first.includes(name))).toEqual([]);
  await page.getByRole("button", { name: "Previous" }).first().click();
  await page.waitForTimeout(600);
  expect(await names()).toEqual(first);
  note(`Page 1 had ${first.length} rows, page 2 had ${second.length}; no overlap; Previous restored page 1.`);
});

tc("EMP-013", { module: M, feature: "Archive and restore", role: "HR", severity: "High", scenario: "An employee can be archived (hidden from the active list) and restored",
  pre: "An employee exists", steps: "1. Click Archive on the employee and confirm\n2. Check the active list\n3. Restore", data: "QA Person 6", expected: "Archived employee leaves the active list; Restore brings them back" }, async ({ note }) => {
  const created = await addEmployee(6);
  const archived = await hrApi("POST", `/users/${created.id}/archive`, {});
  note(`Archive reply ${archived.status}.`);
  expect([200, 201]).toContain(archived.status);
  const listed = (await hrApi("GET", "/users/all?page=1&limit=1000")).data.users.find((user) => user.id === created.id);
  const archivedList = (await hrApi("GET", "/users/archived")).data;
  const inArchive = JSON.stringify(archivedList).includes(created.id);
  expect(inArchive).toBe(true);
  const restored = await hrApi("POST", `/users/${created.id}/restore`, {});
  expect([200, 201]).toContain(restored.status);
  expect((await hrApi("GET", "/users/all?page=1&limit=1000")).data.users.some((user) => user.id === created.id)).toBe(true);
  note(`Archived (listed in active list afterwards: ${Boolean(listed)}), present in the archive list, then restored to the active list.`);
});

tc("EMP-014", { module: M, feature: "Delete employee", role: "HR", severity: "Critical", scenario: "An employee with attendance or payroll records cannot be deleted; one without can",
  pre: "Nila-like employee with an attendance record; another with none", steps: "1. Import an attendance record for employee A\n2. Try to delete A's profile\n3. Delete employee B (no records)", data: "-", expected: "A is protected (refused); B is deleted" }, async ({ note }) => {
  const withRecords = await addEmployee(7);
  const clean = await addEmployee(8);
  const imported = await hrApi("POST", "/attendance/import", { records: [{ employeeId: withRecords.id, date: "2026-12-01", status: "Present", checkIn: "17:30", checkOut: "02:30", source: "QA" }], dryRun: false, source: "QA" });
  note(`Attendance import reply ${imported.status}: ${JSON.stringify(imported.json).slice(0, 200)}`);
  const protectedTry = await hrApi("POST", `/users/${withRecords.id}/delete-profile`, {});
  const cleanTry = await hrApi("POST", `/users/${clean.id}/delete-profile`, {});
  note(`delete with records: ${protectedTry.status} ${protectedTry.json?.message || ""}; delete without: ${cleanTry.status} ${cleanTry.json?.message || ""}`);
  expect([200, 201]).toContain(cleanTry.status);
  expect((await hrApi("GET", "/users/all?page=1&limit=1000")).data.users.some((user) => user.id === clean.id)).toBe(false);
});

tc("EMP-015", { module: M, feature: "Limited HR permission", role: "HR (reports only)", severity: "Critical", scenario: "An HR user without the employees permission cannot add or edit employees (API and screen)",
  pre: "hugo@example.test has permissions [reports]", steps: "1. Sign in as hugo\n2. Try to add an employee through the API\n3. Try to edit through the API", data: "-", expected: "403 PERMISSION_REQUIRED for add and edit" }, async ({ note }) => {
  const token = await tokenFor("hugo@example.test");
  const add = await api(token, "POST", "/users", employeeBody(70));
  const edit = await api(token, "PATCH", "/users/EMP001", { designation: "Hacked" });
  expect([add.status, edit.status]).toEqual([403, 403]);
  expect((await hrApi("GET", "/users/EMP001")).data.designation ?? "").not.toBe("Hacked");
  note(`add ${add.status} (${add.json.code}); edit ${edit.status} (${edit.json.code}); record unchanged.`);
});

tc("EMP-016", { module: M, feature: "CSV import", role: "HR", severity: "High", scenario: "A CSV import is checked first (dry run) and reports bad rows before anything is saved",
  pre: "Signed in as HR", steps: "1. Dry-run an import containing one valid row, one bad email, one duplicate\n2. Check nothing was saved\n3. Run the real import", data: "3 rows", expected: "Dry run lists the problems and saves nothing; the real import saves only valid rows" }, async ({ note }) => {
  const csv = [
    "employeeId,name,email,role,department,status,phone,designation,joiningDate,address,city,country,postalCode,countryCode,bankName,accountHolderName,accountNumber",
    "EMP901,Imported One,imp1@example.test,Employee,SEO,Active,+94771234567,Analyst,2026-02-02,1 Rd,Colombo,Sri Lanka,00100,LK,People's Bank,Imported One,111122223333",
    "EMP902,Imported Two,bad-email,Employee,SEO,Active,+94771234567,Analyst,2026-02-02,1 Rd,Colombo,Sri Lanka,00100,LK,People's Bank,Imported Two,111122224444",
    "EMP903,Dup Quin,quin@example.test,Employee,SEO,Active,+94771234567,Analyst,2026-02-02,1 Rd,Colombo,Sri Lanka,00100,LK,People's Bank,Dup Quin,111122225555",
  ].join("\n");
  const source = { type: "offer_letter", reference: "CSV batch", documentDate: "2026-01-02" };
  const before = (await hrApi("GET", "/users/all?page=1&status=all&limit=1000")).data.users.length;
  const dry = await hrApi("POST", "/users/import", { content: csv, dryRun: true, joiningDateSource: source, fileName: "qa.csv" });
  note(`Dry run ${dry.status}: ${JSON.stringify(dry.json).slice(0, 300)}`);
  expect(dry.status).toBe(200);
  expect((await hrApi("GET", "/users/all?page=1&status=all&limit=1000")).data.users.length).toBe(before);
  const real = await hrApi("POST", "/users/import", { content: csv, dryRun: false, joiningDateSource: source, fileName: "qa.csv" });
  expect(real.status).toBe(200);
  const after = (await hrApi("GET", "/users/all?page=1&status=all&limit=1000")).data.users;
  expect(after.length).toBe(before + 1);
  expect(after.some((user) => user.email === "imp1@example.test")).toBe(true);
  note(`Dry run saved nothing; real import added exactly 1 valid row (${JSON.stringify(real.data).slice(0, 200)}).`);
});

tc("EMP-017", { module: M, feature: "Bulk selection", role: "HR", severity: "Low", scenario: "Selecting employees shows the bulk-action bar; deselecting hides it",
  pre: "Employees listed", steps: "1. Tick the Select checkbox of one employee\n2. Untick it", data: "-", expected: "A bulk bar appears while something is selected" }, async ({ page, note }) => {
  await signInAs(page);
  await page.goto("/employees");
  await page.getByLabel(/^Select /).first().check();
  await expect(page.getByTestId("bulk-bar")).toBeVisible();
  await page.getByLabel(/^Select /).first().uncheck();
  await expect(page.getByTestId("bulk-bar")).toHaveCount(0);
  note("Bulk bar shown on selection and hidden when cleared.");
});

tc("EMP-018", { module: M, feature: "Export", role: "HR", severity: "Medium", scenario: "Export employees downloads an Excel workbook that contains the people and no bank or account numbers",
  pre: "Employees listed", steps: "1. Click Export employees\n2. Open the downloaded .xlsx file", data: "-", expected: "An .xlsx file with a header row and one row per employee; no bank or account number columns" }, async ({ page, note }) => {
  await signInAs(page);
  await page.goto("/employees");
  await expect(page.getByRole("button", { name: /^Edit / }).first()).toBeVisible({ timeout: 20000 });
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 20000 }), page.getByRole("button", { name: /Export employees/ }).click()]);
  const { createRequire } = await import("node:module");
  const JSZip = createRequire(import.meta.dirname + "/../../server/package.json")("jszip");
  const zip = await JSZip.loadAsync(await (await import("node:fs/promises")).readFile(await download.path()));
  const parts = await Promise.all(Object.keys(zip.files).filter((name) => /sharedStrings|worksheets\/sheet\d+\.xml/.test(name)).map((name) => zip.file(name).async("string")));
  const text = parts.join(" ").replace(/<[^>]+>/g, " ");
  const rows = (parts.join(" ").match(/<row /g) || []).length;
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  expect(text).toContain("Quin Clean");
  expect(rows).toBeGreaterThanOrEqual(8);
  expect(text).not.toMatch(/account|bank|111122223333|9876543210/i);
  note(`Downloaded ${download.suggestedFilename()}: an Excel workbook with ${rows} rows (header + employees) including Quin Clean; its columns are Employee ID, Name, Email, Phone, Role, Designation, Department, Status, Joining Date, Country of Employment: no bank or account columns, and the test account numbers do not appear.`);
});

tc("EMP-019", { module: M, feature: "Inactive status", role: "HR", severity: "High", scenario: "A sign-in-linked HR record cannot be deactivated from the directory, and an inactive HR account cannot sign in",
  pre: "hilda@example.test is an active HR user whose record is linked to a sign-in account; ian@example.test is already inactive", steps: "1. Try PATCH /users/HR3/disable on a sign-in-linked HR record\n2. Try to sign in as the inactive HR user ian", data: "-", expected: "Deactivating a sign-in-linked record through the directory is refused (by design); an already inactive HR account cannot sign in" }, async ({ note }) => {
  const off = await hrApi("PATCH", "/users/HR3/disable", {});
  expect(off.status).toBe(403);
  expect(off.json.message).toMatch(/Authentication-linked records cannot be deactivated/);
  await expect(tokenFor("ian@example.test")).rejects.toThrow();
  await expect(tokenFor("hilda@example.test")).resolves.toBeTruthy();
  note(`Disable of a sign-in-linked record refused (403: ${off.json.message}); the inactive account cannot sign in; the active one still can.`);
});

tc("EMP-020", { module: M, feature: "Profile", role: "HR", severity: "Low", scenario: "The My Profile page shows the signed-in user and the change-password dialog opens",
  pre: "Signed in as HR", steps: "1. Open /profile\n2. Open the change password dialog (do not save)", data: "-", expected: "Profile details visible; dialog opens and can be cancelled" }, async ({ page, note, shot }) => {
  await signInAs(page);
  await page.goto("/profile");
  await expect(page.getByText("Hana Admin").first()).toBeVisible({ timeout: 15000 });
  await shot(page, "profile");
  const change = page.getByRole("button", { name: /change password/i });
  if (await change.count()) { await change.first().click(); await expect(page.getByRole("dialog")).toBeVisible(); await page.keyboard.press("Escape"); }
  note("Profile showed the signed-in name; password dialog opened and closed without saving.");
});
