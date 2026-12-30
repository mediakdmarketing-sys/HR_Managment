// Access to the salary routes, through the REAL route file.
//
// salaryTerms.test.js builds its own small Express app. This file instead loads the actual
// routes/salary.route.js with its real sign-in check (authMiddleware), role check and payroll
// permission check, on an in-memory database. Only the Firebase connection is replaced:
//   - firebaseAuth.verifyIdToken answers from a table of fictional sign-in tokens;
//   - firestore is the in-memory fake, so nothing real is read or written.
// Fictional people and figures only. The 30,000 / 40,000 salaries are test data.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import express from "express";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const COLLECTIONS = ["employees", "salaryTerms", "salaryAuditLog", "salaryDocuments", "employmentContracts", "payrollRecords", "leaveTerms", "leaveTermsAuditLog", "personnelDocuments"];
const registerEntry = (over = {}) => ({
  type: "employmentContract", reference: "EC-2026-04", issueDate: "2026-12-10", effectiveDate: "2026-12-01", signedStatus: "signed", signedOn: "2026-12-11", validity: "valid",
  identityConfirmed: true, relationship: { kind: "standalone" }, salaryLines: [{ fromMonth: "2026-12", amount: 45000, currency: "LKR", allInclusive: "yes" }], ...over,
});
const leaveTermsEntry = () => ({ effectiveFrom: "2026-11-05", document: { type: "offerLetter", reference: "OL-2026-001", issueDate: "2026-11-05" }, eligibleAfterMonths: 3, fixedHolidays: [], paidLeave: [{ leaveType: "Annual Leave", daysPerYear: 14 }], note: "", confirmed: true });
const offerLetter = { type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-2026-001", issueDate: "2026-11-05", documentDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "" };
const NOTE = "Reviewed the contract change against the signed offer letter";

// Sign-in tokens -> what Firebase would say about them (uid), and the staff record behind each uid.
const TOKENS = {
  "token-hr-payroll": { uid: "u-hr-payroll" },
  "token-hr-all": { uid: "u-hr-all" },
  "token-hr-nopayroll": { uid: "u-hr-nopayroll" },
  "token-hr-nothing": { uid: "u-hr-nothing" },
  "token-finance": { uid: "u-finance" },
  "token-employee": { uid: "u-employee" },
};
const people = () => ({
  // No permissions list at all means "every HR permission" (an older or owner account).
  "S1": { uid: "u-hr-all", name: "Fictional HR (all)", role: "HR", status: "Active" },
  "S2": { uid: "u-hr-payroll", name: "Fictional HR (payroll)", role: "HR", status: "Active", permissions: ["payroll", "employees"] },
  "S3": { uid: "u-hr-nopayroll", name: "Fictional HR (no payroll)", role: "HR", status: "Active", permissions: ["employees", "reports"] },
  "S4": { uid: "u-hr-nothing", name: "Fictional HR (empty list)", role: "HR", status: "Active", permissions: [] },
  "S5": { uid: "u-finance", name: "Fictional Finance", role: "Finance", status: "Active" },
  "S6": { uid: "u-employee", name: "Fictional Employee", role: "Employee", status: "Active" },
  "EMP900": { name: "Nila Fictional", role: "Employee", status: "Active" },
});
const contractRecord = (amount, version) => ({
  partyType: "employee", partyId: "EMP900", version, updatedAt: "2026-12-01T00:00:00.000Z",
  contract: { fullName: "Nila Fictional", startDate: "2026-11-05", endDate: "", salaryAmount: amount, currency: "LKR" },
});

let database;
let server;
let base;
let router;

before(async () => {
  database = createFakeFirestore({ employees: people() });
  const firestore = new Proxy({}, { get: (_, key) => database[key] });
  const firebaseAuth = {
    verifyIdToken: async (token) => {
      const decoded = TOKENS[token];
      if (!decoded) throw Object.assign(new Error("bad token"), { code: "auth/argument-error" });
      return { ...decoded, auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: "password" } };
    },
  };
  mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore, firebaseAuth, storageBucket: {}, admin: {} } });
  ({ default: router } = await import("../routes/salary.route.js"));
  const app = express();
  app.use(express.json());
  app.use("/api/salary", router);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/salary`;
});
after(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => { database = createFakeFirestore({ employees: people() }); });

const call = async (token, method, path, body) => {
  const headers = { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, json, text };
};
const HR = "token-hr-payroll";
const snapshot = () => Object.fromEntries(COLLECTIONS.map((name) => [name, database.dump(name)]));
const auditActions = () => Object.values(database.dump("salaryAuditLog")).map((entry) => entry.action);

// A realistic starting state, built through the real route as an authorised HR user:
//   December 40,000  confirmed, and then the contract is edited to 45,000 -> disputed
//   November 30,000  still a candidate that disagrees with the contract
const seedSalaries = async () => {
  database.put("employmentContracts", "c1", contractRecord("40,000.00", 1));
  const dec = await call(HR, "POST", "/employees/EMP900", { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR", inclusiveOfAllowances: true, source: offerLetter });
  assert.equal(dec.status, 201, dec.text);
  const confirmed = await call(HR, "POST", `/terms/${dec.json.data.id}/confirm`, { version: dec.json.data.version, finalized: true });
  assert.equal(confirmed.status, 200, confirmed.text);
  const nov = await call(HR, "POST", "/employees/EMP900", { effectiveFromMonth: "2026-11", amount: 30000, currency: "LKR", inclusiveOfAllowances: true, source: offerLetter });
  assert.equal(nov.status, 201, nov.text);
  database.put("employmentContracts", "c1", contractRecord("45,000.00", 2));
  database.put("payrollRecords", "EMP900_2026-11", { employeeId: "EMP900", period: "2026-11", paymentStatus: "Unpaid" });
  const docA = await call(HR, "POST", "/employees/EMP900/documents", registerEntry());
  assert.equal(docA.status, 201, docA.text);
  const docB = await call(HR, "POST", "/employees/EMP900/documents", registerEntry({ type: "laterAmendment", reference: "AMD-7", issueDate: "2026-12-12" }));
  assert.equal(docB.status, 201, docB.text);
  const list = await call(HR, "GET", "/employees/EMP900");
  assert.equal(list.status, 200, list.text);
  const byMonth = Object.fromEntries(list.json.data.terms.map((term) => [term.effectiveFromMonth, term]));
  assert.equal(byMonth["2026-12"].standing.state, "disputed", "the December salary should be disputed after the contract change");
  return { dec: byMonth["2026-12"], nov: byMonth["2026-11"], docA: docA.json.data, docB: docB.json.data };
};

// Every salary request, filled in correctly (right ids, current versions, ticks and notes), so the
// only thing that can stop it is the access check.
const requests = ({ dec, nov, docA, docB }) => [
  ["GET", "/employees/EMP900"],
  ["GET", "/employees/EMP900/resolve?month=2026-12"],
  ["GET", "/employees/EMP900/payroll-eligibility?month=2026-12"],
  ["POST", "/employees/EMP900", { effectiveFromMonth: "2027-01", amount: 50000, currency: "LKR", inclusiveOfAllowances: true, source: offerLetter }],
  ["PUT", `/terms/${nov.id}`, { version: nov.version, effectiveFromMonth: "2026-11", amount: 31000, currency: "LKR", inclusiveOfAllowances: true, source: offerLetter }],
  ["POST", `/terms/${nov.id}/confirm`, { version: nov.version, finalized: true, acknowledgeContractDifference: true, note: NOTE }],
  ["POST", `/terms/${dec.id}/reconfirm`, { version: dec.version, acknowledgeContractDifference: true, note: NOTE }],
  ["POST", `/terms/${dec.id}/withdraw`, { version: dec.version, reason: "Entered against the wrong employee" }],
  // 3A.3.2: the register, the applicable document, candidates from a document and the structured resolution.
  ["GET", "/employees/EMP900/documents"],
  ["GET", "/employees/EMP900/applicable?month=2026-12"],
  ["POST", "/employees/EMP900/documents", registerEntry({ reference: "EC-NEW" })],
  ["PUT", `/documents/${docA.id}`, { ...registerEntry({ reference: "EC-2026-04b" }), version: docA.version }],
  ["POST", `/documents/${docA.id}/supersede`, { version: docA.version, supersededBy: docB.id, reason: "Replaced by the later amendment" }],
  ["POST", `/documents/${docB.id}/withdraw`, { version: docB.version, reason: "Entered against the wrong employee" }],
  ["POST", "/terms/prepare-from-document", { employeeId: "EMP900", month: "2026-12" }],
  ["POST", `/terms/${dec.id}/resolve-discrepancy`, { version: dec.version, determiningDocument: { type: "employmentContract", contractId: "c1", reference: "EC-2026-04", documentDate: "2026-12-10" }, reason: "The employment contract is the later signed document" }],
  // Offer Letter leave terms.
  ["GET", "/employees/EMP900/leave-terms"],
  ["POST", "/employees/EMP900/leave-terms", leaveTermsEntry()],
  ["POST", "/leave-terms/LT-none/withdraw", { version: 1, reason: "Entered against the wrong employee" }],
  // Auto-fill from the uploaded Offer Letter (read-only).
  // Full Day Rate and increment.
  ["GET", "/employees/EMP900/pay-rates"],
  ["POST", "/employees/EMP900/pay-rates", { effectiveFromMonth: "2026-12", fullDayRate: 1500, increment: 100, reason: "Agreed in the review" }],
  ["GET", "/employees/EMP900/offer-letters"],
  ["GET", "/employees/EMP900/offer-letters/PD-none/pages"],
  ["POST", "/employees/EMP900/offer-letters/parse", { documents: [{ documentId: "PD-none", pages: [] }] }],
];

test("the route file carries exactly the twenty-four salary routes this test covers", () => {
  const routes = router.stack.filter((layer) => layer.route).map((layer) => `${Object.keys(layer.route.methods)[0].toUpperCase()} ${layer.route.path}`).sort();
  assert.deepEqual(routes, [
    "GET /employees/:employeeId", "GET /employees/:employeeId/resolve", "GET /employees/:employeeId/payroll-eligibility", "POST /employees/:employeeId",
    "GET /employees/:employeeId/documents", "GET /employees/:employeeId/applicable", "POST /employees/:employeeId/documents", "PUT /documents/:id",
    "POST /documents/:id/supersede", "POST /documents/:id/withdraw", "POST /terms/prepare-from-document", "POST /terms/:id/resolve-discrepancy",
    "POST /terms/:id/confirm", "POST /terms/:id/reconfirm", "POST /terms/:id/withdraw", "PUT /terms/:id",
    "GET /employees/:employeeId/leave-terms", "POST /employees/:employeeId/leave-terms", "POST /leave-terms/:id/withdraw",
    "GET /employees/:employeeId/pay-rates", "POST /employees/:employeeId/pay-rates",
    "GET /employees/:employeeId/offer-letters", "GET /employees/:employeeId/offer-letters/:documentId/pages", "POST /employees/:employeeId/offer-letters/parse",
  ].sort());
  // The sign-in, role and permission checks are mounted on the router before any route.
  const firstRoute = router.stack.findIndex((layer) => layer.route);
  assert.ok(firstRoute >= 3, `expected three guards before the first route, found ${firstRoute}`);
  assert.ok(router.stack.slice(0, firstRoute).every((layer) => !layer.route));
});

test("the setup is real: HR with the payroll permission can read and change salaries through the route file", async () => {
  const state = await seedSalaries();
  for (const token of ["token-hr-payroll", "token-hr-all"]) { // a permission list that includes payroll, and no list at all
    const [[, listPath], [, resolvePath], [, eligibilityPath]] = requests(state);
    assert.equal((await call(token, "GET", listPath)).status, 200, token);
    assert.equal((await call(token, "GET", resolvePath)).status, 200, token);
    const eligibility = await call(token, "GET", eligibilityPath);
    assert.equal(eligibility.status, 200, token);
    assert.equal(eligibility.json.data.ok, false, "a disputed salary is not eligible");
    assert.equal(eligibility.json.data.blockers[0].code, "SALARY_DISPUTED");
    assert.equal(eligibility.json.data.salary, null);
  }
  const before = auditActions().length;
  const [, , , create, update, confirm, reconfirm, withdraw] = requests(state);
  assert.equal((await call(HR, create[0], create[1], create[2])).status, 201);
  const edited = await call(HR, update[0], update[1], update[2]);
  assert.equal(edited.status, 200, edited.text);
  // Editing moves the term to a new version, so confirming it uses that version.
  assert.equal((await call(HR, confirm[0], confirm[1], { ...confirm[2], version: edited.json.data.version })).status, 200);
  assert.equal((await call(HR, reconfirm[0], reconfirm[1], reconfirm[2])).status, 200, "re-confirming a disputed salary");
  // After re-confirming, the December version has moved on, so the stale withdraw request is refused by the rules (not by access).
  assert.equal((await call(HR, withdraw[0], withdraw[1], withdraw[2])).status, 409);
  // Every successful change is in the audit log; the refused one is not.
  const actions = auditActions().slice(before);
  assert.equal(actions.length, 4, JSON.stringify(actions));
  assert.ok(actions.includes("salary.reconfirmed") && actions.includes("salary.confirmed") && actions.includes("salary.candidate.created"));
});

for (const [label, token, code] of [
  ["HR without the payroll permission (other permissions only)", "token-hr-nopayroll", "PERMISSION_REQUIRED"],
  ["HR with an empty permission list", "token-hr-nothing", "PERMISSION_REQUIRED"],
  ["Finance", "token-finance", undefined],
  ["Employee", "token-employee", undefined],
]) {
  test(`${label}: every salary route answers 403 and nothing in the salary records, audit log, contract or payroll changes`, async () => {
    const state = await seedSalaries();
    const unchanged = snapshot();
    const auditBefore = auditActions();
    const all = requests(state);
    assert.equal(all.length, 24);
    for (const [method, path, body] of all) {
      const response = await call(token, method, path, body);
      assert.equal(response.status, 403, `${method} ${path}: ${response.text}`);
      assert.equal(response.json?.success, false, `${method} ${path}`);
      if (code) assert.equal(response.json.code, code, `${method} ${path}`);
      // The refusal reveals no salary: no figures, no term, no contract text.
      assert.doesNotMatch(response.text, /40,?000|45,?000|30,?000|Nila|terms|contract/i, `${method} ${path} leaked data: ${response.text}`);
    }
    assert.deepEqual(snapshot(), unchanged, "a refused request changed stored data");
    assert.deepEqual(auditActions(), auditBefore, "a refused request wrote an audit entry");
    // The same requests are still valid for an authorised HR user, so the refusals above were
    // caused by access, not by a bad request. (Version-checked writes are tried last.)
    assert.equal((await call(HR, "GET", "/employees/EMP900")).status, 200);
  });
}

test("no token, a wrong token, or a token with no staff record is refused (401/403) and changes nothing", async () => {
  const state = await seedSalaries();
  const unchanged = snapshot();
  for (const [method, path, body] of requests(state)) {
    assert.equal((await call(undefined, method, path, body)).status, 401, `no token ${method} ${path}`);
    assert.equal((await call("token-forged", method, path, body)).status, 401, `forged token ${method} ${path}`);
  }
  TOKENS["token-stranger"] = { uid: "u-no-record" };
  try {
    for (const [method, path, body] of requests(state)) assert.equal((await call("token-stranger", method, path, body)).status, 403, `no staff record ${method} ${path}`);
  } finally { delete TOKENS["token-stranger"]; }
  assert.deepEqual(snapshot(), unchanged);
});

test("an HR account that is not Active is refused on every salary route, and nothing changes", async () => {
  const state = await seedSalaries();
  database.put("employees", "S2", { ...people().S2, status: "Inactive" });
  const unchanged = snapshot();
  for (const [method, path, body] of requests(state)) assert.equal((await call(HR, method, path, body)).status, 403, `${method} ${path}`);
  assert.deepEqual(snapshot(), unchanged);
});

test("losing the payroll permission takes effect on the next request, and getting it back restores access", async () => {
  const state = await seedSalaries();
  const [list] = requests(state);
  assert.equal((await call(HR, list[0], list[1])).status, 200);
  database.put("employees", "S2", { ...people().S2, permissions: ["employees"] });
  assert.equal((await call(HR, list[0], list[1])).status, 403);
  database.put("employees", "S2", { ...people().S2, permissions: ["employees", "payroll"] });
  assert.equal((await call(HR, list[0], list[1])).status, 200);
});

test("HR with the payroll permission can use the register, the applicable document, prepare-from-document and the resolution through the route file", async () => {
  const state = await seedSalaries();
  const [, , , , , , , , listDocs, applicable, createDoc, updateDoc, supersede, withdrawDoc, prepare, resolution] = requests(state);
  assert.equal((await call(HR, listDocs[0], listDocs[1])).json.data.documents.length, 2);
  const found = await call(HR, applicable[0], applicable[1]);
  assert.equal(found.status, 200);
  assert.equal(found.json.data.outcome, "same_amount", "both documents state 45,000, so no ordering is needed");
  assert.equal(found.json.data.document.reference, "AMD-7");
  assert.equal((await call(HR, createDoc[0], createDoc[1], createDoc[2])).status, 201);
  const edited = await call(HR, updateDoc[0], updateDoc[1], updateDoc[2]);
  assert.equal(edited.status, 200, edited.text);
  const superseded = await call(HR, supersede[0], supersede[1], { ...supersede[2], version: edited.json.data.version });
  assert.equal(superseded.status, 200, superseded.text);
  assert.equal((await call(HR, withdrawDoc[0], withdrawDoc[1], withdrawDoc[2])).status, 200);
  // The December term (40,000) is disputed by the contract (45,000): HR selects the contract; the amount is read from it.
  const resolved = await call(HR, resolution[0], resolution[1], resolution[2]);
  assert.equal(resolved.status, 200, resolved.text);
  assert.equal(resolved.json.data.discrepancyResolution.authoritativeAmount, 45000);
  const eligibility = await call(HR, "GET", "/employees/EMP900/payroll-eligibility?month=2026-12");
  assert.ok(eligibility.json.data.blockers.some((blocker) => blocker.code === "SALARY_TERM_AMOUNT_MISMATCH"), eligibility.text);
  // A candidate prepared from the register is a candidate, not a usable salary (or it is refused by the rules).
  const none = await call(HR, prepare[0], prepare[1], prepare[2]);
  assert.ok([201, 409].includes(none.status), none.text);
  const actions = auditActions();
  for (const action of ["salaryDocument.created", "salaryDocument.edited", "salaryDocument.superseded", "salaryDocument.withdrawn", "salary.discrepancy.resolved"]) assert.ok(actions.includes(action), action);
});

test("a body that carries server-only fields cannot set them: the prepared flag and the source document come only from the server", async () => {
  await seedSalaries();
  const forged = await call(HR, "POST", "/employees/EMP900", { effectiveFromMonth: "2027-05", amount: 50000, currency: "LKR", inclusiveOfAllowances: true, source: offerLetter, preparedFromDocument: true, sourceDocumentId: "x" });
  assert.equal(forged.status, 400);
  assert.match(forged.json.message, /Unknown salary field/);
  assert.equal(database.dump("salaryTerms")["EMP900_2027-05"], undefined);
});
