// Regression tests for the security remediation findings that need no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { appLinkBase, originsFor } from "../config/origins.js";
import { auditChanges } from "../middleware/auditMiddleware.js";
import { createRateLimit } from "../middleware/rateLimitMiddleware.js";
import { checkGenericSettingsWrite, isSingleEmailAddress } from "../utils/mailSecurity.js";
import { assertMailTargetAllowed } from "../utils/mailTarget.js";

const LIVE = { K_SERVICE: "api", CLIENT_URL: "https://hrms.example.web.app" };

test("F-17: the live server accepts only its configured https origins", () => {
  assert.deepEqual(originsFor(LIVE), ["https://hrms.example.web.app"]);
  assert.deepEqual(originsFor({ K_SERVICE: "api", CLIENT_URL: "http://localhost:5173,*,https://a.example.com/" }), ["https://a.example.com"]);
  assert.deepEqual(originsFor({ NODE_ENV: "production" }), []);
});

test("F-17: development machines still accept the local addresses", () => {
  const origins = originsFor({});
  assert.ok(origins.includes("http://localhost:5173") && origins.includes("http://127.0.0.1:5173"));
  assert.ok(!origins.some((origin) => origin.includes("vercel")));
});

test("F-05: the live reset link never follows the request's Origin", () => {
  for (const origin of ["https://evil.example.com", "http://localhost:5173", undefined]) {
    assert.equal(appLinkBase(origin, LIVE), "https://hrms.example.web.app");
  }
  assert.equal(appLinkBase(undefined, { ...LIVE, APP_URL: "https://hr.example.com/" }), "https://hr.example.com");
});

test("F-05: a live server with no configured address gives no link", () => {
  assert.equal(appLinkBase("https://evil.example.com", { K_SERVICE: "api" }), null);
  assert.equal(appLinkBase(undefined, { K_SERVICE: "api", CLIENT_URL: "http://plain.example.com" }), null);
});

test("F-05: in development the link returns to the allowed page that asked", () => {
  assert.equal(appLinkBase("http://localhost:5174", {}), "http://localhost:5174");
  assert.equal(appLinkBase("https://evil.example.com", {}), "http://localhost:5173");
});

const call = (limit, { uid, ip = "10.0.0.1", id = "a", route = "/ai/retry/:aiResultId" }) => {
  const res = { statusCode: 200, setHeader() {}, status(code) { this.statusCode = code; return this; }, json() { return this; } };
  limit({ user: uid ? { uid } : null, ip, baseUrl: "/api/recruitment", route: { path: route }, path: route.replace(":aiResultId", id) }, res, () => {});
  return res.statusCode;
};

test("F-14: changing the record id does not give a new allowance", () => {
  const limit = createRateLimit(3);
  const statuses = ["a", "b", "c", "d"].map((id) => call(limit, { uid: "u1", id }));
  assert.deepEqual(statuses, [200, 200, 200, 429]);
});

test("F-14: one address using many accounts is limited too", () => {
  const limit = createRateLimit(2);
  const statuses = Array.from({ length: 7 }, (_, i) => call(limit, { uid: `user-${i}`, ip: "10.9.9.9" }));
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 200, 429]);
  assert.equal(call(limit, { uid: "other", ip: "10.8.8.8" }), 200);
});

test("F-14: two limiters on routes keep separate counts", () => {
  const first = createRateLimit(1);
  const second = createRateLimit(1);
  assert.equal(call(first, { uid: "u2" }), 200);
  assert.equal(call(second, { uid: "u2" }), 200);
});

test("F-16: server-managed settings records cannot be written through the generic API", () => {
  const collectionName = "recruitmentSettings";
  for (const key of ["recruitment_reminder_settings", "recruitment_automation_settings", "template_rejection", "ack_questions_common"]) {
    assert.equal(checkGenericSettingsWrite({ collectionName, id: key, existing: { key }, payload: { value: {} } }).code, "PROTECTED_SETTING", key);
    assert.equal(checkGenericSettingsWrite({ collectionName, payload: { key, value: {} } }).code, "PROTECTED_SETTING", key);
  }
  assert.equal(checkGenericSettingsWrite({ collectionName, payload: { key: "ui prefs!" } }).code, "PROTECTED_SETTING");
  assert.equal(checkGenericSettingsWrite({ collectionName, payload: { key: "ui_prefs", value: "x".repeat(30_000) } }).code, "PROTECTED_SETTING");
  assert.equal(checkGenericSettingsWrite({ collectionName, payload: { key: "ui_prefs", value: { theme: "dark" } } }), null);
});

test("F-19: a manual email takes exactly one plain address", () => {
  assert.equal(isSingleEmailAddress(" person@example.com "), true);
  for (const value of ["a@example.com,b@example.com", "a@example.com; b@example.com", "x,a@example.com", "group:a@example.com;", "Name <a@example.com>", "a@example.com\r\nBcc: b@example.com", ["a@example.com"], ""]) {
    assert.equal(isSingleEmailAddress(value), false, String(value));
  }
});

const live = { K_SERVICE: "api" };
const publicLookup = async () => [{ address: "93.184.216.34" }];

test("F-23: the live server only connects to public mail servers on mail ports", async () => {
  await assertMailTargetAllowed({ host: "imap.mail.example.com", port: 993, kind: "imap" }, { env: live, lookup: publicLookup });
  const refused = (target, lookup = publicLookup, env = live) =>
    assert.rejects(() => assertMailTargetAllowed(target, { env, lookup }), { code: "MAIL_HOST_NOT_ALLOWED" }, JSON.stringify(target));
  for (const host of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.10", "::1", "[::ffff:127.0.0.1]", "localhost", "metadata.google.internal", "printer"]) {
    await refused({ host, port: 993, kind: "imap" });
  }
  await refused({ host: "rebind.example.com", port: 993, kind: "imap" }, async () => [{ address: "10.0.0.5" }]);
  await refused({ host: "mail.example.com", port: 8080, kind: "smtp" });
  await refused({ host: "other.example.com", port: 587, kind: "smtp" }, publicLookup, { ...live, MAIL_HOST_ALLOWLIST: "smtp.example.com" });
});

test("F-23: development machines may still use local test mail servers", async () => {
  await assertMailTargetAllowed({ host: "127.0.0.1", port: 54321, kind: "imap" }, { env: {} });
});

const runAudit = async ({ method = "PATCH", path = "/42/status", status = 200, user = { uid: "hr1", name: "Hana" }, body = { status: "Rejected", comment: "private words" } }) => {
  const entries = [];
  const sent = [];
  const res = { statusCode: status, json(value) { sent.push(value); return this; }, send(value) { sent.push(value); return this; } };
  const req = { method, path, baseUrl: "/api/leaves", route: { path: "/:id/status" }, params: { id: "42" }, body, user, ip: "10.0.0.1" };
  auditChanges({ write: async (collection, entry) => { entries.push({ collection, ...entry }); } })(req, res, () => {});
  res.json({ success: true });
  await new Promise((resolve) => setImmediate(resolve));
  return { entries, sent };
};

test("F-10: a decision is recorded once, with who and what but no free text", async () => {
  const { entries, sent } = await runAudit({});
  assert.equal(sent.length, 1);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].collection, "adminAuditLog");
  assert.equal(entries[0].action, "PATCH /api/leaves/:id/status");
  assert.equal(entries[0].performedBy, "Hana");
  assert.deepEqual(entries[0].target, { id: "42" });
  assert.deepEqual(entries[0].decision, { status: "Rejected" });
  assert.ok(!JSON.stringify(entries[0]).includes("private words"));
});

test("F-10: refused requests and ordinary reads are not recorded, and the reply is still sent", async () => {
  for (const options of [{ status: 403 }, { method: "GET" }, { user: null }]) {
    const { entries, sent } = await runAudit(options);
    assert.deepEqual([entries.length, sent.length], [0, 1], JSON.stringify(options));
  }
});

test("F-10: a failing audit store never blocks the reply", async () => {
  const sent = [];
  const res = { statusCode: 200, json(value) { sent.push(value); return this; }, send() { return this; } };
  auditChanges({ write: async () => { throw new Error("down"); } })({ method: "DELETE", path: "/1", baseUrl: "/api/users", route: { path: "/:id" }, params: {}, user: { uid: "u" } }, res, () => {});
  res.json({ success: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent.length, 1);
});
