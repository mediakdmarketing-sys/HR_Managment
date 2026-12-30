// Monthly work reports against the Firebase EMULATORS (real Firestore, Storage and sign-in checks):
// HR makes a private upload link, the employee sends a PDF without any account, HR reviews it, and
// no link reaches anything but its own employee and month. Fictional people and files only; no
// email is configured, so none can be sent.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { assertEmulatorOnly, hosts } from "./emulatorEnv.js";

import { pdfFile } from "../support/pdf.js";

process.env.DOTENV_CONFIG_PATH = "no-such-env-file";
process.env.FUNCTIONS_EMULATOR = "true";
process.env.APP_URL = "http://localhost:5173";
process.env.IDENTITY_ENCRYPTION_KEY = randomBytes(32).toString("base64");
for (const name of Object.keys(process.env)) if (/^(SMTP_|IMAP_|MAIL_FROM|RECRUITMENT_EMAIL_)/.test(name)) delete process.env[name];
const { firestore, firebaseAuth, storageBucket } = await import("../../config/firebase.js");
await assertEmulatorOnly({ firestore, firebaseAuth });
const { app } = await import("../../index.js");

const PASSWORD = "Test-pass-12345";
const tokens = {};
let server; let base;

const emailOf = (id) => `${id.toLowerCase()}@example.test`;
const signIn = async (email) => (await (await fetch(`http://${hosts.auth}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
})).json()).idToken;
const hrPerson = async (id, extra = {}) => {
  const user = await firebaseAuth.createUser({ email: emailOf(id), password: PASSWORD });
  await firestore.collection("employees").doc(id).set({ name: `Fictional ${id}`, email: emailOf(id), role: "HR", status: "Active", uid: user.uid, ...extra });
  tokens[id] = await signIn(emailOf(id));
};
const employee = (id, extra = {}) => firestore.collection("employees").doc(id).set({ name: `Fictional ${id}`, email: emailOf(id), role: "Employee", status: "Active", ...extra });

const call = async (method, path, who, body) => {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: { ...(who ? { Authorization: `Bearer ${tokens[who]}` } : {}), "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const type = response.headers.get("content-type") || "";
  const json = type.includes("json") ? await response.json() : null;
  return { status: response.status, headers: response.headers, json, bytes: type.includes("pdf") ? Buffer.from(await response.arrayBuffer()) : null };
};
const pdf = (marker) => pdfFile({ marker });
const file = (marker) => ({ fileName: "February report.pdf", fileType: "application/pdf", fileBase64: `data:application/pdf;base64,${pdf(marker).toString("base64")}` });
const stored = async (id) => (await firestore.collection("workReports").doc(id).get()).data();
const makeLink = async (body, who = "LKHR") => call("POST", "/work-reports/upload-links", who, body);
const tokenOf = (link) => new URL(link).hash.replace("#t=", "");
const check = (token) => call("POST", "/report-upload/check", null, { token });
const upload = (token, extra = {}) => call("POST", "/report-upload", null, { token, ...file("first"), ...extra });
const FEBRUARY = "LKEMP1_2026-02";
const links = {};

before(async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/demo-hrms-test/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`http://${hosts.auth}/emulator/v1/projects/demo-hrms-test/accounts`, { method: "DELETE" });
  await hrPerson("LKHR");
  await hrPerson("LKHR2");
  await hrPerson("LKLIMITED", { permissions: ["payroll"] });
  await employee("LKEMP1");
  await employee("LKEMP2");
  await employee("LKGONE", { status: "Not Active" });
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test("only HR with the reports permission can make, list or turn off links", async () => {
  const body = { employeeId: "LKEMP1", month: 2, year: 2026 };
  assert.equal((await makeLink(body, null)).status, 401);
  assert.equal((await makeLink(body, "LKLIMITED")).status, 403);
  assert.equal((await call("GET", "/work-reports/upload-links?employeeId=LKEMP1")).status, 401);
  assert.equal((await call("GET", "/work-reports/upload-links?employeeId=LKEMP1", "LKLIMITED")).status, 403);
  assert.equal((await call("DELETE", `/work-reports/upload-links/${FEBRUARY}`, "LKLIMITED")).status, 403);
  assert.equal((await makeLink({ ...body, employeeId: "LKGONE" })).status, 404, "not for someone who has left");
  assert.equal((await makeLink({ ...body, employeeId: "nobody" })).status, 404);
  for (const days of [0, 61, 2.5]) assert.equal((await makeLink({ ...body, days })).status, 400, `days=${days}`);
  assert.equal((await makeLink({ ...body, month: 13 })).status, 400);
});

test("a link is long, random, shown once and stored only as a hash", async () => {
  const made = await makeLink({ employeeId: "LKEMP1", month: 2, year: 2026 });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  assert.match(made.json.data.link, /^http:\/\/localhost:5173\/report-upload#t=[A-Za-z0-9_-]{43}$/);
  assert.equal(made.json.data.emailed, false);
  links.first = tokenOf(made.json.data.link);
  const record = (await firestore.collection("reportUploadLinks").doc(FEBRUARY).get()).data();
  assert.equal(record.tokenHash, createHash("sha256").update(links.first).digest("hex"));
  assert.equal(JSON.stringify(record).includes(links.first), false);
  const days = (Date.parse(record.expiresAt) - Date.parse(record.createdAt)) / 86_400_000;
  assert.equal(days, 14);
  const listed = await call("GET", "/work-reports/upload-links?employeeId=LKEMP1", "LKHR");
  assert.equal(listed.json.data.length, 1);
  assert.equal("tokenHash" in listed.json.data[0], false);
  assert.equal(JSON.stringify(listed.json).includes(links.first), false);
});

test("a new link for the same month turns the earlier one off; wrong, expired and turned-off links look the same", async () => {
  const made = await makeLink({ employeeId: "LKEMP1", month: 2, year: 2026 });
  links.current = tokenOf(made.json.data.link);
  assert.notEqual(links.current, links.first);
  const answers = [await check(links.first), await check(randomBytes(32).toString("base64url")), await check("../x"), await check(undefined)];
  const march = await makeLink({ employeeId: "LKEMP1", month: 3, year: 2026 });
  await firestore.collection("reportUploadLinks").doc("LKEMP1_2026-03").update({ expiresAt: new Date(Date.now() - 1000).toISOString() });
  answers.push(await check(tokenOf(march.json.data.link)));
  const april = await makeLink({ employeeId: "LKEMP1", month: 4, year: 2026 });
  assert.equal((await call("DELETE", "/work-reports/upload-links/LKEMP1_2026-04", "LKHR")).json.data.state, "revoked");
  answers.push(await check(tokenOf(april.json.data.link)), await upload(tokenOf(april.json.data.link)));
  for (const answer of answers) {
    assert.equal(answer.status, 404);
    assert.equal(answer.json.message, answers[0].json.message);
  }
  assert.equal(await stored("LKEMP1_2026-04"), undefined);
});

test("the link shows only the name, month and state", async () => {
  const seen = await check(links.current);
  assert.equal(seen.status, 200, JSON.stringify(seen.json));
  assert.deepEqual(Object.keys(seen.json.data).sort(), ["employeeName", "expiresAt", "month", "state", "year"]);
  assert.deepEqual([seen.json.data.employeeName, seen.json.data.month, seen.json.data.year, seen.json.data.state], ["Fictional LKEMP1", 2, 2026, "open"]);
});

test("the employee uploads without signing in: stored privately for that employee and month, once", async () => {
  assert.equal((await upload(links.current, { fileName: "x.pdf", fileBase64: `data:application/pdf;base64,${Buffer.from("MZ not a pdf").toString("base64")}` })).status, 400);
  assert.equal((await upload(links.current, { fileName: "x.docx" })).status, 400);
  assert.equal(await stored(FEBRUARY), undefined);

  const scripted = pdfFile({ catalog: "/OpenAction <</S/JavaScript/JS(app.alert(1))>>" }).toString("base64");
  const refused = await upload(links.current, { fileName: "x.pdf", fileBase64: `data:application/pdf;base64,${scripted}` });
  assert.equal(refused.status, 400, "a PDF with a script");
  assert.match(refused.json.message, /scripts/);
  assert.equal(await stored(FEBRUARY), undefined);

  // Anything else in the request is ignored: the link alone says whose report this is.
  const sent = await upload(links.current, { note: "All done", employeeId: "LKEMP2", month: 5, status: "Approved" });
  assert.equal(sent.status, 201, JSON.stringify(sent.json));
  assert.deepEqual(Object.keys(sent.json.data).sort(), ["employeeName", "fileName", "month", "submittedAt", "year"]);
  const record = await stored(FEBRUARY);
  assert.deepEqual([record.employeeId, record.month, record.status, record.source, record.summary], ["LKEMP1", 2, "Submitted", "employee", "All done"]);
  assert.match(record.storagePath, /^employees\/LKEMP1\/documents\/work-reports\//);
  assert.deepEqual((await storageBucket.file(record.storagePath).download())[0], pdf("first"));

  assert.equal((await upload(links.current, file("again"))).status, 409);
  assert.equal((await check(links.current)).json.data.state, "submitted");
  assert.equal((await firestore.collection("workReports").where("employeeId", "==", "LKEMP1").get()).size, 1);
  assert.equal((await makeLink({ employeeId: "LKEMP1", month: 2, year: 2026 })).status, 409, "no new link while a report is on file");
  const notices = (await firestore.collection("notifications").where("entityId", "==", FEBRUARY).get()).docs.map((doc) => doc.data().recipientEmployeeId).sort();
  assert.deepEqual(notices, ["LKHR", "LKHR2"], "only reviewers are told");
});

test("two uploads at the same moment keep one report and its file", async () => {
  const made = await makeLink({ employeeId: "LKEMP2", month: 2, year: 2026 });
  const token = tokenOf(made.json.data.link);
  const results = await Promise.all([upload(token, file("one")), upload(token, file("two"))]);
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
  const record = await stored("LKEMP2_2026-02");
  const [bytes] = await storageBucket.file(record.storagePath).download();
  assert.ok(bytes.equals(pdf("one")) || bytes.equals(pdf("two")));
  const [files] = await storageBucket.getFiles({ prefix: "employees/LKEMP2/documents/work-reports/" });
  assert.equal(files.length, 1, "the refused upload leaves no file behind");
});

test("HR reviews; a requested correction is uploaded through the link and the earlier PDF is kept", async () => {
  const review = (who, body) => call("PATCH", `/work-reports/${FEBRUARY}/review`, who, body);
  assert.equal((await review(null, { status: "Approved" })).status, 401);
  assert.equal((await review("LKLIMITED", { status: "Approved" })).status, 403);
  assert.equal((await call("PATCH", `/work-reports/${FEBRUARY}`, "LKHR", { summary: "rewritten" })).status, 403);
  assert.equal((await call("DELETE", `/work-reports/${FEBRUARY}`, "LKHR")).status, 400);
  assert.equal((await review("LKHR", { status: "Under Review" })).status, 200);
  assert.equal((await review("LKHR", { status: "Needs Revision", reviewComments: "Add the hours." })).status, 200);

  const seen = (await check(links.current)).json.data;
  assert.deepEqual([seen.state, seen.reviewComments], ["correction", "Add the hours."]);
  const oldPath = (await stored(FEBRUARY)).storagePath;
  assert.equal((await upload(links.current, file("second"))).status, 201);
  const record = await stored(FEBRUARY);
  assert.equal(record.status, "Submitted");
  assert.equal(record.previousFiles.length, 1);
  assert.equal(record.previousFiles[0].storagePath, oldPath);
  assert.equal((await storageBucket.file(oldPath).exists())[0], true);

  assert.equal((await review("LKHR", { status: "Approved" })).status, 200);
  const listed = (await call("GET", "/work-reports?employeeId=LKEMP1", "LKHR")).json.data[0];
  assert.equal(JSON.stringify(listed).includes("employees/LKEMP1"), false, "storage paths are not sent");
  assert.equal(listed.previousVersions.length, 1);
  const download = await call("GET", `/work-reports/${FEBRUARY}/file`, "LKHR");
  assert.deepEqual(download.bytes, pdf("second"));
  assert.match(download.headers.get("content-disposition"), /^attachment;/);
  assert.deepEqual((await call("GET", `/work-reports/${FEBRUARY}/file?version=0`, "LKHR")).bytes, pdf("first"));
  assert.equal((await call("GET", `/work-reports/${FEBRUARY}/file?version=7`, "LKHR")).status, 404);
  assert.equal((await call("GET", `/work-reports/${FEBRUARY}/file`)).status, 401);
  assert.equal((await upload(links.current, file("after approval"))).status, 409);
});

test("approval is final; a rejected report can be reopened and HR may put the corrected PDF on file", async () => {
  // Rejecting needs a written reason (QA W-3); reopening a rejected report does not.
  const review = (status) => call("PATCH", `/work-reports/${FEBRUARY}/review`, "LKHR", { status, ...(status === "Rejected" ? { reviewComments: "Pages are missing" } : {}) });
  assert.equal((await review("Needs Revision")).status, 400);
  // Back to a submitted state so it can be rejected.
  await firestore.collection("workReports").doc(FEBRUARY).update({ status: "Submitted" });
  assert.equal((await review("Rejected")).status, 200);
  assert.equal((await upload(links.current, file("after rejection"))).status, 409);
  assert.equal((await review("Needs Revision")).status, 200);
  assert.equal((await call("PATCH", `/work-reports/${FEBRUARY}`, "LKHR", { summary: "HR words" })).status, 400, "the employee's text is not rewritten");
  assert.equal((await call("PATCH", `/work-reports/${FEBRUARY}`, "LKHR", { summary: "HR words", file: file("from HR") })).status, 200);
  const record = await stored(FEBRUARY);
  assert.equal(record.summary, "All done");
  assert.equal(record.previousFiles.length, 2);
  assert.equal((await call("PATCH", `/work-reports/${FEBRUARY}/submit`, "LKHR")).status, 200);
  assert.equal((await review("Approved")).status, 200);
});

test("HR uploads a report directly; a link cannot replace it, and nobody reviews their own", async () => {
  const added = await call("POST", "/work-reports", "LKHR", { employeeId: "LKEMP1", month: 1, year: 2026, file: file("by HR") });
  assert.equal(added.status, 201, JSON.stringify(added.json));
  assert.equal((await makeLink({ employeeId: "LKEMP1", month: 1, year: 2026 })).status, 409);
  const { id } = added.json.data;
  assert.equal((await call("PATCH", `/work-reports/${id}/submit`, "LKHR")).status, 200);
  assert.equal((await call("PATCH", `/work-reports/${id}/review`, "LKHR", { status: "Approved" })).status, 200);

  const own = await call("POST", "/work-reports", "LKHR", { employeeId: "LKHR", month: 1, year: 2026, summary: "My own month" });
  assert.equal((await call("PATCH", `/work-reports/${own.json.data.id}/submit`, "LKHR")).status, 200);
  assert.equal((await call("PATCH", `/work-reports/${own.json.data.id}/review`, "LKHR", { status: "Approved" })).status, 403);
  assert.equal((await call("PATCH", `/work-reports/${own.json.data.id}/review`, "LKHR2", { status: "Approved" })).status, 200);
});

test("one list shows every employee's reports that are waiting for review", async () => {
  const waiting = await call("POST", "/work-reports", "LKHR", { employeeId: "LKEMP2", month: 7, year: 2026, summary: "July" });
  const listed = async () => (await call("GET", "/work-reports?status=pending", "LKHR")).json.data;
  assert.equal((await listed()).some((report) => report.id === waiting.json.data.id), false, "a draft is not waiting");
  assert.equal((await call("PATCH", `/work-reports/${waiting.json.data.id}/submit`, "LKHR")).status, 200);
  const rows = await listed();
  // Exactly what the database holds as waiting, each once, whoever it belongs to.
  const expected = (await firestore.collection("workReports").get()).docs
    .filter((doc) => ["Submitted", "Under Review"].includes(doc.data().status)).map((doc) => doc.id).sort();
  assert.deepEqual(rows.map((report) => report.id).sort(), expected);
  const mine = rows.find((report) => report.id === waiting.json.data.id);
  assert.equal(mine.employeeName, "Fictional LKEMP2");
  assert.equal(rows.some((report) => "storagePath" in report), false);
  assert.equal((await call("GET", "/work-reports?status=nonsense", "LKHR")).status, 400);
  assert.equal((await call("GET", "/work-reports?status=pending")).status, 401);
  assert.equal((await call("PATCH", `/work-reports/${waiting.json.data.id}/review`, "LKHR", { status: "Approved" })).status, 200);
  assert.equal((await listed()).some((report) => report.id === waiting.json.data.id), false, "approved reports leave the list");
});

test("too large a request is turned away, and a link stops after repeated refused files", async () => {
  const made = await makeLink({ employeeId: "LKEMP1", month: 8, year: 2026 });
  const token = tokenOf(made.json.data.link);
  assert.equal((await call("POST", "/report-upload/check", null, { token, padding: "x".repeat(5000) })).status, 413);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    assert.equal((await upload(token, { fileName: "x.docx" })).status, 400, `attempt ${attempt}`);
  }
  assert.equal((await upload(token)).status, 404, "even a good file is now refused");
  const listed = (await call("GET", "/work-reports/upload-links?employeeId=LKEMP1", "LKHR")).json.data;
  assert.equal(listed.find((link) => link.month === 8).state, "blocked");
  const again = await makeLink({ employeeId: "LKEMP1", month: 8, year: 2026 });
  assert.equal((await check(tokenOf(again.json.data.link))).status, 200, "a new link starts again");
});

test("deactivating an employee ends their link at once", async () => {
  const made = await makeLink({ employeeId: "LKEMP2", month: 6, year: 2026 });
  const token = tokenOf(made.json.data.link);
  assert.equal((await check(token)).status, 200);
  await firestore.collection("employees").doc("LKEMP2").update({ status: "Not Active" });
  assert.equal((await check(token)).status, 404);
  assert.equal((await upload(token)).status, 404);
  assert.equal(await stored("LKEMP2_2026-06"), undefined);
});

test("the audit log records links and submissions without the link itself", async () => {
  const entries = (await firestore.collection("employeeAuditLog").get()).docs.map((doc) => doc.data());
  const actions = new Set(entries.map((entry) => entry.action));
  for (const action of ["WORK_REPORT_LINK_CREATED", "WORK_REPORT_LINK_REVOKED", "WORK_REPORT_SUBMITTED", "WORK_REPORT_FILE_REPLACED", "WORK_REPORT_APPROVED"]) {
    assert.ok(actions.has(action), action);
  }
  assert.equal(JSON.stringify(entries).includes(links.current), false);
});
