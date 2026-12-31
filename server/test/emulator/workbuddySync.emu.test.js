// WorkBuddy's employees and attendance received through the real route, against the emulators.
// Every name and email is made up.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

const KEY = "test-only-sync-key-0123456789-abcdefgh";
process.env.INTEGRATION_API_KEY = KEY;

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { default: router } = await import("../../routes/integration.route.js");
const { updateRecord, deleteRecord } = await import("../../services/attendanceRecordService.js");
const { updateUserService } = await import("../../services/userService.js");
const { default: express } = await import("express");
const { clock } = await import("../../services/workbuddySyncService.js");
// The records below are dated in 2027.
clock.now = () => Date.parse("2027-12-31T00:00:00Z");

const HR = { id: "HR1", name: "Hana Admin" };
let server; let base;

before(async () => {
  await assertEmulatorOnly({ firestore, firebaseAuth });
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await firestore.collection("employees").doc("EMP001").set({ name: "Quin Clean", email: "quin@example.test", role: "Employee", department: "SEO", status: "Active", joiningDate: "2026-06-01", designation: "Writer" });
  await firestore.collection("employees").doc("HR1").set({ name: "Hana Admin", email: "hana@example.test", role: "HR", department: "Admin", status: "Active" });
  const app = express();
  app.use("/api/integration", router);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/integration`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const send = async (path, body, key = KEY) => {
  const response = await fetch(`${base}/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
  return { status: response.status, ...(await response.json()) };
};
const person = (extra = {}) => ({ externalId: "wb-quin", employeeCode: "KD-001", name: "Quin Clean", email: "QUIN@example.test", department: "SEO", status: "active", ...extra });
const day = (extra = {}) => ({ externalId: "wb-quin", date: "2027-01-04", clockIn: "2027-01-04T14:00:00Z", clockOut: "2027-01-05T00:00:00Z", workedSeconds: 32401, breakSeconds: 3599, overtimeSeconds: 1, approvedOvertimeSeconds: 0, overtimeStatus: "pending", ...extra });
const employee = async (id) => (await firestore.collection("employees").doc(id).get()).data();
const record = async (id) => (await firestore.collection("attendanceRecords").doc(id).get()).data();
const count = async (name) => (await firestore.collection(name).get()).size;

test("a wrong, missing or unset key is refused and nothing is saved", async () => {
  assert.equal((await send("employees", { employees: [person()] }, "wrong")).status, 401);
  assert.equal((await send("attendance", { records: [day()] }, "")).status, 401);
  process.env.INTEGRATION_API_KEY = "short";
  assert.equal((await send("employees", { employees: [person()] }, "short")).status, 401);
  process.env.INTEGRATION_API_KEY = KEY;
  assert.equal((await employee("EMP001")).workbuddy, undefined);
  assert.equal((await send("employees", { employees: [] })).status, 400);
  assert.equal((await send("attendance", { records: Array(201).fill(day()) })).status, 400);
});

test("an existing employee is linked by email, a new one is added, and repeats add nobody", async () => {
  const items = [person(), person({ externalId: "wb-nila", name: "Nila Fictional", email: "nila@example.test", department: "SEO" })];
  assert.deepEqual([(await send("employees", { employees: items })).saved, (await send("employees", { employees: items })).saved], [2, 2]);
  assert.equal(await count("employees"), 3);
  const quin = await employee("EMP001");
  assert.deepEqual([quin.workbuddy.externalId, quin.joiningDate, quin.designation, quin.role], ["wb-quin", "2026-06-01", "Writer", "Employee"]);
  const nila = (await firestore.collection("employees").where("workbuddy.externalId", "==", "wb-nila").get()).docs[0].data();
  assert.deepEqual([nila.role, nila.status, nila.uid], ["Employee", "Active", undefined]);
  const bad = await send("employees", { employees: [person({ externalId: "wb-x", email: "not-an-email" })] });
  assert.equal(bad.failed.length, 1);
});

test("a person without a department, or with one HRMS does not list, is added for HR to assign", async () => {
  const items = [
    person({ externalId: "wb-none", name: "Noor Nodept", email: "noor@example.test", department: "" }),
    person({ externalId: "wb-odd", name: "Odd Dept", email: "odd@example.test", department: "Space Station" }),
  ];
  const added = await send("employees", { employees: items });
  assert.deepEqual([added.saved, added.failed], [2, []]);
  const found = async (id) => (await firestore.collection("employees").where("workbuddy.externalId", "==", id).get()).docs[0];
  const none = await found("wb-none");
  assert.deepEqual([none.data().department, (await found("wb-odd")).data().department], ["", ""]);
  // HR chooses one, and a later send leaves it alone.
  await updateUserService(none.id, { department: "Admin" }, "Hana Admin");
  await send("employees", { employees: [{ ...items[0], department: "SEO" }] });
  assert.equal((await found("wb-none")).data().department, "Admin");
  // WorkBuddy setting a listed one fills a department nobody chose.
  await send("employees", { employees: [{ ...items[1], department: "seo" }] });
  assert.equal((await found("wb-odd")).data().department, "SEO");
  for (const id of ["wb-none", "wb-odd"]) await (await found(id)).ref.delete();
});

test("WorkBuddy's later changes apply, but not over what HR changed", async () => {
  await updateUserService("EMP001", { name: "Quin C. Clean" }, "Hana Admin");
  await send("employees", { employees: [person({ name: "Quin Renamed", status: "inactive" })] });
  const quin = await employee("EMP001");
  assert.deepEqual([quin.name, quin.status, quin.workbuddy.name], ["Quin C. Clean", "Not Active", "Quin Renamed"]);
  await send("employees", { employees: [person({ status: "active" })] });
  assert.equal((await employee("EMP001")).status, "Active");
});

test("attendance becomes a New York day with exact seconds, once", async () => {
  assert.equal((await send("attendance", { records: [day()] })).saved, 1);
  assert.equal((await send("attendance", { records: [day()] })).saved, 1);
  const saved = await record("EMP001_2027-01-04");
  assert.deepEqual([saved.clockIn, saved.attendanceStatus, saved.version, saved.calculation.productiveSeconds, saved.calculation.result], [saved.clockIn, "Present", 0, 32401, "full_day"]);
  assert.match(saved.clockIn, /9:00/);
  assert.deepEqual(saved.calculation.review, []);
  assert.equal(await count("attendanceAuditLog"), 1);
});

test("an open shift is filled in when the clock out arrives", async () => {
  await send("attendance", { records: [day({ date: "2027-01-05", clockIn: "2027-01-05T14:00:00Z", clockOut: null, workedSeconds: 0 })] });
  assert.equal((await record("EMP001_2027-01-05")).attendanceStatus, "No clock out");
  await send("attendance", { records: [day({ date: "2027-01-05", clockIn: "2027-01-05T14:00:00Z", clockOut: "2027-01-05T23:00:00Z", workedSeconds: 28800 })] });
  const saved = await record("EMP001_2027-01-05");
  assert.deepEqual([saved.attendanceStatus, saved.version, saved.calculation.shortfallSeconds], ["Present", 1, 3600]);
});

test("HR's adjustment stays; WorkBuddy's values are kept beside it", async () => {
  const before = await record("EMP001_2027-01-05");
  await updateRecord("EMP001_2027-01-05", { values: { productiveSource: "9:00", breakSource: "0:00" }, version: before.version }, HR);
  const reply = await send("attendance", { records: [day({ date: "2027-01-05", clockIn: "2027-01-05T14:00:00Z", clockOut: "2027-01-05T22:00:00Z", workedSeconds: 25200 })] });
  assert.equal(reply.saved, 1);
  const saved = await record("EMP001_2027-01-05");
  assert.deepEqual([saved.productiveSource, saved.workbuddy.workedSeconds], ["9:00", 25200]);
});

test("a day entered in HRMS is never taken over, however often WorkBuddy sends it", async () => {
  await firestore.collection("attendanceRecords").doc("EMP001_2027-01-08").set({ employeeId: "EMP001", date: "2027-01-08", attendanceStatus: "Absent", recordType: "dailyDetailed" });
  for (const workedSeconds of [28800, 30000]) {
    await send("attendance", { records: [day({ date: "2027-01-08", clockIn: "2027-01-08T14:00:00Z", clockOut: "2027-01-08T23:00:00Z", workedSeconds })] });
  }
  const saved = await record("EMP001_2027-01-08");
  assert.deepEqual([saved.attendanceStatus, saved.workbuddy.workedSeconds], ["Absent", 30000]);
});

test("a day HR deleted stays deleted, a paid month is closed, and bad items are reported", async () => {
  const stored = await record("EMP001_2027-01-04");
  await deleteRecord("EMP001_2027-01-04", { version: stored.version, reason: "Entered for the wrong person" }, HR);
  await firestore.collection("payrollRecords").doc("EMP001_2027-02").set({ employeeId: "EMP001", period: "2027-02", paymentStatus: "Paid" });
  const reply = await send("attendance", { records: [
    day({ workedSeconds: 30000 }),
    day({ date: "2027-02-01", clockIn: "2027-02-01T14:00:00Z", clockOut: "2027-02-01T23:00:00Z", workedSeconds: 32400 }),
    day({ date: "2026-12-31", clockIn: "2026-12-31T14:00:00Z", clockOut: "2026-12-31T23:00:00Z" }),
    day({ externalId: "wb-nobody" }),
    day({ date: "2027-01-06", clockIn: "2027-01-07T14:00:00Z", clockOut: "2027-01-07T23:00:00Z" }),
  ] });
  assert.deepEqual([reply.status, reply.saved, reply.failed.length], [200, 0, 5]);
  assert.equal(await record("EMP001_2027-01-04"), undefined);
});

test("a company holiday is paid, asks for no attendance, and the month shows what is missing", async () => {
  const { addCompanyHoliday, removeCompanyHoliday, listCompanyHolidays } = await import("../../services/companyHolidayService.js");
  const { createPayrollReadinessService } = await import("../../services/payrollReadinessService.js");
  const database = { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) };
  const salary = { amount: "26000", currency: "LKR", termId: "t", termVersion: 1 };
  const service = createPayrollReadinessService({ database, terms: { payrollEligibility: async () => ({ ok: true, blockers: [], salary }) } });
  const month = async () => (await service.readiness("2027-03")).employees.find((item) => item.id === "EMP001");

  const before = await month();
  assert.equal(before.warnings.some((item) => item.code === "ATTENDANCE_MISSING"), false, "a month still to come has nothing missing");
  await assert.rejects(addCompanyHoliday({ date: "2027-03-07", name: "A Sunday" }, HR), /Sunday/);
  await assert.rejects(addCompanyHoliday({ date: "2026-12-30", name: "Too early" }, HR), /from 2027-01/);
  await firestore.collection("payrollRecords").doc("EMP001_2027-03").set({ employeeId: "EMP001", period: "2027-03", paymentStatus: "Pending", source: "system" });
  await addCompanyHoliday({ date: "2027-03-08", name: "Office closed" }, HR);
  await assert.rejects(addCompanyHoliday({ date: "2027-03-08", name: "Again" }, HR), /already/);
  assert.deepEqual((await listCompanyHolidays()).holidays, [{ date: "2027-03-08", name: "Office closed" }]);
  assert.match((await firestore.collection("payrollRecords").doc("EMP001_2027-03").get()).data().recalculationRequired.reason, /Company holidays/);
  const calculated = (await service.evaluate({ id: "EMP001", ...(await employee("EMP001")) }, "2027-03")).calculation;
  assert.equal(calculated.days.find((item) => item.date === "2027-03-08").effect, "paid_leave");
  assert.equal(calculated.earnedToDate, undefined, "never saved with a payroll");
  assert.ok(before.missingDetails.some((item) => item.startsWith("bank details")));
  // Not yet 3 months on the day: unpaid, and not reported as attendance that failed to arrive.
  const newcomer = { id: "EMP001", ...(await employee("EMP001")), joiningDate: "2027-02-01" };
  const early = (await service.evaluate(newcomer, "2027-03")).calculation.days.find((item) => item.date === "2027-03-08");
  assert.deepEqual([early.effect, early.reason], ["unpaid_leave", "Company holiday: paid after 3 completed months."]);
  await removeCompanyHoliday("2027-03-08", HR);
  assert.deepEqual((await listCompanyHolidays()).holidays, []);
});

const leave = (id, date, extra = {}) => ({ externalRequestId: id, externalId: "wb-quin", type: "vacation", startDate: date, endDate: date, days: 1, reason: "Fictional", status: "approved", approvedAt: "2027-05-01T10:00:00Z", approvedBy: "Lead Person", ...extra });

test("approved leave is paid by HRMS's own rules, and a cancel takes it back", async () => {
  const { createPayrollReadinessService } = await import("../../services/payrollReadinessService.js");
  const database = { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) };
  const service = createPayrollReadinessService({ database, terms: { payrollEligibility: async () => ({ ok: true, blockers: [], salary: { amount: "26000", currency: "LKR", termId: "t", termVersion: 1 } }) } });
  const month = async () => Object.fromEntries((await service.evaluate({ id: "EMP001", ...(await employee("EMP001")) }, "2027-07")).calculation.days.map((item) => [item.date, item.effect]));
  const items = [
    leave("v1", "2027-07-05"), leave("v2", "2027-07-06"), leave("v3", "2027-07-07"),
    leave("s1", "2027-07-08", { type: "sick" }),
    // Approved on the day itself: too late for a paid day.
    leave("late", "2027-07-09", { approvedAt: "2027-07-09T15:00:00Z" }),
  ];
  assert.deepEqual([(await send("leave", { requests: items })).saved, (await send("leave", { requests: items })).saved], [5, 5]);
  assert.equal(await count("leaveRequests"), 5);
  const days = await month();
  assert.deepEqual(["2027-07-05", "2027-07-06", "2027-07-07", "2027-07-08", "2027-07-09"].map((date) => days[date]),
    ["paid_leave", "paid_leave", "unpaid_leave", "unpaid_leave", "unpaid_leave"]);

  await send("leave", { requests: [leave("v1", "2027-07-05", { status: "cancelled" }), leave("never", "2027-07-12", { status: "cancelled" })] });
  assert.equal((await firestore.collection("leaveRequests").doc("workbuddy_v1").get()).data().status, "Cancelled");
  assert.equal((await month())["2027-07-07"], "paid_leave", "the cancelled day frees a cultural day");

  const bad = await send("leave", { requests: [
    leave("o1", "2027-07-06"),
    leave("h1", "2027-07-13", { endDate: "2027-07-14", days: 0.5 }),
    leave("a1", "2027-07-15", { approvedAt: "" }),
    leave("t1", "2027-07-16", { type: "holiday" }),
    leave("p1", "2027-02-02"),
  ] });
  assert.deepEqual([bad.saved, bad.failed.length], [0, 5]);
});

test("a shift that has not happened yet is refused", async () => {
  const before = await count("attendanceRecords");
  clock.now = () => Date.parse("2027-08-02T15:00:00Z");
  const sent = await send("attendance", { records: [
    day({ date: "2027-08-03", clockIn: "2027-08-03T14:00:00Z", clockOut: null }),
    day({ date: "2027-08-02", clockIn: "2027-08-02T14:00:00Z", clockOut: "2027-08-02T22:00:00Z", workedSeconds: 3600, breakSeconds: 0 }),
  ] });
  assert.deepEqual([sent.saved, sent.failed.length], [0, 2]);
  assert.match(sent.failed[0].reason, /future/);
  assert.equal(await count("attendanceRecords"), before);
});

test("a person deleted in WorkBuddy is only marked, for HR to decide", async () => {
  const { keepAfterWorkbuddyRemovalService } = await import("../../services/userService.js");
  const gone = (id) => ({ externalId: id, status: "removed", removedAt: "2027-08-01T10:00:00Z" });
  await send("employees", { employees: [person({ externalId: "wb-gone", name: "Gale Gone", email: "gale@example.test" })] });
  const find = async () => (await firestore.collection("employees").where("email", "==", "gale@example.test").get()).docs[0];
  const reply = await send("employees", { employees: [gone("wb-gone"), gone("wb-never-sent")] });
  assert.deepEqual([reply.saved, reply.failed], [2, []]);
  const marked = (await find()).data();
  assert.deepEqual([marked.status, marked.workbuddyRemoval], ["Active", { removedAt: "2027-08-01T10:00:00.000Z", decision: "" }]);
  // "Keep" is remembered, and sending the removal again does not ask again.
  await keepAfterWorkbuddyRemovalService((await find()).id, HR);
  await send("employees", { employees: [gone("wb-gone")] });
  assert.equal((await find()).data().workbuddyRemoval.decision, "kept");
  // Made again in WorkBuddy with the same email: linked to the same HRMS employee.
  const again = await send("employees", { employees: [person({ externalId: "wb-gone-2", name: "Gale Gone", email: "gale@example.test" })] });
  assert.deepEqual([again.saved, (await find()).data().workbuddy.externalId, (await find()).data().workbuddyRemoval], [1, "wb-gone-2", null]);
  await (await find()).ref.delete();
});

test("two half days of one date are both taken, a third is not, and payroll counts one day", async () => {
  const { classifyLeave, leaveByDate } = await import("../../utils/leaveEntitlement.js");
  await send("employees", { employees: [person({ externalId: "wb-half", name: "Hal Half", email: "half@example.test" })] });
  const half = (id) => ({ externalRequestId: id, externalId: "wb-half", type: "sick", startDate: "2027-03-02", endDate: "2027-03-02", days: 0.5, status: "approved", approvedAt: "2027-02-20T10:00:00Z", approvedBy: "Lead" });
  assert.deepEqual((await send("leave", { requests: [half("h1"), half("h2")] })).failed, []);
  assert.equal((await send("leave", { requests: [half("h3")] })).failed.length, 1);
  assert.equal((await send("leave", { requests: [{ ...half("h4"), days: 1 }] })).failed.length, 1);
  const mine = (await firestore.collection("leaveRequests").get()).docs.map((doc) => ({ id: doc.id, ...doc.data() })).filter((item) => ["h1", "h2"].includes(item.externalRequestId));
  const [day, ...rest] = leaveByDate(classifyLeave({ requests: mine, joiningDate: "2026-01-01" }));
  assert.deepEqual([rest.length, day.fraction, day.paid, day.payFraction], [0, 1, false, 1]);
  // One paid half and one unpaid half: only the paid half is paid.
  const [mixed] = leaveByDate([{ date: "2027-03-02", requestId: "a", type: "a", fraction: 0.5, paid: true, reason: "" }, { date: "2027-03-02", requestId: "b", type: "b", fraction: 0.5, paid: false, reason: "" }]);
  assert.deepEqual([mixed.fraction, mixed.paid, mixed.payFraction], [1, true, 0.5]);
});
