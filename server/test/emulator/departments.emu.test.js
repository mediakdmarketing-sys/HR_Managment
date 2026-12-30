// Department management against the Firebase EMULATORS (real Firestore transactions and batches,
// project "demo-hrms-test"): two people adding the same department at once, a rename that moves jobs,
// employees, a published questionnaire and acknowledgement questions together, delete protection,
// and the real recruitment service refusing a job in an unlisted department. Fictional data only.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { createDepartmentService } = await import("../../services/departmentService.js");
const { createRecruitmentFirestoreService } = await import("../../services/recruitmentService.js");
const { departmentDocId } = await import("../../services/acknowledgementQuestions.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const HR = { name: "Hana Admin" };
const service = createDepartmentService({ database: firestore });
const recruitment = createRecruitmentFirestoreService({ database: firestore, bucket: null });
const stamp = "2026-12-01T00:00:00.000Z";
const jobs = async () => Object.fromEntries((await firestore.collection("recruitmentJobs").get()).docs.map((doc) => [doc.id, doc.data()]));
const idOf = async (name) => (await service.overview()).departments.find((row) => row.name === name).id;

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("recruitmentJobs").doc("j1").set({ title: "SEO Executive", department: "SEO", status: "Open", createdAt: stamp });
  await firestore.collection("recruitmentJobs").doc("j2").set({ title: "Developer", department: "Web Development", status: "Open", createdAt: stamp });
  await firestore.collection("employees").doc("E1").set({ name: "Ana Fictional", email: "ana@example.test", role: "Employee", status: "Active", department: "SEO" });
  await firestore.collection("recruitmentCandidates").doc("c1").set({ name: "Test Candidate", email: "c1@example.test", createdAt: stamp });
  await firestore.collection("recruitmentApplications").doc("a1").set({ candidateId: "c1", jobId: "j1", status: "Pending", appliedAt: stamp, createdAt: stamp });
});

test("[emulator] the first change stores the starting list, and two people adding the same name at once create it once", async () => {
  assert.equal((await firestore.collection("departments").get()).size, 0, "looking stores nothing");
  await service.overview();
  assert.equal((await firestore.collection("departments").get()).size, 0);
  const results = await Promise.allSettled([service.create({ name: "Legal" }, HR), service.create({ name: " legal " }, HR), service.create({ name: "LEGAL" }, HR)]);
  assert.equal(results.filter((item) => item.status === "fulfilled").length, 1, results.map((item) => (item.status === "fulfilled" ? "created" : `${item.reason.code} ${item.reason.message}`)).join(" | "));
  assert.deepEqual(results.filter((item) => item.status === "rejected").map((item) => item.reason.code), ["DUPLICATE_RECORD", "DUPLICATE_RECORD"]);
  const names = (await service.overview()).departments.map((row) => row.name);
  // Whichever request arrived first sets the spelling.
  assert.equal(names.filter((name) => name.toLowerCase() === "legal").length, 1);
  assert.equal(names.length, 11);
  assert.equal((await firestore.collection("departments").get()).size, 11);
});

test("[emulator] renaming moves jobs, employees, a published questionnaire's claim and the acknowledgement set, and leaves applications alone", async () => {
  const { createAssessmentService } = await import("../../services/assessmentService.js");
  const { createAcknowledgementQuestions } = await import("../../services/acknowledgementQuestions.js");
  const assessments = createAssessmentService({ database: firestore });
  const saved = await assessments.saveQuestionnaire(null, {
    name: "SEO test", department: "SEO", position: "SEO Executive", instructions: "Answer.", timeLimitMinutes: 30, maxAttempts: 1, passRule: { type: "percentage", value: 50 },
    questions: [{ id: "q1", type: "single", text: "Pick one", marks: 1, options: [{ id: "a", text: "A" }, { id: "b", text: "B" }], correct: ["a"] }],
  }, HR);
  await assessments.publishQuestionnaire(saved.id, HR);
  await createAcknowledgementQuestions({ database: firestore, bucket: null }).saveSet({ department: "SEO", ready: true, questions: [{ text: "Notice period?" }] }, HR);
  const applicationBefore = (await firestore.collection("recruitmentApplications").doc("a1").get()).data();

  const result = await service.rename(await idOf("SEO"), { name: "Search Engine Optimisation" }, HR);
  assert.deepEqual(result.counts, { jobs: 1, employees: 1, questionnaires: 1, questionSets: 1 });
  const stored = await jobs();
  assert.equal(stored.j1.department, "Search Engine Optimisation");
  assert.equal(stored.j2.department, "Web Development");
  assert.equal((await firestore.collection("employees").doc("E1").get()).data().department, "Search Engine Optimisation");
  assert.deepEqual((await firestore.collection("recruitmentApplications").doc("a1").get()).data(), applicationBefore);
  assert.equal((await assessments.resolveFor({ title: "SEO Executive", department: "Search Engine Optimisation" })).id, saved.id);
  assert.equal((await firestore.collection("recruitmentSettings").doc(departmentDocId("SEO")).get()).exists, false);
  assert.equal((await firestore.collection("recruitmentSettings").doc(departmentDocId("Search Engine Optimisation")).get()).data().department, "Search Engine Optimisation");
  await assessments.archiveQuestionnaire(saved.id, HR);
  await assessments.restoreQuestionnaire(saved.id, HR);
  assert.equal((await service.overview()).unlisted.length, 0);
});

test("[emulator] a department with jobs cannot be deleted; after the jobs move it can", async () => {
  const seo = await idOf("SEO");
  await assert.rejects(service.remove(seo, HR), (error) => error.code === "DEPARTMENT_IN_USE" && error.details.jobs.length === 1);
  const moved = await service.reassignJobs(seo, { toDepartmentId: await idOf("Marketing") }, HR);
  assert.equal(moved.moved, 1);
  await firestore.collection("employees").doc("E1").update({ department: "Admin" });
  assert.equal((await service.remove(seo, HR)).deleted, true);
  assert.equal((await jobs()).j1.department, "Marketing");
});

test("[emulator] the recruitment service checks a job's department against the list", async () => {
  await assert.rejects(recruitment.create("recruitmentJobs", { title: "Auditor", department: "Internal Audit" }, { user: HR }), { code: "INVALID_PAYLOAD" });
  await service.create({ name: "Internal Audit" }, HR);
  const created = await recruitment.create("recruitmentJobs", { title: "Auditor", description: "d", requirements: "r", status: "Open", department: "internal audit" }, { user: HR });
  assert.equal(created.department, "Internal Audit");
  await assert.rejects(recruitment.update("recruitmentJobs", created.id, { department: "Nowhere" }, { user: HR }), { code: "INVALID_PAYLOAD" });
  const moved = await recruitment.update("recruitmentJobs", created.id, { department: "Marketing" }, { user: HR });
  assert.equal(moved.department, "Marketing");
});
