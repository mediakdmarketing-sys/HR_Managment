// The employee leave page against the Firebase EMULATORS. Project "demo-hrms-test". Fictional data; no email is sent.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EMULATOR_PROJECT, assertEmulatorOnly, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const leave = await import("../../services/leaveService.js");
const { createLeavePortal } = await import("../../services/leavePortalService.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const HR = { id: "HR1", name: "Hana Admin", role: "HR" };
const sent = { links: [], codes: [] };
const portal = createLeavePortal({
  database: { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) },
  mail: { link: async (mail) => sent.links.push(mail), code: async (mail) => sent.codes.push(mail) },
  submitLeave: leave.submitPortalLeave,
  linkBase: () => "http://app.localhost",
});
const all = async (collection) => (await firestore.collection(collection).get()).docs.map((document) => document.data());
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
// Two days well inside one calendar year.
const YEAR = new Date().getUTCFullYear() + 1;

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  const person = (name, extra = {}) => ({ name, email: `${name.split(" ")[0].toLowerCase()}@example.test`, role: "Employee", status: "Active", joiningDate: "2025-01-01", ...extra });
  await firestore.collection("employees").doc("EX1").set(person("Quin Clean", { assignedTeamLead: "Sam Lead", assignedTeamLeadId: "L1" }));
  await firestore.collection("employees").doc("L1").set(person("Sam Lead", { role: "Team Lead" }));
  await firestore.collection("employees").doc("L2").set(person("Sam Lead", { role: "Team Lead" }));
  sent.links.length = 0;
  await firestore.collection("employees").doc("HR1").set(person("Hana Admin", { role: "HR" }));
  await firestore.collection("employees").doc("HR2").set(person("Old Admin", { role: "HR", status: "Archived" }));
  sent.codes.length = 0;
});

test("[emulator] link, code, request, overlap, approval by the assigned lead only, and the audit", async () => {
  await portal.create("EX1", HR.name, "");
  const token = sent.links[0].link.split("#t=")[1];
  await portal.requestCode(token);
  const { session } = await portal.verify(token, sent.codes[0].code);
  const body = { type: "Personal Leave", startDate: `${YEAR}-03-09`, endDate: `${YEAR}-03-10`, reason: "Fictional family matter" };
  assert.ok(body.startDate > day(0));
  const result = await portal.submit(session, body);
  assert.equal(result.status, "Pending");
  const [stored] = await all("leaveRequests");
  assert.deepEqual([stored.employeeId, stored.days, stored.sourceType, stored.status, stored.verification.method], ["EX1", 2, "employee_portal", "Pending", "email link and one-time code"]);
  // Every active HR is told once; nobody else is, and a refused duplicate adds nothing.
  const notices = await all("notifications");
  assert.deepEqual(notices.map((notice) => [notice.recipientEmployeeId, notice.type]), [["HR1", "leave_submitted"]]);
  assert.match(notices[0].message, /^Quin Clean requested Personal Leave/);
  await assert.rejects(portal.submit(session, body), { statusCode: 409 });
  assert.equal((await all("notifications")).length, 1);
  await assert.rejects(portal.submit(session, { ...body, startDate: `${YEAR}-03-10`, endDate: `${YEAR}-03-11` }), { statusCode: 409 });

  const id = (await firestore.collection("leaveRequests").get()).docs[0].id;
  // The other person with the same name has no say.
  assert.equal(await leave.updateLeaveStatus(id, "Approved", { id: "L2", name: "Sam Lead", role: "Team Lead" }), null);
  assert.equal((await leave.getLeaveRequests({ id: "L2", role: "Team Lead" })).length, 0);
  assert.equal((await leave.updateLeaveStatus(id, "Approved", { id: "L1", name: "Sam Lead", role: "Team Lead" })).status, "Approved");
  assert.equal((await portal.overview(session)).requests[0].status, "Approved");
  const actions = (await all("leaveAuditLog")).map((entry) => entry.action);
  for (const action of ["link_created", "email_sent", "code_sent", "code_verified", "request_submitted", "request_approved"]) assert.ok(actions.includes(action), action);
});
