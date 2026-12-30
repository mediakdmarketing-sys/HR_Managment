// Leave links and employee status changes, through the real services, against the Firebase EMULATORS.
// Project "demo-hrms-test". Fictional people; the mail sender is a fake.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EMULATOR_PROJECT, assertEmulatorOnly, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const leave = await import("../../services/leaveService.js");
const users = await import("../../services/userService.js");
const { createEmployeeDeletionService } = await import("../../services/employeeDeletionService.js");
const { createLeavePortal } = await import("../../services/leavePortalService.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const HR = { id: "HR1", uid: "hr-uid", name: "Hana Admin", email: "hana@example.test", role: "HR", status: "Active" };
// Archiving asks for a password entered moments ago.
const confirmed = () => ({ ...HR, auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: "password" } });
const sent = { links: [], codes: [] };
const clock = { time: Date.now() };
const portal = createLeavePortal({
  database: { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) },
  mail: { link: async (mail) => sent.links.push(mail), code: async (mail) => sent.codes.push(mail) },
  submitLeave: leave.submitPortalLeave,
  linkBase: () => "http://app.localhost",
  now: () => clock.time,
});
const archives = createEmployeeDeletionService({ database: firestore, authAdmin: firebaseAuth });
const token = () => sent.links.at(-1).link.split("#t=")[1];
const opens = async (link) => {
  clock.time += 120_000;
  const before = sent.codes.length;
  await portal.requestCode(link);
  return sent.codes.length > before;
};

beforeEach(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("employees").doc("HR1").set(HR);
  await firestore.collection("employees").doc("EX1").set({ name: "Quin Clean", email: "quin@example.test", role: "Employee", status: "Active", joiningDate: "2025-01-01" });
  sent.links.length = 0;
  sent.codes.length = 0;
});

const changes = {
  "archive and restore": [() => archives.archiveEmployee("EX1", confirmed(), "Left"), () => archives.restoreEmployee("EX1", confirmed())],
  "edit to inactive and back": [() => users.updateUserService("EX1", { status: "Not Active" }, "Hana Admin"), () => users.updateUserService("EX1", { status: "Active" }, "Hana Admin")],
  "deactivate and reactivate": [() => users.disableUserService("EX1"), () => users.updateUserService("EX1", { status: "Active" }, "Hana Admin")],
};

for (const [name, [leaveStaff, comeBack]] of Object.entries(changes)) {
  test(`[emulator] ${name}: the link is revoked and stays revoked until HR sends a new one`, async () => {
    await portal.create("EX1", HR.name, "");
    const old = token();
    assert.equal(await opens(old), true);
    await leaveStaff();
    assert.equal((await portal.status("EX1")).status, "revoked");
    assert.equal(await opens(old), false);
    await comeBack();
    assert.equal((await portal.status("EX1")).status, "revoked");
    assert.equal(await opens(old), false);
    await portal.regenerate("EX1", HR.name, "");
    assert.equal((await portal.status("EX1")).status, "active");
    assert.equal(await opens(token()), true);
    assert.equal(await opens(old), false);
  });
}

test("[emulator] a link made for an already archived record is revoked by the restore", async () => {
  await archives.archiveEmployee("EX1", confirmed(), "Left");
  assert.equal((await portal.create("EX1", HR.name, "")).status, "disabled");
  await archives.restoreEmployee("EX1", confirmed());
  assert.equal((await portal.status("EX1")).status, "revoked");
});

test("[emulator] an edit that keeps the status leaves the link alone", async () => {
  await portal.create("EX1", HR.name, "");
  await users.updateUserService("EX1", { status: "Active", phone: "+94 77 000 0000" }, "Hana Admin");
  assert.equal((await portal.status("EX1")).status, "active");
});

test("[emulator] two bulk runs at once send each person one link", async () => {
  const [first, second] = await Promise.all([portal.createAll(HR.name, ""), portal.createAll(HR.name, "")]);
  assert.equal(sent.links.length, 2);
  assert.equal(first.sent + second.sent, 2);
  assert.equal((await firestore.collection("leavePortalLinks").get()).size, 2);
});
