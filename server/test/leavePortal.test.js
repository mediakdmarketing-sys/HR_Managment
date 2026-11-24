// The employee leave page: link, one-time code, session and submission. Fictional people; nothing is sent.
import test from "node:test";
import assert from "node:assert/strict";
import { createFakeFirestore } from "./support/fakeFirestore.js";
import { createLeavePortal, CODE_REQUESTED } from "../services/leavePortalService.js";
import { approverIdOf } from "../utils/leaveApprover.js";

const setup = (employee = {}) => {
  const database = createFakeFirestore({ employees: { EX1: { name: "Nila Fictional", email: "nila@example.test", status: "Active", salary: 999999, ...employee } } });
  const sent = { links: [], codes: [] };
  const submitted = [];
  const mailFails = { on: false };
  const clock = { time: Date.parse("2027-03-01T15:00:00Z") };
  const portal = createLeavePortal({
    database,
    mail: { link: async (mail) => { if (mailFails.on) throw new Error("offline"); sent.links.push(mail); }, code: async (mail) => sent.codes.push(mail) },
    submitLeave: async (request) => { submitted.push(request); return { id: "r1", leaveNumber: "LV-1", status: "Pending" }; },
    linkBase: () => "https://app.example.test",
    now: () => clock.time,
  });
  const token = () => sent.links.at(-1).link.split("#t=")[1];
  const wait = (minutes) => { clock.time += minutes * 60_000; };
  const signIn = async () => {
    wait(2);
    await portal.requestCode(token());
    return (await portal.verify(token(), sent.codes.at(-1).code)).session;
  };
  return { database, portal, sent, submitted, mailFails, clock, token, wait, signIn };
};
const request = { type: "Personal Leave", startDate: "2027-03-10", endDate: "2027-03-11", reason: "Family matter" };

test("only hashes are stored, and the link goes to the company email", async () => {
  const { database, portal, sent, token, signIn } = setup({ personalEmail: "private@example.test" });
  const result = await portal.create("EX1", "HR One", "");
  assert.equal(sent.links[0].to, "nila@example.test");
  assert.equal(result.status, "active");
  assert.ok(!JSON.stringify(result).includes(token()));
  const session = await signIn();
  const stored = JSON.stringify(["leavePortalLinks", "leavePortalChallenges", "leavePortalSessions", "leaveAuditLog"].map((name) => database.dump(name)));
  for (const secret of [token(), sent.codes[0].code, session]) assert.ok(!stored.includes(`"${secret}"`) && !stored.includes(secret));
});

test("the page shows the person's own requests and nothing about pay", async () => {
  const { database, portal, signIn } = setup();
  await database.collection("leaveRequests").doc("mine").set({ employeeId: "EX1", type: "Personal Leave", startDate: "2027-01-05", endDate: "2027-01-05", days: 1, status: "Approved", reason: "Mine" });
  await database.collection("leaveRequests").doc("other").set({ employeeId: "EX2", type: "Personal Leave", startDate: "2027-01-06", endDate: "2027-01-06", days: 1, status: "Approved", reason: "Not mine" });
  await portal.create("EX1", "HR One", "");
  const view = await portal.overview(await signIn());
  assert.deepEqual(view.requests.map((item) => item.reason), ["Mine"]);
  assert.deepEqual(Object.keys(view).sort(), ["lastWorkingDate", "name", "requests", "today", "types"]);
  assert.doesNotMatch(JSON.stringify(view), /999999|salary|email/i);
});

test("an unknown link gets the same answer and nothing is sent", async () => {
  const { portal, sent } = setup();
  assert.deepEqual(await portal.requestCode("x".repeat(43)), { message: CODE_REQUESTED });
  assert.deepEqual(await portal.requestCode("short"), { message: CODE_REQUESTED });
  assert.equal(sent.codes.length, 0);
  await assert.rejects(portal.verify("x".repeat(43), "123456"), { statusCode: 401 });
});

test("a code expires, works once, and allows five tries", async () => {
  const { portal, sent, token, wait } = setup();
  await portal.create("EX1", "HR One", "");
  await portal.requestCode(token());
  wait(11);
  await assert.rejects(portal.verify(token(), sent.codes[0].code), { code: "CODE_INVALID" });
  await portal.requestCode(token());
  const good = sent.codes[1].code;
  const wrong = good === "000000" ? "000001" : "000000";
  for (let attempt = 0; attempt < 5; attempt += 1) await assert.rejects(portal.verify(token(), wrong), { statusCode: 401 });
  await assert.rejects(portal.verify(token(), good), { statusCode: 401 });
  wait(2);
  await portal.requestCode(token());
  await portal.verify(token(), sent.codes[2].code);
  await assert.rejects(portal.verify(token(), sent.codes[2].code), { statusCode: 401 });
});

test("codes are limited, and repeated wrong codes lock the page for a day", async () => {
  const { portal, sent, token, wait } = setup();
  await portal.create("EX1", "HR One", "");
  await portal.requestCode(token());
  await portal.requestCode(token());
  assert.equal(sent.codes.length, 1, "a second code within a minute is not sent");
  for (let round = 0; round < 3; round += 1) {
    wait(61);
    await portal.requestCode(token());
    const wrong = sent.codes.at(-1).code === "000000" ? "000001" : "000000";
    for (let attempt = 0; attempt < 5; attempt += 1) await assert.rejects(portal.verify(token(), wrong), { statusCode: 401 });
  }
  const before = sent.codes.length;
  wait(120);
  await portal.requestCode(token());
  assert.equal(sent.codes.length, before);
  wait(24 * 60);
  await portal.requestCode(token());
  assert.equal(sent.codes.length, before + 1);
});

test("a session ends after 30 minutes, and at once on revoke, regenerate or leaving", async () => {
  const { database, portal, token, wait, signIn } = setup();
  await portal.create("EX1", "HR One", "");
  let session = await signIn();
  wait(31);
  await assert.rejects(portal.overview(session), { code: "SESSION_ENDED" });

  session = await signIn();
  const oldToken = token();
  await assert.rejects(portal.create("EX1", "HR One", ""), { statusCode: 409 });
  await portal.regenerate("EX1", "HR One", "");
  assert.notEqual(token(), oldToken);
  await assert.rejects(portal.overview(session), { code: "SESSION_ENDED" });

  session = await signIn();
  await portal.revoke("EX1", "HR One", "Lost phone");
  await assert.rejects(portal.overview(session), { code: "SESSION_ENDED" });
  assert.equal((await portal.status("EX1")).status, "revoked");

  await portal.regenerate("EX1", "HR One", "");
  session = await signIn();
  await database.collection("employees").doc("EX1").set({ name: "Nila Fictional", email: "nila@example.test", status: "Active", lastWorkingDate: "2027-02-01" });
  await assert.rejects(portal.overview(session), { code: "SESSION_ENDED" });
  assert.equal((await portal.status("EX1")).status, "disabled");
});

for (const [label, record, reason] of [
  ["archived", { status: "Archived" }, "Archived"],
  ["inactive", { status: "Not Active" }, "Inactive"],
  ["past-last-working-date", { lastWorkingDate: "2027-02-01" }, "Last Working Date Passed"],
]) {
  test(`an ${label} record can have a link made, but it is not emailed and gives no access`, async () => {
    const { portal, sent, database } = setup(record);
    const made = await portal.create("EX1", "HR One", "");
    assert.deepEqual([made.status, made.eligible, made.reason, made.emailed, sent.links.length], ["disabled", false, reason, false, 0]);
    assert.ok(database.dump("leavePortalLinks"));
    await assert.rejects(portal.regenerate("EX1", "HR One", ""), { statusCode: 409 });
  });
}

test("a link made for an inactive record does not open the page", async () => {
  const { portal, sent, token, database } = setup();
  await portal.create("EX1", "HR One", "");
  const link = token();
  await database.collection("employees").doc("EX1").set({ name: "Nila Fictional", email: "nila@example.test", status: "Archived" });
  await portal.requestCode(link);
  assert.equal(sent.codes.length, 0);
  await assert.rejects(portal.verify(link, "123456"), { statusCode: 401 });
});

test("a failed replacement email leaves the earlier link working", async () => {
  const { portal, token, signIn, mailFails } = setup();
  await portal.create("EX1", "HR One", "");
  const first = token();
  mailFails.on = true;
  const result = await portal.regenerate("EX1", "HR One", "");
  assert.deepEqual([result.emailed, result.sendFailed, result.status], [false, true, "active"]);
  assert.match(result.message, /earlier link still works/);
  assert.equal(token(), first);
  assert.ok(await signIn());
  mailFails.on = false;
  await portal.regenerate("EX1", "HR One", "");
  assert.notEqual(token(), first);
});

test("a failed replacement of a revoked link stays revoked", async () => {
  const { portal, mailFails } = setup();
  await portal.create("EX1", "HR One", "");
  await portal.revoke("EX1", "HR One", "");
  mailFails.on = true;
  assert.equal((await portal.regenerate("EX1", "HR One", "")).status, "revoked");
});

test("a link that could not be emailed is shown as not sent, and the bulk run sends it later", async () => {
  const { portal, mailFails, sent } = setup();
  mailFails.on = true;
  const first = await portal.createAll("HR One", "");
  assert.deepEqual([first.total, first.sent, first.failed], [1, 0, 1]);
  assert.equal((await portal.status("EX1")).status, "unsent");
  mailFails.on = false;
  const second = await portal.createAll("HR One", "");
  assert.deepEqual([second.sent, sent.links.length], [1, 1]);
  const third = await portal.createAll("HR One", "");
  assert.deepEqual([third.sent, third.skipped, sent.links.length], [0, 1, 1]);
});

test("the bulk run makes a link for every record and emails only those who can use it", async () => {
  const { portal, sent, database } = setup();
  const add = (id, extra) => database.collection("employees").doc(id).set({ name: `${id} Fictional`, email: `${id.toLowerCase()}@example.test`, status: "Active", ...extra });
  await add("EX2", { status: "Archived" });
  await add("EX3", { status: "Not Active" });
  await add("EX4", { lastWorkingDate: "2027-01-01" });
  await add("EX5", { email: "" });
  await portal.create("EX1", "HR One", "");
  await portal.revoke("EX1", "HR One", "");
  await add("EX6", {});
  const result = await portal.createAll("HR One", "");
  assert.deepEqual([result.total, result.sent, result.made, result.skipped, result.failed], [6, 1, 4, 1, 0]);
  assert.deepEqual(sent.links.map((mail) => mail.to), ["nila@example.test", "ex6@example.test"]);
  const rows = await portal.list();
  assert.deepEqual(Object.fromEntries(rows.map((row) => [row.employeeId, row.status])), { EX1: "revoked", EX2: "disabled", EX3: "disabled", EX4: "disabled", EX5: "unsent", EX6: "active" });
  const again = await portal.createAll("HR One", "");
  assert.deepEqual([again.sent, again.made, again.skipped, sent.links.length], [0, 0, 6, 2]);
});

test("leave cannot be requested past the last working date", async () => {
  const { portal, signIn, submitted } = setup({ lastWorkingDate: "2027-03-10" });
  await portal.create("EX1", "HR One", "");
  const session = await signIn();
  assert.equal((await portal.overview(session)).lastWorkingDate, "2027-03-10");
  await assert.rejects(portal.submit(session, request), { statusCode: 400, message: /last working date/ });
  await assert.rejects(portal.submit(session, { ...request, startDate: "2027-03-12", endDate: "2027-03-12" }), { statusCode: 400 });
  await portal.submit(session, { ...request, endDate: "2027-03-10" });
  assert.equal(submitted.length, 1);
});

test("a request is for a future day, one of the two types, and is logged with its verification", async () => {
  const { database, portal, submitted, signIn } = setup();
  await portal.create("EX1", "HR One", "");
  const session = await signIn();
  for (const wrong of [{ startDate: "2027-03-01", endDate: "2027-03-01" }, { endDate: "2027-03-09" }, { type: "Annual Leave" }, { reason: " " }, { startDate: "2027-02-30" }]) {
    await assert.rejects(portal.submit(session, { ...request, ...wrong }), { statusCode: 400 });
  }
  await assert.rejects(portal.submit("y".repeat(43), request), { statusCode: 401 });
  assert.deepEqual(await portal.submit(session, { ...request, employeeId: "EX2" }), { leaveNumber: "LV-1", status: "Pending" });
  assert.equal(submitted[0].employeeId, "EX1", "the employee comes from the session, never from the request");
  assert.equal(submitted[0].verification.method, "email link and one-time code");
  const actions = (await portal.status("EX1")).history.map((item) => item.action);
  for (const action of ["link_created", "email_sent", "code_sent", "code_verified", "request_submitted"]) assert.ok(actions.includes(action), action);
});

test("the approver is picked by ID, and a shared name gives nobody the right", () => {
  const people = [{ id: "L1", name: "Sam" }, { id: "L2", name: "Sam" }, { id: "L3", name: "Ria" }];
  assert.equal(approverIdOf({ id: "E", assignedTeamLead: "Sam" }, people), "");
  assert.equal(approverIdOf({ id: "E", assignedTeamLead: "Sam", assignedTeamLeadId: "L2" }, people), "L2");
  assert.equal(approverIdOf({ id: "E", assignedTeamLead: "Ria", assignedTeamLeadId: "L2" }, people), "L3");
  assert.equal(approverIdOf({ id: "E", assignedTeamLead: "Not assigned" }, people), "");
});
