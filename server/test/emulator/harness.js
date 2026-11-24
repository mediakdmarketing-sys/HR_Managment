// A small test server for the browser emulator tests: the REAL HRMS routes (sign-in, user,
// attendance and leave routes, with the real authentication middleware and services) running against the local
// Firebase emulators, plus /__test endpoints that reset and read fictional data. It is not the
// production server and it only starts when every Firebase service is an emulator.
//
// Started by client/scripts/run-emulator-e2e.mjs.
import "./emulatorEnv.js";
import express from "express";
import cors from "cors";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

// Links in emails and on the Assessments page use the app's own address.
process.env.CLIENT_URL ??= "http://localhost:5199";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { default: userRouter } = await import("../../routes/user.route.js");
const { default: authRouter } = await import("../../routes/auth.route.js");
const { default: attendanceRouter } = await import("../../routes/attendance.route.js");
const { default: recruitmentRouter } = await import("../../routes/recruitment.route.js");
const { default: assessmentRouter } = await import("../../routes/assessment.route.js");
const { default: assessmentAdminRouter } = await import("../../routes/assessmentAdmin.route.js");
const { default: leaveRouter } = await import("../../routes/leave.route.js");
const { default: departmentRouter } = await import("../../routes/department.route.js");
const { employeeEmailIndexId } = await import("../../utils/employeeDirectory.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const PORT = Number(process.env.HARNESS_PORT) || 5055;
const ORIGINS = (process.env.HARNESS_ORIGINS || "http://localhost:5199,http://127.0.0.1:5199").split(",");
export const PASSWORD = "Test-pass-12345";

const people = [
  { id: "HR1", name: "Hana Admin", email: "hana@example.test", role: "HR", department: "Admin" },
  { id: "HR2", name: "Hugo Second", email: "hugo@example.test", role: "HR", department: "Admin" },
  { id: "EMP001", name: "Quin Clean", email: "quin@example.test", role: "Employee", department: "Web Development" },
  { id: "EMP002", name: "Nila Fictional", email: "nila@example.test", role: "Employee", department: "SEO" },
  { id: "EMP003", name: "Omar Placeholder", email: "omar@example.test", role: "Employee", department: "web development" },
];

const reset = async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`http://${hosts.auth}/emulator/v1/projects/${EMULATOR_PROJECT}/accounts`, { method: "DELETE" });
  for (const person of people) {
    const { id, ...data } = person;
    const user = await firebaseAuth.createUser({ email: data.email, password: PASSWORD });
    await firestore.collection("employees").doc(id).set({
      ...data, status: "Active", uid: user.uid, countryCode: "LK", countryOfEmployment: "Sri Lanka", assignedTeamLead: "Not assigned",
      bankName: "People's Bank", accountHolderName: data.name, accountNumberMasked: "******7890",
    });
    await firestore.collection("employeeEmailIndexes").doc(employeeEmailIndexId(data.email)).set({ employeeId: id });
    await firestore.collection("notifications").add({ recipientEmployeeId: id, title: "Hello" });
  }
  // Fictional applicants for the assessment tests.
  const stamp = "2026-11-20T00:00:00.000Z";
  await firestore.collection("recruitmentJobs").doc("job-dev").set({ title: "Software Developer", normalizedTitle: "software developer", department: "Web Development", status: "Open", createdAt: stamp });
  await firestore.collection("recruitmentJobs").doc("job-seo").set({ title: "SEO Specialist", normalizedTitle: "seo specialist", department: "SEO", status: "Open", createdAt: stamp });
  for (const [id, name, email, job] of [["cand-ana", "Ana Fictional", "ana@example.test", "job-dev"], ["cand-ben", "Ben Placeholder", "ben@example.test", "job-seo"]]) {
    await firestore.collection("recruitmentCandidates").doc(id).set({ name, email, source: "Email", status: "New", createdAt: stamp });
    await firestore.collection("recruitmentApplications").doc(`app-${id}`).set({ candidateId: id, jobId: job, status: "Pending", source: "Email", appliedAt: stamp, createdAt: stamp });
  }
  // The positions of the four official screening questionnaires, each with one fictional applicant.
  for (const [jobId, title, department, candidateId, name] of [
    ["job-developer", "Developer", "Web Development", "cand-dan", "Dana Developer"],
    ["job-seo-exec", "SEO Executive", "SEO", "cand-sue", "Sam Searcher"],
    ["job-video", "Video Editor", "Social Media", "cand-vic", "Vera Video"],
    ["job-csr", "Customer Service Representative (CSR)", "CSR", "cand-cat", "Cora Caller"],
  ]) {
    await firestore.collection("recruitmentJobs").doc(jobId).set({ title, normalizedTitle: title.toLowerCase(), department, status: "Open", createdAt: stamp });
    await firestore.collection("recruitmentCandidates").doc(candidateId).set({ name, email: `${candidateId}@example.test`, source: "Email", status: "New", createdAt: stamp });
    await firestore.collection("recruitmentApplications").doc(`app-${candidateId}`).set({ candidateId, jobId, status: "Pending", source: "Email", appliedAt: stamp, createdAt: stamp });
  }
  // Nila has attendance and payroll, so her profile can never be deleted directly.
  await firestore.collection("attendanceRecords").doc("EMP002_2027-01-04").set({ employeeId: "EMP002", date: "2027-01-04" });
  await firestore.collection("payrollRecords").doc("EMP002_2027-01").set({ employeeId: "EMP002", period: "2027-01", netPay: 100000 });
};

const app = express();
app.use(cors({ origin: ORIGINS, credentials: true }));
// As in index.js: a candidate's assessment link has its own body limits, so it comes before express.json.
app.use("/api/assessment", assessmentRouter);
app.use(express.json());
app.get("/api/health", (_req, res) => res.json({ success: true }));
app.post("/__test/reset", async (_req, res) => { await reset(); res.json({ ok: true }); });
app.get("/__test/state", async (_req, res) => {
  const docs = async (name) => Object.fromEntries((await firestore.collection(name).get()).docs.map((doc) => [doc.id, doc.data()]));
  const accounts = (await firebaseAuth.listUsers()).users.map((user) => ({ email: user.email, disabled: user.disabled }));
  res.json({
    employees: Object.keys(await docs("employees")),
    emailIndexes: Object.keys(await docs("employeeEmailIndexes")),
    attendance: Object.keys(await docs("attendanceRecords")),
    payroll: await docs("payrollRecords"),
    attendanceDocs: await docs("attendanceRecords"),
    attendanceAudit: Object.values(await docs("attendanceAuditLog")),
    audit: Object.values(await docs("employeeAuditLog")).map((entry) => `${entry.action}:${entry.employeeId}`),
    accounts,
  });
});
app.use("/api/auth", authRouter);
app.use("/api/users", userRouter);
app.use("/api/attendance", attendanceRouter);
app.use("/api/recruitment/assessments", assessmentAdminRouter);
app.use("/api/departments", departmentRouter);
app.use("/api/leaves", leaveRouter);
app.use("/api/recruitment", recruitmentRouter);
app.listen(PORT, "127.0.0.1", () => console.log(`HARNESS_READY ${PORT}`));
