// Department management: the managed list, duplicate and name checks, renaming with every record
// following, deleting only when nothing uses the department, job assignments, the server-side check
// on a job's department, and the approved plan for the 18 jobs. In-memory Firestore, fictional data.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";
import { createDepartmentService, readDepartmentNames, resolveJobDepartment } from "../services/departmentService.js";
import { createRecruitmentFirestoreService } from "../services/recruitmentService.js";
import { createAssessmentService } from "../services/assessmentService.js";
import { createAcknowledgementQuestions, departmentDocId } from "../services/acknowledgementQuestions.js";
import { JOB_DEPARTMENT_PLAN, matchJobsToPlan } from "../services/jobDepartmentPlan.js";
import { applyJobDepartments } from "../scripts/applyJobDepartments.mjs";
import { DEPARTMENTS, departmentKey, departmentNameProblem, departmentOptions, canonicalDepartment } from "../utils/departments.js";
import { validateEmployeeInput, validateEmployeeUpdate } from "../utils/employeeDirectory.js";

const HR = { name: "Hana Admin", email: "hana@example.test" };
const STARTING = ["Web Development", "Admin", "Social Media", "GHL CRM", "Content Writer", "SEO", "CSR", "Commission Calculator", "Human Resources", "Marketing"];
const stamp = "2026-12-01T00:00:00.000Z";

let database;
let service;

const job = (title, department, status = "Open") => ({ title, normalizedTitle: title.toLowerCase(), department, status, createdAt: stamp });
const employee = (name, department) => ({ name, email: `${name.split(" ")[0].toLowerCase()}@example.test`, role: "Employee", status: "Active", department });
const idOf = async (name) => (await service.overview()).departments.find((row) => row.name === name).id;

beforeEach(() => {
  database = createFakeFirestore({
    recruitmentJobs: {
      j1: job("SEO Executive", "SEO"),
      j2: job("Local SEO Analyst", "seo"),
      j3: job("Web Developer", "Web Development"),
      j4: job("Receptionist", ""),
    },
    employees: { E1: employee("Ana Fictional", "SEO"), E2: employee("Ben Placeholder", "Admin") },
    recruitmentCandidates: { c1: { name: "Test Candidate", email: "c1@example.test" } },
    recruitmentApplications: { a1: { candidateId: "c1", jobId: "j1", status: "Pending", department: "SEO", appliedAt: stamp } },
  });
  service = createDepartmentService({ database });
});

test("the starting list has the eight existing departments plus Human Resources and Marketing", async () => {
  assert.deepEqual([...DEPARTMENTS], STARTING);
  const overview = await service.overview();
  assert.deepEqual(overview.departments.map((row) => row.name), STARTING);
  assert.equal(overview.saved, false, "viewing the list writes nothing");
  assert.deepEqual(database.dump("departments"), {});
  assert.deepEqual(await readDepartmentNames(database), STARTING);
});

test("the overview counts jobs and employees per department, whatever their capitals, and lists unassigned jobs", async () => {
  const seo = (await service.overview()).departments.find((row) => row.name === "SEO");
  assert.equal(seo.jobCount, 2);
  assert.deepEqual(seo.jobs.map((item) => item.title), ["Local SEO Analyst", "SEO Executive"]);
  assert.equal(seo.employeeCount, 1);
  const overview = await service.overview();
  assert.deepEqual(overview.unassignedJobs.map((item) => item.title), ["Receptionist"]);
  assert.equal(overview.totalJobs, 4);
});

test("HR can add a department: it is confirmed, stored with the rest of the list, and listed straight away", async () => {
  const result = await service.create({ name: "  Quality   Assurance " }, HR);
  assert.equal(result.department.name, "Quality Assurance");
  assert.match(result.message, /Quality Assurance.*created/);
  const names = (await service.overview()).departments.map((row) => row.name);
  assert.deepEqual(names, [...STARTING, "Quality Assurance"]);
  assert.equal(Object.keys(database.dump("departments")).length, 11, "the starting list was stored with it");
  assert.deepEqual(await service.names(), [...STARTING, "Quality Assurance"]);
  assert.equal((await service.overview()).saved, true);
  const log = Object.values(database.dump("departmentAuditLog"));
  assert.deepEqual(log.map((entry) => [entry.action, entry.to, entry.by]), [["created", "Quality Assurance", "Hana Admin"]]);
});

test("a duplicate name is refused whatever its capitals, spacing or punctuation", async () => {
  for (const name of ["seo", " SEO ", "Web   development", "web-development", "G.H.L. CRM", "human resources", "HUMAN  RESOURCES"]) {
    await assert.rejects(service.create({ name }, HR), { code: "DUPLICATE_RECORD" }, name);
  }
  await service.create({ name: "Legal" }, HR);
  await assert.rejects(service.create({ name: "legal" }, HR), { code: "DUPLICATE_RECORD" });
  assert.equal((await service.overview()).departments.length, 11);
});

test("a department name must be real text of a sensible length", async () => {
  for (const name of ["", "   ", "A", "x".repeat(61), "<script>", "{{name}}", "-Admin", "Dept\u0000"]) {
    await assert.rejects(service.create({ name }, HR), { code: "INVALID_PAYLOAD" }, JSON.stringify(name));
  }
  assert.equal(departmentNameProblem("R&D (Labs)"), "");
  assert.equal(departmentNameProblem("Customer-Care / Support"), "");
  assert.equal((await service.overview()).saved, false, "nothing was stored for the refused names");
});

test("renaming a department carries the new name to its jobs and employees, and leaves applications and other departments alone", async () => {
  const applicationsBefore = database.dump("recruitmentApplications");
  const candidatesBefore = database.dump("recruitmentCandidates");
  const seoId = await idOf("SEO");
  const result = await service.rename(seoId, { name: "Search Engine Optimisation" }, HR);
  assert.equal(result.changed, true);
  assert.deepEqual(result.counts, { jobs: 2, employees: 1, questionnaires: 0, questionSets: 0 });
  assert.match(result.message, /"SEO" is now "Search Engine Optimisation"\. Updated 2 jobs and 1 employee\./);
  const jobs = database.dump("recruitmentJobs");
  assert.deepEqual([jobs.j1.department, jobs.j2.department, jobs.j3.department, jobs.j4.department], ["Search Engine Optimisation", "Search Engine Optimisation", "Web Development", ""]);
  assert.equal(jobs.j1.title, "SEO Executive");
  assert.equal(jobs.j1.status, "Open");
  const employees = database.dump("employees");
  assert.deepEqual([employees.E1.department, employees.E2.department], ["Search Engine Optimisation", "Admin"]);
  assert.deepEqual(database.dump("recruitmentApplications"), applicationsBefore, "candidate applications are preserved");
  assert.deepEqual(database.dump("recruitmentCandidates"), candidatesBefore);
  const names = await service.names();
  assert.equal(names[5], "Search Engine Optimisation", "it keeps its place in the list");
  assert.equal(names.includes("SEO"), false);
  assert.equal((await service.overview()).unlisted.length, 0, "no job or employee is left on a name that is not listed");
});

test("renaming to another department's name is refused, and changing only the capitals is allowed", async () => {
  const seoId = await idOf("SEO");
  await assert.rejects(service.rename(seoId, { name: "admin" }, HR), { code: "DUPLICATE_RECORD" });
  await assert.rejects(service.rename(seoId, { name: "A" }, HR), { code: "INVALID_PAYLOAD" });
  await assert.rejects(service.rename("missing", { name: "Anything" }, HR), { code: "NOT_FOUND" });
  const same = await service.rename(seoId, { name: "SEO" }, HR);
  assert.equal(same.changed, false);
  assert.match(same.message, /Nothing was changed/);
  const spelt = await service.rename(await idOf("CSR"), { name: "Csr" }, HR);
  assert.equal(spelt.changed, true);
  assert.equal(database.dump("recruitmentJobs").j1.department, "SEO");
});

test("renaming moves a published questionnaire's claim and the acknowledgement question set with the department", async () => {
  const assessments = createAssessmentService({ database });
  const saved = await assessments.saveQuestionnaire(null, {
    name: "SEO test", department: "SEO", position: "SEO Executive", instructions: "Answer every question.", timeLimitMinutes: 30, maxAttempts: 1,
    passRule: { type: "percentage", value: 50 },
    questions: [{ id: "q1", type: "single", text: "Pick one", marks: 1, options: [{ id: "a", text: "A" }, { id: "b", text: "B" }], correct: ["a"] }],
  }, HR);
  await assessments.publishQuestionnaire(saved.id, HR);
  const questions = createAcknowledgementQuestions({ database, bucket: null });
  await questions.saveSet({ department: "SEO", ready: true, questions: [{ text: "What is your notice period?" }] }, HR);
  assert.ok(database.dump("recruitmentSettings")[departmentDocId("SEO")]);

  const result = await service.rename(await idOf("SEO"), { name: "Search" }, HR);
  assert.equal(result.counts.questionnaires, 1);
  assert.equal(result.counts.questionSets, 1);
  assert.equal((await assessments.getQuestionnaire(saved.id)).department, "Search");
  // The questionnaire is still found for a job in the renamed department.
  const found = await assessments.resolveFor({ title: "SEO Executive", department: "Search" });
  assert.equal(found.id, saved.id);
  assert.equal(await assessments.resolveFor({ title: "SEO Executive", department: "SEO" }), null);
  // It can be archived and restored (its claim moved with the name).
  await assessments.archiveQuestionnaire(saved.id, HR);
  await assessments.restoreQuestionnaire(saved.id, HR);
  const settings = database.dump("recruitmentSettings");
  assert.equal(settings[departmentDocId("SEO")], undefined, "the old set is gone");
  const moved = settings[departmentDocId("Search")];
  assert.equal(moved.department, "Search");
  assert.equal(moved.value.questions.length, 1);
});

test("a department cannot be deleted while jobs are assigned: the jobs are listed and nothing is removed", async () => {
  const seoId = await idOf("SEO");
  await assert.rejects(service.remove(seoId, HR), (error) => {
    assert.equal(error.code, "DEPARTMENT_IN_USE");
    assert.deepEqual(error.details.jobs.map((item) => item.title), ["Local SEO Analyst", "SEO Executive"]);
    assert.match(error.message, /2 jobs are assigned to it/);
    assert.match(error.message, /Move the jobs to another department first/);
    return true;
  });
  assert.ok((await service.names()).includes("SEO"));
  // Employees alone also keep a department from being deleted.
  const adminId = await idOf("Admin");
  await assert.rejects(service.remove(adminId, HR), { code: "DEPARTMENT_IN_USE" });
  // Nothing was removed and no job or employee changed.
  assert.equal(database.dump("recruitmentJobs").j1.department, "SEO");
});

test("after its jobs are moved, an unused department can be deleted, and an empty one at once", async () => {
  const seoId = await idOf("SEO");
  const webId = await idOf("Web Development");
  await assert.rejects(service.reassignJobs(seoId, { toDepartmentId: seoId }, HR), { code: "INVALID_PAYLOAD" });
  await assert.rejects(service.reassignJobs(seoId, { toDepartmentId: "nope" }, HR), { code: "INVALID_PAYLOAD" });
  const moved = await service.reassignJobs(seoId, { toDepartmentId: webId }, HR);
  assert.equal(moved.moved, 2);
  assert.match(moved.message, /2 jobs moved from SEO to Web Development/);
  assert.deepEqual(Object.values(database.dump("recruitmentJobs")).map((item) => item.department), ["Web Development", "Web Development", "Web Development", ""]);
  // The one employee in SEO still blocks deleting it.
  await assert.rejects(service.remove(seoId, HR), (error) => error.code === "DEPARTMENT_IN_USE" && /1 employee is in it/.test(error.message));
  database.put("employees", "E1", employee("Ana Fictional", "Admin"));
  const removed = await service.remove(seoId, HR);
  assert.equal(removed.deleted, true);
  assert.equal((await service.names()).includes("SEO"), false);
  const empty = await service.remove(await idOf("Commission Calculator"), HR);
  assert.match(empty.message, /Commission Calculator.*deleted/);
  await assert.rejects(service.remove(seoId, HR), { code: "NOT_FOUND" });
});

test("HR can change one job's department; an unknown department or job is refused", async () => {
  const marketingId = await idOf("Marketing");
  const moved = await service.moveJob("j4", marketingId, HR);
  assert.equal(moved.changed, true);
  assert.match(moved.message, /"Receptionist" now belongs to Marketing/);
  assert.equal(database.dump("recruitmentJobs").j4.department, "Marketing");
  assert.equal(database.dump("recruitmentJobs").j4.title, "Receptionist");
  const again = await service.moveJob("j4", marketingId, HR);
  assert.equal(again.changed, false);
  await assert.rejects(service.moveJob("j4", "not-a-department", HR), { code: "INVALID_PAYLOAD" });
  await assert.rejects(service.moveJob("j4", undefined, HR), { code: "INVALID_PAYLOAD" });
  await assert.rejects(service.moveJob("missing", marketingId, HR), { code: "NOT_FOUND" });
  const renamedFromSeo = await service.moveJob("j2", await idOf("SEO"), HR);
  assert.equal(renamedFromSeo.changed, true, "a job saved as lower-case seo is tidied to the listed spelling");
  assert.equal(database.dump("recruitmentJobs").j2.department, "SEO");
});

test("a new department is available to the job form at once, and a department that is not listed is refused on the server", async () => {
  const recruitment = createRecruitmentFirestoreService({ database, bucket: null });
  await assert.rejects(recruitment.create("recruitmentJobs", { title: "Auditor", department: "Internal Audit" }, { user: HR }), { code: "INVALID_PAYLOAD", message: /Choose a department from the list/ });
  await service.create({ name: "Internal Audit" }, HR);
  const created = await recruitment.create("recruitmentJobs", { title: "Auditor", description: "d", requirements: "r", status: "Open", department: " internal  audit " }, { user: HR });
  assert.equal(created.department, "Internal Audit", "stored with the listed spelling");
  const noDepartment = await recruitment.create("recruitmentJobs", { title: "Cleaner", department: "" }, { user: HR });
  assert.equal("department" in noDepartment, false, "a blank department means none yet");
  await assert.rejects(recruitment.update("recruitmentJobs", created.id, { department: "Nowhere" }, { user: HR }), { code: "INVALID_PAYLOAD" });
  const moved = await recruitment.update("recruitmentJobs", created.id, { department: "marketing" }, { user: HR });
  assert.equal(moved.department, "Marketing");
  const untouched = await recruitment.update("recruitmentJobs", created.id, { department: "", status: "Closed" }, { user: HR });
  assert.equal(untouched.department, "Marketing", "a blank department never clears an assigned one");
  assert.equal(untouched.status, "Closed");
});

test("a job that already has an unlisted department keeps it when saved unchanged, but cannot be moved to another unlisted one", async () => {
  const recruitment = createRecruitmentFirestoreService({ database, bucket: null });
  database.put("recruitmentJobs", "old", job("Old Role", "Operations"));
  const kept = await recruitment.update("recruitmentJobs", "old", { department: "operations", description: "updated" }, { user: HR });
  assert.equal(kept.department, "Operations");
  assert.equal(kept.description, "updated");
  await assert.rejects(recruitment.update("recruitmentJobs", "old", { department: "Logistics" }, { user: HR }), { code: "INVALID_PAYLOAD" });
  assert.equal(await resolveJobDepartment(database, "", "Operations"), undefined);
});

test("employee checks use the managed list: a new department is accepted and a renamed one is not accepted under its old name", async () => {
  const person = { name: "Ravi Fictional", email: "ravi@example.test", role: "Employee", status: "Active" };
  const before = await service.names();
  assert.equal(validateEmployeeInput({ ...person, department: "human resources" }, { knownDepartments: [], departments: before }).department, "Human Resources");
  assert.throws(() => validateEmployeeInput({ ...person, department: "Legal" }, { knownDepartments: [], departments: before }), /Choose a department from the list/);
  await service.create({ name: "Legal" }, HR);
  const after = await service.names();
  assert.equal(validateEmployeeInput({ ...person, department: "legal" }, { knownDepartments: [], departments: after }).department, "Legal");
  await service.rename(await idOf("Admin"), { name: "Administration" }, HR);
  const renamed = await service.names();
  assert.throws(() => validateEmployeeInput({ ...person, department: "Admin" }, { knownDepartments: [], departments: renamed }), /Choose a department from the list: .*Administration/);
  assert.equal(validateEmployeeUpdate({ department: "Administration" }, { department: "web development" }, { knownDepartments: [], departments: renamed }).department, "Web Development");
  // Without a managed list the starting one is used, as before.
  assert.equal(validateEmployeeInput({ ...person, department: "Marketing" }, { knownDepartments: [] }).department, "Marketing");
});

test("name helpers agree: options keep the listed order, repeats go, and keys ignore case and punctuation", () => {
  assert.deepEqual(departmentOptions(["seo", "Operations", " operations "]), [...STARTING, "Operations"]);
  assert.deepEqual(departmentOptions([], ["B", "A", "b"]), ["B", "A"]);
  assert.equal(canonicalDepartment("MARKETING"), "Marketing");
  assert.equal(canonicalDepartment("Marketing", [], ["Sales"]), null);
  assert.equal(departmentKey("Human-Resources"), departmentKey("human  resources"));
});

// ---- the approved plan for the 18 jobs ----
const PLAN_JOBS = {
  p01: "SEO Executive", p02: "Customer Service & Sales Executive", p03: "Customer Service & Sales Team Lead", p04: "Social Media Coordinator",
  p05: "Developer & Automation Specialist", p06: "Full-Stack Web Developer", p07: "Frontend Web Developer", p08: "WordPress Web Developer",
  p09: "WordPress Web Developer - Lead", p10: "Web Development -Team Leader", p11: "Associate Software Engineer", p12: "Senior Software Engineer",
  p13: "UI/UX & Web Designer", p14: "Digital Marketing Manager / Team Lead", p15: "HR Executive", p16: "Data Entry & Reporting Executive",
  p17: "Junior Software Developer", p18: "Junior Web Developer – TEST",
};
const EXPECTED = {
  "SEO Executive": "SEO", "Customer Service & Sales Executive": "CSR", "Customer Service & Sales Team Lead": "CSR", "Social Media Coordinator": "Social Media",
  "Developer & Automation Specialist": "GHL CRM", "Full-Stack Web Developer": "Web Development", "Frontend Web Developer": "Web Development",
  "WordPress Web Developer": "Web Development", "WordPress Web Developer - Lead": "Web Development", "Web Development -Team Leader": "Web Development",
  "Associate Software Engineer": "Web Development", "Senior Software Engineer": "Web Development", "UI/UX & Web Designer": "Web Development",
  "Digital Marketing Manager / Team Lead": "Marketing", "HR Executive": "Human Resources", "Data Entry & Reporting Executive": "Admin",
  "Junior Software Developer": "Web Development", "Junior Web Developer – TEST": "Web Development",
};

const seedPlanJobs = () => {
  database = createFakeFirestore({
    recruitmentJobs: Object.fromEntries(Object.entries(PLAN_JOBS).map(([id, title]) => [id, { ...job(title, undefined), department: undefined }])),
    recruitmentCandidates: { c1: { name: "Test Candidate", email: "c1@example.test" } },
    recruitmentApplications: { a1: { candidateId: "c1", jobId: "p17", status: "Pending", appliedAt: stamp }, a2: { candidateId: "c1", jobId: "p18", status: "Pending", appliedAt: stamp } },
  });
  for (const [id, data] of Object.entries(database.dump("recruitmentJobs"))) { delete data.department; database.put("recruitmentJobs", id, data); }
  service = createDepartmentService({ database });
};

test("the plan lists all 18 jobs, keeps WordPress Lead and Team Leader separate, and matches either spelling of the team leader title", () => {
  assert.equal(JOB_DEPARTMENT_PLAN.length, 18);
  assert.equal(new Set(JOB_DEPARTMENT_PLAN.map(([title]) => departmentKey(title))).size, 18);
  assert.deepEqual(Object.fromEntries(JOB_DEPARTMENT_PLAN.map(([title, department]) => [title === "Web Development Team Leader" ? "Web Development -Team Leader" : title, department])), EXPECTED);
  const names = new Set(STARTING);
  for (const [, department] of JOB_DEPARTMENT_PLAN) assert.ok(names.has(department), department);
  const live = Object.entries(PLAN_JOBS).map(([id, title]) => ({ id, title }));
  const { matched, missing, extra } = matchJobsToPlan(live);
  assert.equal(matched.length, 18);
  assert.deepEqual([missing, extra], [[], []]);
});

test("the apply script shows a dry run, then sets exactly the 18 departments without touching titles, status or applications", async () => {
  seedPlanJobs();
  const jobsBefore = database.dump("recruitmentJobs");
  const applicationsBefore = database.dump("recruitmentApplications");
  const dry = await applyJobDepartments({ database, apply: false });
  assert.equal(dry.written, 0);
  assert.equal(dry.jobs.filter((item) => item.change).length, 18);
  assert.deepEqual(dry.missing, []);
  assert.deepEqual(database.dump("recruitmentJobs"), jobsBefore, "the dry run changed nothing");
  assert.deepEqual(database.dump("departments"), {}, "the dry run stored nothing");

  const done = await applyJobDepartments({ database, apply: true });
  assert.equal(done.written, 18);
  const jobs = Object.values(database.dump("recruitmentJobs"));
  assert.equal(jobs.length, 18, "no job was added or removed");
  assert.deepEqual(Object.fromEntries(jobs.map((item) => [item.title, item.department])), EXPECTED);
  for (const [id, before] of Object.entries(jobsBefore)) {
    const after = database.dump("recruitmentJobs")[id];
    assert.deepEqual({ ...after, department: undefined, updatedAt: undefined }, { ...before, department: undefined, updatedAt: undefined }, `${before.title} changed more than its department`);
    assert.equal(after.status, "Open");
  }
  assert.equal(database.dump("recruitmentJobs").p17.status, "Open", "Junior Software Developer stays open");
  assert.deepEqual(database.dump("recruitmentApplications"), applicationsBefore);
  // Running it again changes nothing.
  assert.equal((await applyJobDepartments({ database, apply: true })).written, 0);
  const counts = Object.fromEntries((await service.overview()).departments.map((row) => [row.name, row.jobCount]));
  assert.deepEqual(counts, { "Web Development": 10, Admin: 1, "Social Media": 1, "GHL CRM": 1, "Content Writer": 0, SEO: 1, CSR: 2, "Commission Calculator": 0, "Human Resources": 1, Marketing: 1 });
});

test("the apply script writes nothing when a planned job is missing", async () => {
  seedPlanJobs();
  database.put("recruitmentJobs", "p15", undefined);
  await database.collection("recruitmentJobs").doc("p15").delete();
  await assert.rejects(applyJobDepartments({ database, apply: true }), /not in the database.*HR Executive/);
  assert.equal(Object.values(database.dump("recruitmentJobs")).some((item) => item.department), false);
});
