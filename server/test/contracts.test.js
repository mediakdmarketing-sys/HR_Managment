// Contract forms: service and HTTP handling against an in-memory database. Fictional data only.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import express from "express";
import authorize from "../middleware/roleMiddleware.js";
import { createContractController } from "../controllers/contract.controller.js";
import { cleanContract, createContractService } from "../services/contractService.js";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const seed = () => ({
  employees: { EMP900: { name: "Nila Fictional", role: "Employee" } },
  recruitmentCandidates: { cand1: { name: "Teo Placeholder" } },
});
const contract = { fullName: "Nila Fictional", designation: "Web Developer", contractType: "Contract", startDate: "2027-01-04", endDate: "2027-12-31", salaryAmount: "40,000", currency: "LKR", terms: "Wording typed by HR.\nSecond line." };

let database;
let server;
let base;
let role = "HR";
let typedAt = () => Math.floor(Date.now() / 1000);
const call = async (method, path, body) => {
  const response = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, json: await response.json() };
};

before(async () => {
  database = createFakeFirestore(seed());
  const controller = createContractController(createContractService({ database: new Proxy({}, { get: (_, key) => database[key] }) }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { name: "Test HR", role, auth_time: typedAt(), firebase: { sign_in_provider: "password" } }; next(); }, authorize("HR"));
  app.get("/contracts", controller.list);
  app.post("/contracts", controller.create);
  app.put("/contracts/:id", controller.update);
  app.post("/contracts/:id/renewal", controller.setRenewal);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => { database = createFakeFirestore(seed()); role = "HR"; typedAt = () => Math.floor(Date.now() / 1000); });

test("a contract is created for an employee or a candidate, listed, and edited", async () => {
  const created = await call("POST", "/contracts", { partyType: "employee", partyId: "EMP900", contract });
  assert.equal(created.status, 201);
  assert.equal(created.json.data.contract.terms, "Wording typed by HR.\nSecond line.");
  assert.equal(created.json.data.version, 1);
  assert.equal((await call("POST", "/contracts", { partyType: "candidate", partyId: "cand1", contract: { fullName: "Teo Placeholder" } })).status, 201);
  const edited = await call("PUT", `/contracts/${created.json.data.id}`, { version: 1, contract: { ...contract, designation: "Senior Web Developer" } });
  assert.equal(edited.status, 200);
  assert.deepEqual([edited.json.data.version, edited.json.data.contract.designation, edited.json.data.partyId], [2, "Senior Web Developer", "EMP900"]);
  const list = (await call("GET", "/contracts")).json.data;
  assert.equal(list.length, 2);
  // The employee and candidate records are not changed by saving a contract.
  assert.deepEqual(database.dump("employees").EMP900, seed().employees.EMP900);
});

test("nothing is added that HR did not enter", () => {
  const empty = cleanContract({ fullName: "Nila Fictional" });
  for (const [key, value] of Object.entries(empty)) if (key !== "fullName") assert.equal(value, "", key);
});

test("an older copy cannot overwrite a newer save", async () => {
  const { id } = (await call("POST", "/contracts", { partyType: "employee", partyId: "EMP900", contract })).json.data;
  assert.equal((await call("PUT", `/contracts/${id}`, { version: 1, contract })).status, 200);
  const stale = await call("PUT", `/contracts/${id}`, { version: 1, contract: { ...contract, designation: "Old" } });
  assert.equal(stale.status, 409);
  assert.equal((await call("GET", "/contracts")).json.data[0].contract.designation, "Web Developer");
});

test("bad input, unknown people and unknown fields are refused and store nothing", async () => {
  const cases = [
    [{ partyType: "employee", partyId: "EMP999", contract }, 404],
    [{ partyType: "vendor", partyId: "EMP900", contract }, 400],
    [{ partyType: "employee", partyId: "../x", contract }, 400],
    [{ partyType: "employee", partyId: "EMP900", contract: { ...contract, fullName: " " } }, 400],
    [{ partyType: "employee", partyId: "EMP900", contract: { ...contract, endDate: "2026-01-01" } }, 400],
    [{ partyType: "employee", partyId: "EMP900", contract: { ...contract, startDate: "2027-02-30" } }, 400],
    [{ partyType: "employee", partyId: "EMP900", contract: { ...contract, salaryAmount: "lots" } }, 400],
    [{ partyType: "employee", partyId: "EMP900", contract: { ...contract, contractType: "Forever" } }, 400],
    [{ partyType: "employee", partyId: "EMP900", contract: { ...contract, accountNumber: "1" } }, 400],
    [{ partyType: "employee", partyId: "EMP900", contract: { ...contract, terms: "x".repeat(20001) } }, 400],
  ];
  for (const [body, status] of cases) assert.equal((await call("POST", "/contracts", body)).status, status, JSON.stringify(body).slice(0, 120));
  assert.equal((await call("PUT", "/contracts/missing", { version: 1, contract })).status, 404);
  assert.equal((await call("GET", "/contracts")).json.data.length, 0);
});

test("a contract's salary needs a recent password and a reason, and the change is audited", async () => {
  typedAt = () => Math.floor(Date.now() / 1000) - 3600;
  const refused = await call("POST", "/contracts", { partyType: "employee", partyId: "EMP900", contract });
  assert.deepEqual([refused.status, refused.json.code], [403, "REAUTH_REQUIRED"]);
  assert.equal((await call("GET", "/contracts")).json.data.length, 0);
  // Without a salary there is nothing to protect.
  assert.equal((await call("POST", "/contracts", { partyType: "employee", partyId: "EMP900", contract: { fullName: "Nila Fictional" } })).status, 201);
  typedAt = () => Math.floor(Date.now() / 1000);
  const { id } = (await call("POST", "/contracts", { partyType: "employee", partyId: "EMP900", contract })).json.data;

  typedAt = () => Math.floor(Date.now() / 1000) - 3600;
  // Other details, and the same figure written differently, need no password.
  assert.equal((await call("PUT", `/contracts/${id}`, { version: 1, contract: { ...contract, designation: "Lead", salaryAmount: "40000" } })).status, 200);
  const raised = { ...contract, salaryAmount: "45,000" };
  const stale = await call("PUT", `/contracts/${id}`, { version: 2, contract: raised, salaryReason: "Approved yearly review" });
  assert.deepEqual([stale.status, stale.json.code], [403, "REAUTH_REQUIRED"]);
  typedAt = () => Math.floor(Date.now() / 1000);
  assert.equal((await call("PUT", `/contracts/${id}`, { version: 2, contract: raised })).status, 400);
  assert.equal((await call("PUT", `/contracts/${id}`, { version: 2, contract: raised, salaryReason: "Approved yearly review" })).status, 200);

  const entries = Object.values(database.dump("contractAuditLog")).map((entry) => [entry.action, entry.before, entry.after.amount, entry.reason, entry.by]);
  assert.deepEqual(entries, [
    ["contract.salarySet", null, 40000, "New contract", "Test HR"],
    ["contract.salaryChanged", { amount: 40000, currency: "LKR" }, 45000, "Approved yearly review", "Test HR"],
  ]);
});

test("only HR can use contract forms", async () => {
  role = "Finance";
  assert.equal((await call("GET", "/contracts")).status, 403);
  assert.equal((await call("POST", "/contracts", { partyType: "employee", partyId: "EMP900", contract })).status, 403);
});

// Contract renewals are stored apart and never give a joining date.
test("a renewal is saved in its own store, listed as a renewal and edited there", async () => {
  const created = await call("POST", "/contracts", { partyType: "employee", partyId: "EMP900", contract, isRenewal: true });
  assert.equal(created.status, 201);
  assert.equal(created.json.data.isRenewal, true);
  assert.equal(Object.keys(database.dump("contractRenewals")).length, 1);
  assert.equal(Object.keys(database.dump("employmentContracts") || {}).length, 0);
  const edited = await call("PUT", `/contracts/${created.json.data.id}`, { version: 1, contract: { ...contract, salaryAmount: "45000" }, salaryReason: "Signed renewal raises the salary" });
  assert.deepEqual([edited.status, edited.json.data.isRenewal, edited.json.data.version], [200, true, 2]);
  assert.equal((await call("GET", "/contracts")).json.data[0].isRenewal, true);
  assert.equal((await call("POST", "/contracts", { partyType: "candidate", partyId: "cand1", contract, isRenewal: true })).status, 400);
});

test("HR moves a saved contract to renewals with a reason; the move is audited and reversible", async () => {
  const id = (await call("POST", "/contracts", { partyType: "employee", partyId: "EMP900", contract })).json.data.id;
  const move = (body) => call("POST", `/contracts/${id}/renewal`, body);
  assert.equal((await move({ isRenewal: true, version: 1, reason: "short" })).status, 400);
  assert.equal((await move({ isRenewal: true, version: 7, reason: "Signed as the 2027 renewal" })).status, 409);
  const moved = await move({ isRenewal: true, version: 1, reason: "Signed as the 2027 renewal" });
  assert.deepEqual([moved.status, moved.json.data.isRenewal, moved.json.data.version], [200, true, 2]);
  assert.equal(database.dump("employmentContracts")[id], undefined);
  assert.equal(database.dump("contractRenewals")[id].contract.startDate, contract.startDate, "the contract's contents are unchanged");
  assert.equal(database.dump("contractRenewals")[id].renewalHistory[0].by, "Test HR");
  const moves = () => Object.values(database.dump("contractAuditLog")).filter((entry) => entry.action.startsWith("contract.moved"));
  assert.equal(moves()[0].action, "contract.movedToRenewals");
  assert.equal((await move({ isRenewal: true, version: 2, reason: "Signed as the 2027 renewal" })).status, 409);
  const back = await move({ isRenewal: false, version: 2, reason: "Marked as a renewal by mistake" });
  assert.deepEqual([back.status, back.json.data.isRenewal], [200, false]);
  assert.equal(database.dump("contractRenewals")[id], undefined);
  assert.equal(moves().length, 2);
});

test("only HR can move a contract", async () => {
  role = "Employee";
  assert.equal((await call("POST", "/contracts/anything/renewal", { isRenewal: true, version: 1, reason: "Signed as the 2027 renewal" })).status, 403);
});
