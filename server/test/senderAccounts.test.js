// Sending accounts: up to three mailboxes, one in use, switched without code changes.
//
// nodemailer is an in-memory fake, so no connection is opened and no email is sent. Firestore is
// in-memory, the signed-in user is a stub and keys and passwords are made up for the run.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { format } from "node:util";
import { after, before, beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) {
  if (/^(SMTP_|IMAP_|RECRUITMENT_EMAIL_|RECRUITMENT_CREDENTIALS_KEY|MAIL_FROM|GROQ_|GEMINI_|GHL_)/.test(name)) delete process.env[name];
}
const KEY = randomBytes(32).toString("base64");

const MAIN = "recruiting@example.test";
const MAIN_PASSWORD = "Main-Smtp-Pass-11";
const CAREERS = { label: "Careers", user: "careers@example.test", password: "Careers-App-Pass-22", host: "smtp.careers.test", port: 465, secure: true };
const HIRING = { label: "Hiring", user: "hiring@example.test", password: "Hiring-App-Pass-33", host: "smtp.hiring.test", port: 587, secure: false };
const PASSWORDS = [MAIN_PASSWORD, CAREERS.password, HIRING.password, "Imap-Pass-44"];

// The fake server accepts exactly these logins.
let logins;
const transport = { created: [], sent: [] };
const authError = () => Object.assign(new Error("Invalid login: 535-5.7.8 Username and Password not accepted"), { code: "EAUTH", responseCode: 535, command: "AUTH PLAIN" });
const fakeNodemailer = {
  createTransport(options) {
    transport.created.push(options);
    const accepted = () => logins.get(options.auth.user) === options.auth.pass;
    return {
      async sendMail(message) {
        if (!accepted()) throw authError();
        transport.sent.push({ ...message, host: options.host, login: options.auth.user });
        return { messageId: "<fake-1@example.test>" };
      },
      async verify() { if (!accepted()) throw authError(); return true; },
      close() {},
    };
  },
};

const audit = [];
let crypto;
let emailService;
let senderAccounts;
let createFakeFirestore;
let database;
let baseUrl;
let httpServer;
let userNumber = 0;
let currentUser;

// Each test is a new user, so the per-user limit on connection checks is not what is tested.
const hr = (permissions) => ({ uid: `hr-${++userNumber}`, id: `hr-${userNumber}`, name: "Test HR", role: "HR", status: "Active", ...(permissions ? { permissions } : {}) });

const call = async (method, path, body) => {
  const response = await fetch(`${baseUrl}/api/recruitment${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
};
const list = async () => (await call("GET", "/email/accounts")).json.data;
const add = async (account) => {
  const response = await call("POST", "/email/accounts", account);
  assert.equal(response.status, 201, response.text);
  return response.json.data.accounts.find((item) => item.user === account.user).id;
};
const reply = () => call("POST", "/messages/email", { to: "candidate@example.test", subject: "Re: Test application", text: "Thank you.", dryRun: false });
const stored = () => Object.values(database.dump("recruitmentSettings")).find((item) => item.key === "email_sender_accounts")?.value;
const captureConsole = async (work) => {
  const chunks = [];
  const originals = {};
  for (const method of ["log", "info", "warn", "error"]) {
    originals[method] = console[method];
    console[method] = (...args) => { chunks.push(format(...args)); };
  }
  try { return { result: await work(), output: chunks.join("\n") }; }
  finally { Object.assign(console, originals); }
};
const assertNoSecrets = (text, label) => {
  for (const secret of [...PASSWORDS, KEY, "enc:v1:"]) assert.equal(String(text).includes(secret), false, `${label} exposed a secret`);
};
// A new hosted instance: nothing in memory until the saved settings are read.
const coldStart = () => {
  emailService.setDynamicMailConfig(null);
  senderAccounts.applySenderSettings(null);
};

before(async () => {
  mock.module("nodemailer", { defaultExport: fakeNodemailer });
  const write = async (collection, entry) => { audit.push({ collection, ...entry }); return true; };
  mock.module(new URL("../services/auditService.js", import.meta.url).href, {
    namedExports: { writeAuditEntry: write, logAudit: async () => {}, auditSafe: (value) => value },
  });
  crypto = await import("../utils/credentialCrypto.js");
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  ({ createFakeFirestore } = await import("./support/fakeFirestore.js"));
  database = createFakeFirestore();
  const proxy = new Proxy({}, { get: (_, key) => database[key] });
  const recruitmentFirestore = createRecruitmentFirestoreService({ database: proxy, bucket: {} });

  const auth = (req, res, next) => { req.user = currentUser; next(); };
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, { defaultExport: auth, namedExports: { verifyToken: auth } });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore } });

  emailService = await import("../services/recruitmentEmailService.js");
  senderAccounts = await import("../services/senderAccounts.js");
  const { default: router } = await import("../routes/recruitment.route.js");
  const express = (await import("express")).default;
  const app = express();
  app.use(express.json());
  app.use("/api/recruitment", router);
  await new Promise((resolve) => { httpServer = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(() => new Promise((resolve) => httpServer.close(resolve)));

beforeEach(() => {
  process.env.RECRUITMENT_CREDENTIALS_KEY = KEY;
  crypto.resetCredentialKeyBaseline();
  database = createFakeFirestore();
  database.put("recruitmentSettings", "cfg1", {
    key: "recruitment_email_config",
    value: crypto.encryptMailConfigSecrets({
      officialEmail: MAIN,
      imap: { host: "imap.example.test", port: 993, secure: true, user: MAIN, password: "Imap-Pass-44", enabled: true },
      smtp: { host: "smtp.example.test", port: 465, secure: true, user: MAIN, password: MAIN_PASSWORD, enabled: true },
      sync: { enabled: false, pollInterval: 60000 },
    }),
    createdAt: "2026-12-01T00:00:00.000Z",
  });
  coldStart();
  logins = new Map([[MAIN, MAIN_PASSWORD], [CAREERS.user, CAREERS.password], [HIRING.user, HIRING.password]]);
  transport.created.length = 0;
  transport.sent.length = 0;
  audit.length = 0;
  currentUser = hr();
});

test("only HR with access to settings can see or change the sending accounts", async () => {
  currentUser = hr(["payroll", "reports"]);
  const attempts = [
    ["GET", "/email/accounts"], ["POST", "/email/accounts", CAREERS], ["PUT", "/email/accounts/x", CAREERS],
    ["DELETE", "/email/accounts/x"], ["POST", "/email/accounts/main/test"], ["POST", "/email/accounts/main/activate"],
  ];
  for (const [method, path, body] of attempts) {
    const response = await call(method, path, body);
    assert.equal(response.status, 403, `${method} ${path}`);
    assert.equal(response.json.code, "PERMISSION_REQUIRED");
  }
  assert.equal(stored(), undefined);
  assert.equal(transport.created.length, 0);
});

test("up to two accounts are added besides the main mailbox, with encrypted passwords that are never returned or logged", async () => {
  const { output } = await captureConsole(async () => {
    await add(CAREERS);
    await add(HIRING);
    const third = await call("POST", "/email/accounts", { ...CAREERS, user: "third@example.test", label: "Third" });
    assert.equal(third.status, 400);
    assert.match(third.json.message, /up to 2 accounts/);

    const response = await call("GET", "/email/accounts");
    assertNoSecrets(response.text, "the account list");
    assert.deepEqual(response.json.data.accounts.map((account) => [account.label, account.active]), [["Main recruitment mailbox", true], ["Careers", false], ["Hiring", false]]);
    assert.equal(response.json.data.accounts.every((account) => account.hasPassword && !("password" in account)), true);
  });
  assertNoSecrets(output, "the server log");
  assert.equal(stored().accounts.every((account) => account.password.startsWith("enc:v1:")), true);
  assert.equal(PASSWORDS.some((password) => JSON.stringify(stored()).includes(password)), false);
  assert.deepEqual(audit.map((entry) => entry.action), ["RECRUITMENT_SENDER_ADDED", "RECRUITMENT_SENDER_ADDED"]);
  assertNoSecrets(JSON.stringify(audit), "the change log");
});

test("account details are checked before anything is stored", async () => {
  const refused = [
    [{ ...CAREERS, label: "" }, /name/i],
    [{ ...CAREERS, user: "not-an-address" }, /email address/i],
    [{ ...CAREERS, user: "one@example.test, two@example.test" }, /email address/i],
    [{ ...CAREERS, host: "smtp.example.test/path" }, /server name/i],
    [{ ...CAREERS, port: 70000 }, /port/i],
    [{ ...CAREERS, password: "" }, /password/i],
    [{ ...CAREERS, user: MAIN.toUpperCase() }, /already in the list/i],
  ];
  for (const [body, message] of refused) {
    const response = await call("POST", "/email/accounts", body);
    assert.equal(response.status, 400, response.text);
    assert.match(response.json.message, message);
  }
  assert.equal(stored(), undefined);
});

test("switching changes the account email is sent from, and replies are directed to the main inbox", async () => {
  const careers = await add(CAREERS);
  assert.equal((await reply()).status, 200);
  assert.equal(transport.sent[0].login, MAIN);
  assert.equal(transport.sent[0].replyTo, undefined);

  const activated = await call("POST", `/email/accounts/${careers}/activate`);
  assert.equal(activated.status, 200, activated.text);
  assert.equal(activated.json.data.activeId, careers);
  assert.equal((await reply()).status, 200);
  assert.deepEqual([transport.sent[1].login, transport.sent[1].host, transport.sent[1].replyTo], [CAREERS.user, CAREERS.host, undefined]);
  assert.match(transport.sent[1].from, new RegExp(`<${CAREERS.user}>`));

  await call("POST", "/email/accounts/main/activate");
  assert.equal((await reply()).status, 200);
  assert.equal(transport.sent[2].login, MAIN);
  assert.equal(transport.sent[2].replyTo, undefined);
  assert.deepEqual(audit.filter((entry) => entry.action === "RECRUITMENT_SENDER_ACTIVATED").map((entry) => entry.details.address), [CAREERS.user, MAIN]);
});

test("a new hosted instance uses the saved mailbox and the chosen account", async () => {
  const careers = await add(CAREERS);
  await call("POST", `/email/accounts/${careers}/activate`);
  coldStart();
  assert.equal((await reply()).status, 200);
  assert.equal(transport.sent[0].login, CAREERS.user);
  coldStart();
  await emailService.loadSavedMailConfig();
  assert.equal(emailService.getRecruitmentSmtpConfig().user, CAREERS.user);
});

test("an account that cannot sign in is reported and is not switched to", async () => {
  const careers = await add({ ...CAREERS, password: "Wrong-App-Pass-99" });
  const { result, output } = await captureConsole(async () => ({
    tested: await call("POST", `/email/accounts/${careers}/test`),
    activated: await call("POST", `/email/accounts/${careers}/activate`),
  }));
  for (const response of [result.tested, result.activated]) {
    assert.equal(response.status, 502, response.text);
    assert.equal(response.json.code, "SENDER_ACCOUNT_LOGIN_FAILED");
    assert.equal(response.text.includes("Wrong-App-Pass-99"), false);
  }
  assert.equal(output.includes("Wrong-App-Pass-99"), false);
  assert.equal((await list()).activeId, "main");
  assert.equal(transport.sent.length, 0);
});

test("testing an account signs in and sends nothing", async () => {
  const hiring = await add(HIRING);
  const response = await call("POST", `/email/accounts/${hiring}/test`);
  assert.equal(response.status, 200, response.text);
  assert.match(response.json.message, /No email was sent/);
  assert.equal(transport.sent.length, 0);
  assert.equal(transport.created.at(-1).requireTLS, true);
});

test("editing keeps the saved password only for the same server and address, and never breaks the account in use", async () => {
  const careers = await add(CAREERS);
  const renamed = await call("PUT", `/email/accounts/${careers}`, { ...CAREERS, label: "Careers team", password: "" });
  assert.equal(renamed.status, 200, renamed.text);

  const moved = await call("PUT", `/email/accounts/${careers}`, { ...CAREERS, host: "smtp.elsewhere.test", password: "" });
  assert.equal(moved.status, 400);
  assert.equal(moved.json.code, "MAIL_CREDENTIALS_REQUIRED");

  await call("POST", `/email/accounts/${careers}/activate`);
  const before = stored();
  const broken = await call("PUT", `/email/accounts/${careers}`, { ...CAREERS, password: "Wrong-App-Pass-99" });
  assert.equal(broken.status, 502);
  assert.deepEqual(stored(), before);
});

test("the account in use cannot be removed; another one can", async () => {
  const careers = await add(CAREERS);
  const hiring = await add(HIRING);
  await call("POST", `/email/accounts/${careers}/activate`);
  const inUse = await call("DELETE", `/email/accounts/${careers}`);
  assert.equal(inUse.status, 409);
  const removed = await call("DELETE", `/email/accounts/${hiring}`);
  assert.equal(removed.status, 200, removed.text);
  assert.deepEqual(stored().accounts.map((account) => account.label), ["Careers"]);
  assert.equal((await call("DELETE", `/email/accounts/${hiring}`)).status, 404);
});

test("if the chosen account's password cannot be read, nothing is sent from a different address", async () => {
  const careers = await add(CAREERS);
  await call("POST", `/email/accounts/${careers}/activate`);
  const value = stored();
  value.accounts[0].password = crypto.encryptSecret("x", randomBytes(32), `recruitment-mail:sender:${careers}:password`);
  const record = Object.entries(database.dump("recruitmentSettings")).find(([, item]) => item.key === "email_sender_accounts");
  database.put("recruitmentSettings", record[0], { ...record[1], value });
  coldStart();

  const { result, output } = await captureConsole(reply);
  assert.equal(result.status, 503);
  assert.equal(transport.sent.length, 0);
  assertNoSecrets(output, "the server log");
  const listed = await list();
  assert.equal(listed.accounts.find((account) => account.id === careers).passwordReadable, false);
});

test("reading the settings records through the general API never includes a password", async () => {
  await add(CAREERS);
  const response = await call("GET", "/data/recruitmentSettings");
  assert.equal(response.status, 200, response.text);
  assert.ok(response.text.includes("email_sender_accounts"));
  assertNoSecrets(response.text, "the general data API");
});

test("the general settings API cannot write the sending accounts", async () => {
  const response = await call("POST", "/data/recruitmentSettings", { key: "email_sender_accounts", value: { activeId: "x", accounts: [] } });
  assert.equal(response.status, 403, response.text);
  assert.equal(stored(), undefined);
});
