// Saved Full Day Rate and increment: validation, effective month, audit trail, and the password check on the
// routes. Fictional people; in-memory database.
import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import express from "express";
import { createFakeFirestore } from "./support/fakeFirestore.js";
import { createPayRateService, rateOn } from "../services/payRateService.js";

const database = createFakeFirestore({
  employees: {
    S1: { uid: "u-hr", name: "Fictional HR", role: "HR", status: "Active" },
    EMP900: { name: "Nila Fictional", role: "Employee", status: "Active" },
  },
});
let signedInSecondsAgo = 0;
mock.module(new URL("../config/firebase.js", import.meta.url).href, {
  namedExports: {
    firestore: database,
    firebaseAuth: { verifyIdToken: async () => ({ uid: "u-hr", auth_time: Math.floor(Date.now() / 1000) - signedInSecondsAgo, firebase: { sign_in_provider: "password" } }) },
    storageBucket: {}, admin: {},
  },
});

const user = { id: "u-hr", name: "Fictional HR" };
const why = "Signed increment letter";
const service = createPayRateService({ database });
let server;
let base;
before(async () => {
  const { default: router } = await import("../routes/salary.route.js");
  const app = express();
  app.use(express.json());
  app.use("/api/salary", router);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/salary`;
});
after(() => new Promise((resolve) => server.close(resolve)));

test("a rate is saved with its effective month, and each change keeps the previous and new values", async () => {
  await service.save("EMP900", { effectiveFromMonth: "2026-11", fullDayRate: "1200", reason: why }, user);
  await service.save("EMP900", { effectiveFromMonth: "2026-12", fullDayRate: 1600, increment: 10000, reason: why }, user);
  const { rates } = await service.list("EMP900");
  assert.deepEqual(rates.map((rate) => [rate.effectiveFromMonth, rate.fullDayRate, rate.increment]), [["2026-12", 1600, 10000], ["2026-11", 1200, 0]]);
  assert.equal(rateOn(rates, "2026-10"), null, "no rate before the first one: none is assumed");
  assert.equal(rateOn(rates, "2026-11").fullDayRate, 1200);
  assert.equal(rateOn(rates, "2027-01").fullDayRate, 1600);
  const entries = Object.values(database.dump("salaryAuditLog")).sort((a, b) => a.after.fullDayRate - b.after.fullDayRate);
  assert.equal(entries.length, 2);
  assert.deepEqual([entries[1].before.fullDayRate, entries[1].after.fullDayRate, entries[1].after.increment, entries[1].by, entries[1].reason], [1200, 1600, 10000, "Fictional HR", why]);
  assert.ok(entries[1].at);
});

test("a missing rate, a bad amount, a bad month or no reason is refused", async () => {
  const ok = { effectiveFromMonth: "2026-12", fullDayRate: 1000, reason: why };
  for (const change of [{ fullDayRate: "" }, { fullDayRate: 0 }, { fullDayRate: -1 }, { fullDayRate: "1.234" }, { increment: -5 }, { effectiveFromMonth: "2026-13" }, { reason: "short" }]) {
    await assert.rejects(service.save("EMP900", { ...ok, ...change }, user), { statusCode: 400 }, JSON.stringify(change));
  }
  await assert.rejects(service.save("NOBODY", ok, user), { statusCode: 404 });
});

test("the route saves only when the password was entered in the last five minutes", async () => {
  const count = () => Object.keys(database.dump("payRates")).length;
  const post = () => fetch(`${base}/employees/EMP900/pay-rates`, {
    method: "POST",
    headers: { Authorization: "Bearer t", "Content-Type": "application/json" },
    body: JSON.stringify({ effectiveFromMonth: "2027-01", fullDayRate: 1700, reason: why }),
  });
  const before = count();
  signedInSecondsAgo = 3600;
  const refused = await post();
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).code, "REAUTH_REQUIRED");
  assert.equal(count(), before);
  signedInSecondsAgo = 1;
  assert.equal((await post()).status, 201);
  assert.equal(count(), before + 1);
});
