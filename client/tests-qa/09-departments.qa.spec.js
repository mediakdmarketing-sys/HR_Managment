// Department Management in the real app: real browser, the whole server, Firebase emulators,
// fictional people and jobs only. Covers adding, renaming, duplicate refusal, job moves, who may
// change departments, delete protection, the approved assignment of all 18 jobs, and that the
// existing recruitment screens keep working. Nothing here can reach real data.
import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { test } from "@playwright/test";
import { tc, expect, resetData, signInAs, hrApi, api, tokenFor, watch, addEmployee, employeeBody, API, AUTH_HOST } from "./support.js";

test.beforeAll(async () => { await resetData(); });

const M = "Departments";
const SERVER_DIR = path.resolve(import.meta.dirname, "../../server");
const STARTING = ["Web Development", "Admin", "Social Media", "GHL CRM", "Content Writer", "SEO", "CSR", "Commission Calculator", "Human Resources", "Marketing"];

const JOBS_18 = [
  ["SEO Executive", "SEO"], ["Customer Service & Sales Executive", "CSR"], ["Customer Service & Sales Team Lead", "CSR"], ["Social Media Coordinator", "Social Media"],
  ["Developer & Automation Specialist", "GHL CRM"], ["Full-Stack Web Developer", "Web Development"], ["Frontend Web Developer", "Web Development"],
  ["WordPress Web Developer", "Web Development"], ["WordPress Web Developer - Lead", "Web Development"], ["Web Development -Team Leader", "Web Development"],
  ["Associate Software Engineer", "Web Development"], ["Senior Software Engineer", "Web Development"], ["UI/UX & Web Designer", "Web Development"],
  ["Digital Marketing Manager / Team Lead", "Marketing"], ["HR Executive", "Human Resources"], ["Data Entry & Reporting Executive", "Admin"],
  ["Junior Software Developer", "Web Development"], ["Junior Web Developer – TEST", "Web Development"],
];

const departments = async () => (await hrApi("GET", "/departments")).data;
const byName = async (name) => (await departments()).departments.find((item) => item.name === name);
const makeJob = async (title, department) => {
  const reply = await hrApi("POST", "/recruitment/data/recruitmentJobs", { title, description: `Fictional job: ${title}`, requirements: "Fictional requirements", status: "Open", ...(department ? { department } : {}) });
  expect([201, 200], `job ${title}: ${JSON.stringify(reply.json)}`).toContain(reply.status);
  return reply.data;
};
const jobs = async () => (await hrApi("GET", "/recruitment/data/recruitmentJobs?limit=1000")).data;
const openDepartments = async (page) => {
  await page.goto("/settings/departments");
  await expect(page.getByTestId("department-summary")).toBeVisible({ timeout: 30000 });
};
const runScript = (...flags) => {
  const env = { ...process.env, HRMS_ISOLATED_TEST: "1" }; // the emulator host variables come from the running emulators
  const done = spawnSync(process.execPath, ["--import", "./test/support/isolate.mjs", "--import", "./test/emulator/emulatorEnv.js", "scripts/applyJobDepartments.mjs", ...flags], { cwd: SERVER_DIR, env, encoding: "utf8", timeout: 120000 });
  if (done.status !== 0) throw new Error(`script failed (${done.status}): ${String(done.stderr).slice(-600)}`);
  return JSON.parse(done.stdout.slice(done.stdout.indexOf("{")));
};

tc("DEP-001", { module: M, feature: "View departments", role: "HR (full access)", severity: "High", scenario: "HR sees all departments, including the two new ones, with their job counts",
  pre: "Fresh data; nothing stored yet", steps: "1. Sign in as HR\n2. Open Settings > Departments", data: "-", expected: "10 departments incl. Human Resources and Marketing; no errors; nothing stored just by looking" }, async ({ page, note, shot }) => {
  const seen = watch(page);
  await signInAs(page);
  await openDepartments(page);
  const names = await page.getByTestId("department-name").allTextContents();
  expect(names).toEqual(STARTING);
  expect(await page.getByTestId("department-summary").textContent()).toMatch(/10 departments/);
  expect((await departments()).saved).toBe(false);
  await shot(page, "list");
  note(`Listed ${names.length} departments: ${names.join(", ")}. Console errors ${seen.errors.length}, failed requests ${seen.failed.length}.`);
  expect(seen.failed).toEqual([]);
});

tc("DEP-002", { module: M, feature: "Add department", role: "HR (full access)", severity: "High", scenario: "HR adds a department and gets a clear confirmation",
  pre: "-", steps: "1. Click Add department\n2. Type 'Quality Assurance'\n3. Save", data: "Quality Assurance", expected: "Success message; the department is listed and stored" }, async ({ page, note, shot }) => {
  await signInAs(page);
  await openDepartments(page);
  await page.getByRole("button", { name: "Add department", exact: true }).click();
  await page.getByLabel("Department name").fill("  Quality   Assurance ");
  await page.locator('button[form="department-form"]').click();
  await expect(page.getByTestId("department-notice")).toContainText(/"Quality Assurance" was created/);
  await expect(page.getByTestId("department-name").filter({ hasText: "Quality Assurance" })).toHaveCount(1);
  await shot(page, "added");
  const stored = await byName("Quality Assurance");
  expect(stored).toBeTruthy();
  expect((await departments()).saved).toBe(true);
  note(`Confirmation shown: ${await page.getByTestId("department-notice").textContent()}`);
});

tc("DEP-003", { module: M, feature: "Dropdowns", role: "HR (full access)", severity: "High", scenario: "A new department appears at once in the job form, and a job can be created in it",
  pre: "DEP-002 department exists (created here if not)", steps: "1. Add 'Legal Affairs' by API\n2. Open Recruitment > Jobs > Add job\n3. Open the Department list\n4. Create a job in it", data: "Legal Affairs", expected: "The option is there; the job is saved with that department" }, async ({ page, note, shot }) => {
  if (!(await byName("Legal Affairs"))) await hrApi("POST", "/departments", { name: "Legal Affairs" });
  await signInAs(page);
  await page.goto("/recruitment/jobs");
  await page.getByRole("button", { name: "Add job" }).first().click();
  const select = page.getByLabel("Job department");
  await expect(select.locator("option", { hasText: "Legal Affairs" })).toHaveCount(1, { timeout: 20000 });
  const options = await select.locator("option").allTextContents();
  expect(options).toEqual(expect.arrayContaining(["Legal Affairs", "Human Resources", "Marketing"]));
  await page.getByLabel("Job title").fill("Legal Assistant (QA)");
  await select.selectOption("Legal Affairs");
  await shot(page, "job-form");
  await page.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByText('Job "Legal Assistant (QA)" created')).toBeVisible({ timeout: 20000 });
  const stored = (await jobs()).find((job) => job.title === "Legal Assistant (QA)");
  expect(stored.department).toBe("Legal Affairs");
  note(`Job form listed ${options.length - 1} departments including Legal Affairs; the job was stored with department ${stored.department}.`);
});

tc("DEP-004", { module: M, feature: "Dropdowns", role: "HR (full access)", severity: "Medium", scenario: "A new department is also offered on the employee forms and accepted for a new employee",
  pre: "-", steps: "1. Create 'Field Operations' by API\n2. Read the employee options\n3. Add an employee in it", data: "Field Operations", expected: "Listed in options; employee created with that department" }, async ({ note }) => {
  await hrApi("POST", "/departments", { name: "Field Operations" });
  const optionData = (await hrApi("GET", "/users/options")).data;
  const options = optionData.departments;
  expect(options).toContain("Field Operations");
  expect(optionData.managedDepartments).toEqual(expect.arrayContaining(["Field Operations", "Human Resources", "Marketing"]));
  const employee = await addEmployee(901, { department: "field operations" });
  expect(employee.department).toBe("Field Operations");
  const refused = await hrApi("POST", "/users", { ...employeeBody(902), department: "Nowhere Land" });
  expect(refused.status).toBeGreaterThanOrEqual(400);
  note(`Options include Field Operations; the employee was stored as '${employee.department}'; an unlisted department was refused (${refused.status}).`);
});

tc("DEP-005", { module: M, feature: "Duplicate names", role: "HR (full access)", severity: "High", scenario: "A duplicate department name is refused in the screen and by the server",
  pre: "-", steps: "1. In the screen add 'human resources'\n2. By API add 'Human-Resources', ' SEO ', 'marketing'", data: "-", expected: "Message says it already exists; nothing added; API answers 409" }, async ({ page, note, shot }) => {
  await signInAs(page);
  await openDepartments(page);
  const before = (await departments()).departments.length;
  await page.getByRole("button", { name: "Add department", exact: true }).click();
  await page.getByLabel("Department name").fill("human resources");
  await page.locator('button[form="department-form"]').click();
  await expect(page.getByRole("alert").filter({ hasText: /already exists/ })).toBeVisible();
  await shot(page, "duplicate");
  const codes = [];
  for (const name of ["Human-Resources", " SEO ", "marketing"]) codes.push((await hrApi("POST", "/departments", { name })).status);
  expect(codes).toEqual([409, 409, 409]);
  expect((await departments()).departments.length).toBe(before);
  note(`Screen showed "${(await page.getByRole("alert").first().textContent())?.trim()}"; API answers ${codes.join(", ")}; the list still has ${before} departments.`);
});

tc("DEP-006", { module: M, feature: "Name checks", role: "HR (full access)", severity: "Medium", scenario: "Invalid department names are refused by the screen and by the server",
  pre: "-", steps: "1. Type a one-letter name in the screen\n2. By API send '', '<b>', 70 characters", data: "-", expected: "Plain message in the screen; 400 from the server" }, async ({ page, note }) => {
  await signInAs(page);
  await openDepartments(page);
  await page.getByRole("button", { name: "Add department", exact: true }).click();
  await page.getByLabel("Department name").fill("A");
  await page.locator('button[form="department-form"]').click();
  await expect(page.getByRole("alert").filter({ hasText: /at least 2 characters/ })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  const codes = [];
  for (const name of ["", "<b>", "x".repeat(70)]) codes.push((await hrApi("POST", "/departments", { name })).status);
  expect(codes).toEqual([400, 400, 400]);
  note(`Screen blocked a one-letter name; API answers ${codes.join(", ")}.`);
});

tc("DEP-007", { module: M, feature: "Rename department", role: "HR (full access)", severity: "Critical", scenario: "Renaming a department shows the new name on its jobs and employees and breaks nothing",
  pre: "A department with 2 jobs, 1 employee, 1 candidate application", steps: "1. Create 'Temp Operations' with 2 jobs, an employee and an application\n2. Edit > new name > confirm Rename\n3. Check jobs, employee and application", data: "Temp Operations -> Operations Centre", expected: "Message names what was updated; jobs/employee follow; the application is unchanged" }, async ({ page, note, shot }) => {
  await hrApi("POST", "/departments", { name: "Temp Operations" });
  const jobA = await makeJob("Ops Coordinator (QA)", "Temp Operations");
  await makeJob("Ops Analyst (QA)", "Temp Operations");
  const employee = await addEmployee(903, { department: "Temp Operations" });
  const candidate = (await hrApi("POST", "/recruitment/data/recruitmentCandidates", { name: "Dept Test Candidate", email: "dept.candidate@example.test", source: "Manual" })).data;
  const application = (await hrApi("POST", "/recruitment/data/recruitmentApplications", { candidateId: candidate.id, jobId: jobA.id, status: "Pending", source: "Manual" })).data;
  const applicationBefore = (await hrApi("GET", `/recruitment/data/recruitmentApplications/${application.id}`)).data;

  await signInAs(page);
  await openDepartments(page);
  const row = page.locator("[data-testid^=department-]").filter({ has: page.getByTestId("department-name").filter({ hasText: /^Temp Operations$/ }) }).first();
  await row.getByRole("button", { name: "Edit Temp Operations" }).click();
  await page.getByLabel("Department name").fill("Operations Centre");
  await page.locator('button[form="department-form"]').click();
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await expect(page.getByTestId("department-notice")).toContainText(/"Temp Operations" is now "Operations Centre"\. Updated 2 jobs and 1 employee\./);
  await shot(page, "renamed");

  const all = await jobs();
  expect(all.filter((job) => job.department === "Operations Centre").map((job) => job.title).sort()).toEqual(["Ops Analyst (QA)", "Ops Coordinator (QA)"]);
  expect(all.some((job) => job.department === "Temp Operations")).toBe(false);
  expect((await hrApi("GET", `/users/${employee.id}`)).data.department).toBe("Operations Centre");
  const applicationAfter = (await hrApi("GET", `/recruitment/data/recruitmentApplications/${application.id}`)).data;
  expect(applicationAfter).toEqual(applicationBefore);
  expect((await departments()).unlisted).toEqual([]);
  note("Two jobs and the employee now show Operations Centre; the candidate's application record is identical before and after; no job or employee is left on the old name.");
});

tc("DEP-008", { module: M, feature: "Change a job's department", role: "HR (full access)", severity: "High", scenario: "HR moves a job to another department from the Departments screen and from the job form",
  pre: "A job in 'Field Operations'", steps: "1. Expand Field Operations and pick Marketing for the job, confirm\n2. Open the job in Recruitment > Jobs > Edit and choose Admin, save", data: "-", expected: "Both changes are saved; title and status unchanged" }, async ({ page, note, shot }) => {
  if (!(await byName("Field Operations"))) await hrApi("POST", "/departments", { name: "Field Operations" });
  const job = await makeJob("Site Supervisor (QA)", "Field Operations");
  await signInAs(page);
  await openDepartments(page);
  await page.getByRole("button", { name: "Show jobs in Field Operations" }).click();
  await page.getByLabel("Department for Site Supervisor (QA)").selectOption({ label: "Marketing" });
  await page.getByRole("button", { name: "Move job", exact: true }).click();
  await expect(page.getByTestId("department-notice")).toContainText(/"Site Supervisor \(QA\)" now belongs to Marketing/);
  await shot(page, "job-moved");
  expect((await jobs()).find((item) => item.id === job.id).department).toBe("Marketing");

  await page.goto("/recruitment/jobs");
  await page.getByPlaceholder(/search/i).first().fill("Site Supervisor");
  await page.getByRole("button", { name: /Edit/ }).first().click();
  await page.getByLabel("Job department").selectOption("Admin");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText('Job "Site Supervisor (QA)" saved')).toBeVisible({ timeout: 20000 });
  const after = (await jobs()).find((item) => item.id === job.id);
  expect([after.department, after.title, after.status]).toEqual(["Admin", "Site Supervisor (QA)", "Open"]);
  note("Moved to Marketing in the Departments screen, then to Admin in the job form; title and status unchanged.");
});

tc("DEP-009", { module: M, feature: "Permissions", role: "HR (reports only), HR (employees+reports), none", severity: "Critical", scenario: "Only authorised HR can create, rename, delete or move; others can only look (or are refused)",
  pre: "hugo has [reports], hilda has [employees, reports]; inactive HR; no token", steps: "1. Limited HR opens the screen: no Add/Edit/Delete\n2. Limited HR and unsigned callers try every change by API", data: "-", expected: "403 for limited HR, 401 without a sign-in; nothing changed" }, async ({ page, note, shot }) => {
  const before = await departments();
  const target = before.departments[0];
  await signInAs(page, "hugo@example.test");
  await openDepartments(page);
  await expect(page.getByRole("button", { name: "Add department", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Edit / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Delete / })).toHaveCount(0);
  await expect(page.getByText(/can view departments but not change them/)).toBeVisible();
  await shot(page, "read-only");
  const results = {};
  for (const [who, token] of [["hugo", await tokenFor("hugo@example.test")], ["hilda", await tokenFor("hilda@example.test")], ["nobody", null], ["forged", "not-a-real-token"]]) {
    results[who] = [
      (await api(token, "POST", "/departments", { name: "Hijack One" })).status,
      (await api(token, "PUT", `/departments/${target.id}`, { name: "Hijacked" })).status,
      (await api(token, "DELETE", `/departments/${target.id}`)).status,
      (await api(token, "POST", `/departments/${target.id}/reassign-jobs`, { toDepartmentId: before.departments[1].id })).status,
      (await api(token, "PUT", "/departments/jobs/none", { departmentId: target.id })).status,
    ];
  }
  expect(results.hugo).toEqual([403, 403, 403, 403, 403]);
  expect(results.hilda).toEqual([403, 403, 403, 403, 403]);
  expect(results.nobody).toEqual([401, 401, 401, 401, 401]);
  expect(results.forged).toEqual([401, 401, 401, 401, 401]);
  // They may still read the list (the forms need it).
  expect((await api(await tokenFor("hugo@example.test"), "GET", "/departments")).status).toBe(200);
  expect((await api(null, "GET", "/departments")).status).toBe(401);
  // The Employee and inactive-HR accounts cannot even sign in, so they have no token to use.
  const login = async (email) => {
    const idToken = (await (await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "QA-pass-12345", returnSecureToken: true }) })).json()).idToken;
    return (await fetch(`${API}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idToken }) })).status;
  };
  const signIns = [await login("quin@example.test"), await login("ian@example.test")];
  signIns.forEach((status) => expect(status).toBeGreaterThanOrEqual(400));
  const after = await departments();
  expect(after.departments.map((item) => item.name)).toEqual(before.departments.map((item) => item.name));
  note(`Limited HR sees a read-only screen. API results hugo ${results.hugo}, hilda ${results.hilda}, no sign-in ${results.nobody}, forged token ${results.forged}. Employee and inactive-HR sign-in answers ${signIns.join(", ")}. The list is unchanged.`);
});

tc("DEP-010", { module: M, feature: "Delete protection", role: "HR (full access)", severity: "Critical", scenario: "A department with jobs cannot be deleted until the jobs are moved; then it can",
  pre: "'Archive Unit' with 2 jobs", steps: "1. Delete it in the screen: refused, jobs named\n2. Move all jobs to Admin\n3. Delete again", data: "-", expected: "409 listing jobs; then deleted; jobs now in Admin" }, async ({ page, note, shot }) => {
  await hrApi("POST", "/departments", { name: "Archive Unit" });
  await makeJob("Archivist (QA)", "Archive Unit");
  await makeJob("Records Clerk (QA)", "Archive Unit");
  const unit = await byName("Archive Unit");
  const direct = await hrApi("DELETE", `/departments/${unit.id}`);
  expect(direct.status).toBe(409);
  expect(direct.json.code).toBe("DEPARTMENT_IN_USE");
  expect(direct.json.details.jobs.map((job) => job.title)).toEqual(["Archivist (QA)", "Records Clerk (QA)"]);

  await signInAs(page);
  await openDepartments(page);
  await page.getByRole("button", { name: "Delete Archive Unit" }).click();
  await page.getByRole("button", { name: "Delete department", exact: true }).click();
  await expect(page.getByTestId("department-blocked")).toContainText(/2 jobs are assigned to it \(Archivist \(QA\), Records Clerk \(QA\)\)/);
  await shot(page, "delete-blocked");
  await page.getByLabel("Move all jobs to").selectOption({ label: "Admin" });
  await page.getByRole("button", { name: "Move jobs", exact: true }).click();
  await expect(page.getByTestId("department-notice")).toContainText(/2 jobs moved from Archive Unit to Admin/);
  await page.getByRole("button", { name: "Delete Archive Unit" }).click();
  await page.getByRole("button", { name: "Delete department", exact: true }).click();
  await expect(page.getByTestId("department-notice")).toContainText(/"Archive Unit" was deleted|Department "Archive Unit" was deleted/);
  expect(await byName("Archive Unit")).toBeUndefined();
  const moved = (await jobs()).filter((job) => ["Archivist (QA)", "Records Clerk (QA)"].includes(job.title));
  expect(moved.map((job) => job.department)).toEqual(["Admin", "Admin"]);
  note("First delete refused with both job titles; after moving them to Admin the delete succeeded and both jobs kept their records.");
});

tc("DEP-011", { module: M, feature: "The 18 approved assignments", role: "HR (full access)", severity: "Critical", scenario: "The approved plan sets the right department on all 18 jobs (emulator only) without touching titles, status or applications",
  pre: "18 fictional jobs without a department, 2 applications on the Junior jobs", steps: "1. Dry run of the script\n2. Apply on the emulator\n3. Compare every job, status and application\n4. Look at the Departments screen", data: "The 18 titles and departments approved by HR", expected: "All 18 correct; Junior Software Developer still Open; nothing deleted; applications identical" }, async ({ page, note, shot }) => {
  await resetData();
  for (const [title] of JOBS_18) await makeJob(title);
  const all = await jobs();
  const junior = all.find((job) => job.title === "Junior Software Developer");
  const juniorTest = all.find((job) => job.title === "Junior Web Developer – TEST");
  const candidate = (await hrApi("POST", "/recruitment/data/recruitmentCandidates", { name: "Plan Candidate", email: "plan.candidate@example.test", source: "Manual" })).data;
  for (const job of [junior, juniorTest]) await hrApi("POST", "/recruitment/data/recruitmentApplications", { candidateId: candidate.id, jobId: job.id, status: "Pending", source: "Manual" });
  const applicationsBefore = (await hrApi("GET", "/recruitment/data/recruitmentApplications")).data;
  const before = Object.fromEntries(all.map((job) => [job.id, { title: job.title, status: job.status, description: job.description, requirements: job.requirements }]));

  const dry = runScript();
  // runScript blocks this process; let it notice connections the server closed meanwhile (else ECONNRESET).
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100));
  await settle();
  expect(dry.apply).toBe(false);
  expect(dry.jobs).toHaveLength(18);
  expect(dry.missing).toEqual([]);
  expect((await jobs()).some((job) => job.department)).toBe(false);

  const done = runScript("--apply");
  expect(done.written).toBe(18);
  await settle();
  const after = await jobs();
  expect(after).toHaveLength(18);
  expect(Object.fromEntries(after.map((job) => [job.title, job.department]))).toEqual(Object.fromEntries(JOBS_18));
  for (const job of after) expect({ title: job.title, status: job.status, description: job.description, requirements: job.requirements }).toEqual(before[job.id]);
  expect(after.find((job) => job.title === "Junior Software Developer").status).toBe("Open");
  expect((await hrApi("GET", "/recruitment/data/recruitmentApplications")).data).toEqual(applicationsBefore);
  expect(runScript("--apply").written).toBe(0);
  await settle();
  expect(new Set(after.filter((job) => /WordPress Web Developer - Lead|Team Leader/.test(job.title)).map((job) => job.id)).size).toBe(2);

  await signInAs(page);
  await openDepartments(page);
  for (const name of STARTING) {
    const toggle = page.getByRole("button", { name: `Show jobs in ${name}` });
    if (await toggle.count()) await toggle.click();
  }
  const shown = await page.locator('select[aria-label^="Department for "]').evaluateAll((selects) => selects.map((select) => [select.getAttribute("aria-label").replace("Department for ", ""), select.selectedOptions[0].textContent]));
  expect(Object.fromEntries(shown)).toEqual(Object.fromEntries(JOBS_18));
  expect(await page.getByTestId("department-summary").textContent()).toMatch(/10 departments · 18 jobs$/);
  await shot(page, "all-18", { fullPage: true });
  note(`Dry run changed nothing; apply set ${done.written} departments; all 18 titles show their approved department in the API and the screen; statuses, descriptions and the 2 applications are identical; a second run writes 0.`);
});

tc("DEP-012", { module: M, feature: "Assignments after updates", role: "HR (full access)", severity: "Critical", scenario: "After a department is renamed and another job moved, the other jobs keep their correct departments",
  pre: "DEP-011 data", steps: "1. Rename SEO to Search Engine Optimisation\n2. Compare all 18 jobs", data: "-", expected: "SEO Executive follows the rename; the other 17 are unchanged" }, async ({ note }) => {
  await resetData();
  for (const [title] of JOBS_18) await makeJob(title);
  runScript("--apply");
  const seo = await byName("SEO");
  const renamed = await hrApi("PUT", `/departments/${seo.id}`, { name: "Search Engine Optimisation" });
  expect(renamed.status).toBe(200);
  const expected = Object.fromEntries(JOBS_18.map(([title, department]) => [title, department === "SEO" ? "Search Engine Optimisation" : department]));
  expect(Object.fromEntries((await jobs()).map((job) => [job.title, job.department]))).toEqual(expected);
  const names = (await departments()).departments.map((item) => item.name);
  expect(names).toContain("Search Engine Optimisation");
  expect(names).not.toContain("SEO");
  note("Only the SEO job moved with the rename; the other 17 assignments are as approved; the department list shows the new name in the same place.");
});

tc("DEP-013", { module: M, feature: "Existing recruitment features", role: "HR (full access)", severity: "High", scenario: "Jobs, candidates, applications and other recruitment screens still work with departments in place",
  pre: "DEP-012 data", steps: "1. Open Recruitment pages\n2. Edit a job's text, close and reopen it\n3. Add a candidate and application", data: "-", expected: "No console errors or failed requests; changes saved; the job keeps its department" }, async ({ page, note, shot }) => {
  const seen = watch(page);
  await signInAs(page);
  for (const route of ["/recruitment/dashboard", "/recruitment/jobs", "/recruitment/candidates", "/recruitment/applications", "/employees", "/settings/departments", "/settings/employees"]) {
    await page.goto(route);
    await expect(page.locator("main, body").first()).toContainText(/\S/, { timeout: 20000 });
    await page.waitForTimeout(700);
  }
  const job = (await jobs()).find((item) => item.title === "Frontend Web Developer");
  const edited = await hrApi("PATCH", `/recruitment/data/recruitmentJobs/${job.id}`, { description: "Edited description", status: "Closed" });
  expect(edited.status).toBe(200);
  const reopened = await hrApi("PATCH", `/recruitment/data/recruitmentJobs/${job.id}`, { status: "Open" });
  expect([reopened.data.status, reopened.data.department, reopened.data.title]).toEqual(["Open", "Web Development", "Frontend Web Developer"]);
  const candidate = await hrApi("POST", "/recruitment/data/recruitmentCandidates", { name: "Late Candidate", email: "late.candidate@example.test", source: "Manual" });
  expect(candidate.status).toBe(201);
  const application = await hrApi("POST", "/recruitment/data/recruitmentApplications", { candidateId: candidate.data.id, jobId: job.id, status: "Pending", source: "Manual" });
  expect(application.status).toBe(201);
  const bad = await hrApi("PATCH", `/recruitment/data/recruitmentJobs/${job.id}`, { department: "Not A Department" });
  expect(bad.status).toBe(400);
  await page.goto("/recruitment/jobs");
  await page.getByPlaceholder(/search/i).first().fill("Frontend");
  await expect(page.getByText("Frontend Web Developer").first()).toBeVisible();
  await shot(page, "jobs-page");
  note(`Opened 7 pages; console errors ${seen.errors.length}, failed requests ${seen.failed.length}. Job edit/close/reopen kept department ${reopened.data.department}; candidate and application created; an unlisted department was refused (${bad.status}).`);
  expect(seen.failed).toEqual([]);
  expect(seen.pageErrors).toEqual([]);
});

for (const [name, size] of [["Mobile", { width: 390, height: 844 }], ["Tablet", { width: 820, height: 1180 }]]) {
  tc(`DEP-RESP-${name}`, { module: M, feature: "Layout", role: "HR (full access)", severity: "Low", scenario: `The Departments screen fits a ${name.toLowerCase()} screen without sideways scrolling`,
    pre: "-", steps: `1. Open Settings > Departments at ${size.width}x${size.height}\n2. Expand a department and open Add department`, data: "-", expected: "No horizontal scroll; the dialog is reachable" }, async ({ page, note, shot }) => {
    await page.setViewportSize(size);
    await signInAs(page);
    await openDepartments(page);
    await page.getByRole("button", { name: /^Show jobs in Web Development$/ }).click();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await shot(page, `layout-${name.toLowerCase()}`);
    await page.getByRole("button", { name: "Add department", exact: true }).click();
    await expect(page.getByLabel("Department name")).toBeVisible();
    await shot(page, `dialog-${name.toLowerCase()}`);
    note(`Horizontal overflow ${overflow}px at ${size.width}px wide.`);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}
