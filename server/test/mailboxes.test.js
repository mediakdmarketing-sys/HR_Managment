// Mailboxes: several accounts, each open only to the HR users listed on it; reading, attachments,
// replying from the mailbox that received, and failures.
//
// imapflow and nodemailer are in-memory fakes, so no connection is opened and no email is sent.
// Firestore is in memory, the signed-in user is a stub and keys and passwords are made up.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { format } from "node:util";
import { after, before, beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "test";
for (const name of Object.keys(process.env)) {
  if (/^(SMTP_|IMAP_|RECRUITMENT_EMAIL_|RECRUITMENT_CREDENTIALS_KEY|MAIL_|MS_OAUTH_|ALLOW_REAL_MESSAGES|GHL_)/.test(name)) delete process.env[name];
}
const KEY = randomBytes(32).toString("base64");

const MAIN = "recruiting@example.test";
const CAREERS = { label: "Careers", user: "careers@example.test", password: "Careers-App-Pass-22", host: "smtp.careers.test", port: 465, secure: true, imapHost: "imap.careers.test", imapPort: 993, imapSecure: true };
const HIRING = { label: "Hiring", user: "hiring@example.test", password: "Hiring-App-Pass-33", host: "smtp.hiring.test", port: 587, secure: false, imapHost: "imap.hiring.test", imapPort: 993, imapSecure: true };
const PASSWORDS = ["Main-Smtp-Pass-11", "Imap-Pass-44", CAREERS.password, HIRING.password];

const raw = ({ from, to, subject, text, html, messageId, attachment }) => {
  const head = [`From: ${from}`, `To: ${to}`, `Subject: ${subject}`, `Message-ID: ${messageId}`, "Date: Mon, 07 Dec 2026 10:00:00 +0530", "MIME-Version: 1.0"];
  const body = html ? ["Content-Type: text/html; charset=utf-8", "", html] : ["Content-Type: text/plain; charset=utf-8", "", text];
  if (!attachment) return Buffer.from([...head, ...body].join("\r\n"));
  return Buffer.from([
    ...head, "Content-Type: multipart/mixed; boundary=b1", "", "--b1", ...body, "--b1",
    `Content-Type: ${attachment.type}; name="${attachment.name}"`, `Content-Disposition: attachment; filename="${attachment.name}"`,
    "Content-Transfer-Encoding: base64", "", Buffer.from(attachment.content).toString("base64"), "--b1--", "",
  ].join("\r\n"));
};
const message = (uid, fields) => ({
  uid,
  source: raw({ messageId: `<m${uid}@example.test>`, ...fields }),
  envelope: { subject: fields.subject, from: [{ name: "", address: fields.from }], to: [{ name: "", address: fields.to }], date: new Date(`2026-12-0${uid % 9 || 1}T04:30:00Z`) },
});

// One fake server per incoming host, each with its own password, inbox and Sent folder.
let servers;
const imapLog = [];
const server = (user, password, inbox) => ({ user, password, folders: { INBOX: inbox, "Sent Items": [] } });
class FakeImap {
  constructor(options) { this.options = options; this.path = null; }
  on() {}
  async connect() {
    const found = servers[this.options.host];
    imapLog.push({ host: this.options.host, user: this.options.auth.user, secure: this.options.secure });
    if (!found) throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
    const accepted = this.options.auth.accessToken
      ? this.options.auth.accessToken === found.accessToken
      : found.password === this.options.auth.pass;
    if (found.user !== this.options.auth.user || !accepted) {
      throw Object.assign(new Error(`LOGIN failed for ${this.options.auth.user} ${this.options.auth.pass}`), { authenticationFailed: true });
    }
    this.server = found;
  }
  async mailboxOpen(path, options) { assert.equal(options.readOnly, true); this.path = path; return { exists: this.server.folders[path].length }; }
  async list() { return [{ path: "INBOX" }, { path: "Sent Items", specialUse: "\\Sent" }]; }
  get items() { return this.server.folders[this.path]; }
  pick(range, byUid) {
    if (byUid) { const wanted = new Set(String(range).split(",").map(Number)); return this.items.filter((item) => wanted.has(item.uid)); }
    const [from, to] = String(range).split(":").map(Number);
    return this.items.slice(from - 1, to);
  }
  async *fetch(range, _query, options) { yield* this.pick(range, options?.uid).map((item) => ({ ...item, flags: new Set(), source: undefined })); }
  async fetchOne(uid, query) {
    const item = this.items.find((entry) => entry.uid === Number(uid));
    if (!item) return false;
    return query.source ? { uid: item.uid, source: item.source } : { uid: item.uid, size: item.size || item.source.length };
  }
  async search(query) {
    const has = (value, part) => String(value || "").toLowerCase().includes(String(part).toLowerCase());
    const match = (item, rule) => (rule.or ? rule.or.some((one) => match(item, one))
      : Object.entries(rule).every(([key, value]) => has(key === "subject" ? item.envelope.subject : item.envelope[key]?.[0]?.address, value)));
    return this.items.filter((item) => match(item, query)).map((item) => item.uid);
  }
  async append(path, content) { this.server.folders[path].push({ uid: 900 + this.server.folders[path].length, source: content, envelope: {} }); }
  async logout() {}
  close() {}
}

const sent = [];
const smtpAuths = [];
const fakeNodemailer = {
  createTransport(options) {
    return {
      async sendMail(mail) { sent.push({ ...mail, host: options.host, login: options.auth.user }); smtpAuths.push(options.auth); return { messageId: "<sent-1@example.test>" }; },
      async verify() { return true; },
      close() {},
    };
  },
};

const audit = [];
let crypto; let emailService; let senderAccounts; let createFakeFirestore; let database; let baseUrl; let httpServer;
let currentUser;
let requests = 0;
// Two HR users and a settings administrator. A new uid each time keeps the rate limits apart.
const person = (id, extra = {}) => ({ uid: `${id}-${++requests}`, id, name: id, role: "HR", status: "Active", ...extra });
const ADMIN = () => person("HR_ADMIN");
const AMY = () => person("HR_AMY", { permissions: ["payroll"] });
const BEN = () => person("HR_BEN", { permissions: ["payroll"] });

const call = async (method, path, body, who = currentUser) => {
  currentUser = who;
  const response = await fetch(`${baseUrl}/api${path}`, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const bytes = Buffer.from(await response.arrayBuffer());
  const text = bytes.toString("utf8");
  const isJson = (response.headers.get("content-type") || "").includes("json");
  return { status: response.status, headers: response.headers, bytes, text, json: isJson ? JSON.parse(text) : null };
};
const stored = () => Object.values(database.dump("recruitmentSettings")).find((item) => item.key === "email_sender_accounts")?.value;
const add = async (account, userIds) => {
  const response = await call("POST", "/recruitment/email/accounts", { ...account, userIds }, ADMIN());
  assert.equal(response.status, 201, response.text);
  return response.json.data.accounts.find((item) => item.user === account.user).id;
};
const noSecrets = (text, label) => {
  for (const secret of [...PASSWORDS, KEY, "enc:v1:"]) assert.equal(String(text).includes(secret), false, `${label} exposed a secret`);
};
const captureConsole = async (work) => {
  const chunks = [];
  const originals = {};
  for (const method of ["log", "info", "warn", "error"]) { originals[method] = console[method]; console[method] = (...args) => chunks.push(format(...args)); }
  try { await work(); return chunks.join("\n"); } finally { Object.assign(console, originals); }
};
const ids = {};

before(async () => {
  mock.module("imapflow", { namedExports: { ImapFlow: FakeImap } });
  mock.module("nodemailer", { defaultExport: fakeNodemailer });
  crypto = await import("../utils/credentialCrypto.js");
  ({ createFakeFirestore } = await import("./support/fakeFirestore.js"));
  database = createFakeFirestore();
  const proxy = new Proxy({}, { get: (_, key) => database[key] });
  mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore: proxy, firebaseAuth: {}, storageBucket: {}, admin: {} } });
  const write = async (collection, entry) => { audit.push({ collection, ...entry }); return true; };
  mock.module(new URL("../services/auditService.js", import.meta.url).href, { namedExports: { writeAuditEntry: write, logAudit: async () => {}, auditSafe: (value) => value } });
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  const recruitmentFirestore = createRecruitmentFirestoreService({ database: proxy, bucket: {} });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore } });
  const auth = (req, res, next) => (currentUser ? (req.user = currentUser, next()) : res.status(401).json({ success: false }));
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, { defaultExport: auth, namedExports: { verifyToken: auth } });

  emailService = await import("../services/recruitmentEmailService.js");
  senderAccounts = await import("../services/senderAccounts.js");
  const express = (await import("express")).default;
  const app = express();
  app.use(express.json());
  app.use("/api/recruitment", (await import("../routes/recruitment.route.js")).default);
  app.use("/api/mailboxes", (await import("../routes/mailbox.route.js")).default);
  await new Promise((resolve) => { httpServer = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});
after(() => new Promise((resolve) => httpServer.close(resolve)));

beforeEach(async () => {
  process.env.RECRUITMENT_CREDENTIALS_KEY = KEY;
  delete process.env.MAIL_ACCOUNT_LIMIT;
  crypto.resetCredentialKeyBaseline();
  database = createFakeFirestore();
  for (const [id, extra] of [["HR_ADMIN", {}], ["HR_AMY", {}], ["HR_BEN", {}], ["HR_LEFT", { status: "Not Active" }], ["EMP1", { role: "Employee" }]]) {
    database.put("employees", id, { name: id, role: "HR", status: "Active", ...extra });
  }
  database.put("recruitmentSettings", "cfg1", {
    key: "recruitment_email_config",
    value: crypto.encryptMailConfigSecrets({
      officialEmail: MAIN,
      imap: { host: "imap.main.test", port: 993, secure: true, user: MAIN, password: "Imap-Pass-44", enabled: true },
      smtp: { host: "smtp.main.test", port: 465, secure: true, user: MAIN, password: "Main-Smtp-Pass-11", enabled: true },
      sync: { enabled: false, pollInterval: 60000 },
    }),
  });
  emailService.setDynamicMailConfig(null);
  senderAccounts.applySenderSettings(null);
  servers = {
    "imap.main.test": server(MAIN, "Imap-Pass-44", [message(1, { from: "indeed@example.test", to: MAIN, subject: "Application via Indeed", text: "A candidate applied." })]),
    "imap.careers.test": server(CAREERS.user, CAREERS.password, [
      message(2, { from: "linkedin@example.test", to: CAREERS.user, subject: "LinkedIn applicant", html: "<p>Hello <script>alert(1)</script><img src=\"https://tracker.example.test/x.png\">there</p>" }),
      message(3, { from: "Jane Applicant <jane@example.test>".match(/<(.*)>/)[1], to: CAREERS.user, subject: "My CV", text: "Please find it attached.", attachment: { name: "cv \"x\".html", type: "text/html", content: "<b>cv</b>" } }),
    ]),
    "imap.hiring.test": server(HIRING.user, HIRING.password, [message(4, { from: "sam@example.test", to: HIRING.user, subject: "Hiring question", text: "Is the role open?" })]),
  };
  sent.length = 0;
  audit.length = 0;
  imapLog.length = 0;
  ids.careers = await add(CAREERS, ["HR_AMY"]);
  ids.hiring = await add(HIRING, ["HR_BEN"]);
});

const names = async (who) => (await call("GET", "/mailboxes", null, who)).json.data.map((box) => box.label);

test("each HR user sees the shared main mailbox and only the mailboxes opened to them", async () => {
  assert.deepEqual(await names(AMY()), ["Main recruitment mailbox", "Careers"]);
  assert.deepEqual(await names(BEN()), ["Main recruitment mailbox", "Hiring"]);
  // Managing accounts does not by itself open their mail.
  assert.deepEqual(await names(ADMIN()), ["Main recruitment mailbox"]);
  const listed = await call("GET", "/mailboxes", null, AMY());
  noSecrets(listed.text, "the mailbox list");
  assert.deepEqual(Object.keys(listed.json.data[1]).sort(), ["address", "canReceive", "canSend", "id", "label", "main"]);
});

test("another user's mailbox cannot be listed, read, downloaded from or written from", async () => {
  const attempts = [
    ["GET", `/mailboxes/${ids.careers}/messages`], ["GET", `/mailboxes/${ids.careers}/messages/2`],
    ["GET", `/mailboxes/${ids.careers}/messages/3/attachments/0`], ["POST", `/mailboxes/${ids.careers}/messages/2/reply`, { text: "Hi" }],
    ["POST", `/mailboxes/${ids.careers}/send`, { to: "a@example.test", subject: "S", text: "T" }],
  ];
  imapLog.length = 0;
  for (const who of [BEN(), ADMIN()]) {
    for (const [method, path, body] of attempts) {
      const response = await call(method, path, body, { ...who, uid: `${who.uid}-${path}` });
      assert.equal(response.status, 404, `${who.id} ${method} ${path}`);
      assert.equal(response.json.code, "MAILBOX_NOT_FOUND");
    }
  }
  assert.equal(imapLog.length, 0, "no server is contacted");
  assert.equal(sent.length, 0);
  assert.equal((await call("GET", "/mailboxes", null, null)).status, 401);
});

test("the selected mailbox is listed and read with its own login, as plain text", async () => {
  const list = await call("GET", `/mailboxes/${ids.careers}/messages`, null, AMY());
  assert.equal(list.status, 200, list.text);
  assert.deepEqual(list.json.data.messages.map((item) => item.subject), ["My CV", "LinkedIn applicant"]);
  assert.equal(imapLog.at(-1).user, CAREERS.user);
  assert.equal(imapLog.at(-1).secure, true);
  const main = await call("GET", "/mailboxes/main/messages", null, AMY());
  assert.deepEqual(main.json.data.messages.map((item) => item.subject), ["Application via Indeed"]);
  const found = await call("GET", `/mailboxes/${ids.careers}/messages?search=linkedin`, null, AMY());
  assert.deepEqual(found.json.data.messages.map((item) => item.uid), [2]);

  const opened = await call("GET", `/mailboxes/${ids.careers}/messages/2`, null, AMY());
  assert.equal(opened.status, 200, opened.text);
  assert.match(opened.json.data.text, /Hello/);
  // No markup or script reaches the browser; an image address is at most text, never loaded.
  assert.doesNotMatch(opened.text, /<script|<img|<p>|alert\(1\)/);
  assert.equal((await call("GET", `/mailboxes/${ids.careers}/messages/77`, null, AMY())).status, 404);
  assert.deepEqual(audit.filter((entry) => entry.action === "MAILBOX_MESSAGE_OPENED").map((entry) => entry.details.uid), [2]);
  noSecrets(JSON.stringify(audit), "the audit log");
});

test("an attachment is only ever downloaded", async () => {
  const opened = await call("GET", `/mailboxes/${ids.careers}/messages/3`, null, AMY());
  assert.equal(opened.json.data.attachments.length, 1);
  const file = await call("GET", `/mailboxes/${ids.careers}/messages/3/attachments/0`, null, AMY());
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("content-type"), "application/octet-stream");
  assert.match(file.headers.get("content-disposition"), /^attachment; filename="[^"]*"; filename\*=UTF-8''/);
  assert.equal(file.headers.get("x-content-type-options"), "nosniff");
  assert.equal(file.bytes.toString(), "<b>cv</b>");
  assert.equal((await call("GET", `/mailboxes/${ids.careers}/messages/3/attachments/5`, null, AMY())).status, 404);
});

test("a reply goes out from the mailbox that received the message and is threaded", async () => {
  const response = await call("POST", `/mailboxes/${ids.careers}/messages/3/reply`, { text: "Thank you, Jane." }, AMY());
  assert.equal(response.status, 201, response.text);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].login, sent[0].host, sent[0].to, sent[0].subject], [CAREERS.user, CAREERS.host, "jane@example.test", "Re: My CV"]);
  assert.match(sent[0].from, /careers@example\.test/);
  assert.equal(sent[0].inReplyTo, "<m3@example.test>");
  assert.equal(sent[0].replyTo, undefined, "answers come back to this mailbox");
  assert.equal(response.json.data.savedToSent, true);
  assert.equal(servers["imap.careers.test"].folders["Sent Items"].length, 1);
  assert.equal(audit.at(-1).action, "MAILBOX_REPLY_SENT");
  assert.equal(JSON.stringify(audit).includes("Thank you, Jane"), false, "message text is not logged");
});

test("a message holding a password-reset or upload link cannot be opened, downloaded from or replied to", async () => {
  const links = [
    "Set a new password: https://hr.example.test/reset-password?mode=resetPassword&oobCode=fictional-code",
    "Upload here: https://hr.example.test/report-upload#t=fictional-token",
  ];
  servers["imap.main.test"].folders["Sent Items"] = links.map((text, index) => message(10 + index, { from: MAIN, to: "amy@example.test", subject: "Private link", text }));
  servers["imap.main.test"].folders.INBOX.push(message(12, { from: "x@example.test", to: MAIN, subject: "Forwarded", html: "<a href=\"https://hr.example.test/reset-password?oobCode=abc\">here</a>", attachment: { name: "a.txt", type: "text/plain", content: "x" } }));
  for (const [folder, uid] of [["sent", 10], ["sent", 11], ["inbox", 12]]) {
    const who = AMY();
    for (const [method, path, body] of [
      ["GET", `/mailboxes/main/messages/${uid}?folder=${folder}`],
      ["GET", `/mailboxes/main/messages/${uid}/attachments/0?folder=${folder}`],
      ["POST", `/mailboxes/main/messages/${uid}/reply`, { text: "Hi", folder }],
    ]) {
      const response = await call(method, path, body, who);
      assert.equal(response.status, 403, `${method} ${path}`);
      assert.equal(response.json.code, "MESSAGE_PROTECTED");
      assert.doesNotMatch(response.text, /oobCode|#t=|fictional-/);
    }
  }
  assert.equal(sent.length, 0);
});

test("a new email uses the selected mailbox, to one valid address", async () => {
  for (const body of [{ to: "a@example.test, b@example.test", subject: "S", text: "T" }, { to: "a@example.test", subject: "", text: "T" }, { to: "a@example.test", subject: "S", text: " " }]) {
    assert.equal((await call("POST", `/mailboxes/${ids.hiring}/send`, body, BEN())).status, 400);
  }
  assert.equal(sent.length, 0);
  const response = await call("POST", `/mailboxes/${ids.hiring}/send`, { to: "pat@example.test", subject: "Interview\r\nBcc: x@example.test", text: "Hello" }, BEN());
  assert.equal(response.status, 201, response.text);
  assert.deepEqual([sent[0].login, sent[0].to], [HIRING.user, "pat@example.test"]);
  assert.doesNotMatch(sent[0].subject, /[\r\n]/);
  assert.equal(sent[0].bcc, undefined);
});

test("a wrong password or unreachable server is explained without revealing anything", async () => {
  servers["imap.careers.test"].password = "changed-at-the-provider";
  let response;
  const output = await captureConsole(async () => { response = await call("GET", `/mailboxes/${ids.careers}/messages`, null, AMY()); });
  assert.equal(response.status, 502);
  assert.equal(response.json.code, "MAILBOX_AUTH_FAILED");
  noSecrets(response.text, "the reply");
  noSecrets(output, "the server log");
  delete servers["imap.careers.test"];
  await captureConsole(async () => { response = await call("GET", `/mailboxes/${ids.careers}/messages`, null, AMY()); });
  assert.equal(response.json.code, "MAILBOX_UNREACHABLE");
});

test("removing someone from the access list, or the account, closes it to them at once", async () => {
  assert.equal((await call("PUT", `/recruitment/email/accounts/${ids.careers}`, { ...CAREERS, password: "", userIds: ["HR_BEN"] }, ADMIN())).status, 200);
  assert.deepEqual(await names(AMY()), ["Main recruitment mailbox"]);
  assert.deepEqual(await names(BEN()), ["Main recruitment mailbox", "Careers", "Hiring"]);
  assert.equal((await call("DELETE", `/recruitment/email/accounts/${ids.careers}`, null, ADMIN())).status, 200);
  assert.equal((await call("GET", `/mailboxes/${ids.careers}/messages`, null, BEN())).status, 404);
});

test("only settings managers choose who has access, and only active HR users can be chosen", async () => {
  assert.equal((await call("PUT", `/recruitment/email/accounts/${ids.careers}`, { ...CAREERS, password: "", userIds: ["HR_BEN"] }, BEN())).status, 403);
  assert.equal((await call("GET", "/mailboxes/users", null, BEN())).status, 403);
  assert.deepEqual((await call("GET", "/mailboxes/users", null, ADMIN())).json.data.map((user) => user.id), ["HR_ADMIN", "HR_AMY", "HR_BEN"]);
  for (const userIds of [["HR_LEFT"], ["EMP1"], ["nobody"], "HR_AMY", ["../x"]]) {
    const response = await call("PUT", `/recruitment/email/accounts/${ids.careers}`, { ...CAREERS, password: "", userIds }, ADMIN());
    assert.equal(response.status, 400, JSON.stringify(userIds));
  }
  assert.deepEqual(stored().accounts[0].userIds, ["HR_AMY"]);
  assert.deepEqual(audit.find((entry) => entry.action === "RECRUITMENT_SENDER_ADDED").details.userIds, ["HR_AMY"]);
});

test("a saved password is never pointed at another incoming server", async () => {
  const change = (extra) => call("PUT", `/recruitment/email/accounts/${ids.careers}`, { ...CAREERS, password: "", ...extra }, ADMIN());
  for (const extra of [{ imapHost: "imap.attacker.test" }, { imapPort: 143 }, { imapSecure: false }]) {
    const response = await change(extra);
    assert.equal(response.status, 400, JSON.stringify(extra));
    assert.equal(response.json.code, "MAIL_CREDENTIALS_REQUIRED");
  }
  assert.equal(stored().accounts[0].imapHost, "imap.careers.test");
  assert.equal((await change({ label: "Careers team" })).status, 200);
  for (const secret of PASSWORDS) assert.equal(JSON.stringify(stored()).includes(secret), false, "stored passwords are encrypted");
});

test("testing an account checks incoming and outgoing without sending", async () => {
  const ok = await call("POST", `/recruitment/email/accounts/${ids.careers}/test`, null, ADMIN());
  assert.equal(ok.status, 200, ok.text);
  assert.match(ok.json.message, /smtp\.careers\.test and imap\.careers\.test/);
  assert.equal(sent.length, 0);
});

test("QA R4-5: when only the incoming server cannot be reached, sending is still reported as working", async () => {
  const saved = servers["imap.careers.test"];
  delete servers["imap.careers.test"];
  try {
    const response = await call("POST", `/recruitment/email/accounts/${ids.careers}/test`, null, ADMIN());
    assert.equal(response.status, 200, response.text);
    assert.equal(response.json.data.outgoing.ok, true);
    assert.equal(response.json.data.incoming.ok, false);
    assert.match(response.json.message, /^Sending works: signed in to smtp\.careers\.test/);
    assert.match(response.json.message, /Incoming mail \(imap\.careers\.test\) could not be checked/);
    assert.equal(sent.length, 0);
  } finally { servers["imap.careers.test"] = saved; }
});

test("three mailboxes by default; MAIL_ACCOUNT_LIMIT allows more", async () => {
  const third = { ...CAREERS, label: "Third", user: "third@example.test", userIds: [] };
  assert.equal((await call("POST", "/recruitment/email/accounts", third, ADMIN())).status, 400);
  process.env.MAIL_ACCOUNT_LIMIT = "5";
  assert.equal((await call("POST", "/recruitment/email/accounts", third, ADMIN())).status, 201);
  assert.equal((await call("GET", "/recruitment/email/accounts", null, ADMIN())).json.data.maxAccounts, 5);
});

test("only a mailbox administrator changes who may open a mailbox", async () => {
  const settingsOnly = () => person("HR_ADMIN", { permissions: ["settings"] });
  const change = (extra, who) => call("PUT", `/recruitment/email/accounts/${ids.careers}`, { ...CAREERS, password: "", ...extra }, who);
  for (const userIds of [["HR_ADMIN"], ["HR_AMY", "HR_ADMIN"], []]) {
    const refused = await change({ userIds }, settingsOnly());
    assert.equal(refused.status, 403, JSON.stringify(userIds));
    assert.equal(refused.json.code, "PERMISSION_REQUIRED");
  }
  const third = { ...CAREERS, label: "Third", user: "third@example.test", userIds: ["HR_ADMIN"] };
  process.env.MAIL_ACCOUNT_LIMIT = "5";
  assert.equal((await call("POST", "/recruitment/email/accounts", third, settingsOnly())).status, 403);
  assert.deepEqual(stored().accounts.map((account) => account.userIds), [["HR_AMY"], ["HR_BEN"]]);
  // Other details can still be changed, with or without the unchanged list.
  assert.equal((await change({ label: "Careers team", userIds: ["HR_AMY"] }, settingsOnly())).status, 200);
  assert.equal((await change({ label: "Careers" }, settingsOnly())).status, 200);
  assert.equal((await call("GET", "/recruitment/email/accounts", null, settingsOnly())).json.data.canAssignUsers, false);
  const granted = person("HR_ADMIN", { permissions: ["settings", "mailbox_admin"] });
  assert.equal((await change({ userIds: ["HR_BEN"] }, granted)).status, 200);
  assert.equal((await call("GET", "/recruitment/email/accounts", null, ADMIN())).json.data.canAssignUsers, true);
});

// --- Microsoft 365 sign-in ----------------------------------------------------------------
// Microsoft's token service is a fake: nothing leaves this computer and every token is made up.
const TENANT = "contoso.example";
let realFetch;
const OUTLOOK = { label: "Outlook", user: "talent@example.test", auth: "microsoft", host: "evil.example.test", imapHost: "evil.example.test" };
const SETTINGS_ONLY = () => person("HR_AMY", { permissions: ["settings"] });

const fakeMicrosoft = () => {
  const microsoft = { requests: [], signedInAs: OUTLOOK.user, expiresIn: 3600, refused: false, issued: 0 };
  const real = globalThis.fetch;
  realFetch = real;
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith("https://login.microsoftonline.com/")) return real(url, options);
    const form = Object.fromEntries(options.body);
    microsoft.requests.push({ url: String(url), ...form });
    if (microsoft.refused) return Response.json({ error: "invalid_grant" }, { status: 400 });
    microsoft.issued += 1;
    const accessToken = `access-token-${microsoft.issued}`;
    if (servers["outlook.office365.com"]) servers["outlook.office365.com"].accessToken = accessToken;
    const claims = Buffer.from(JSON.stringify({ preferred_username: microsoft.signedInAs })).toString("base64url");
    return Response.json({ access_token: accessToken, refresh_token: `refresh-token-${microsoft.issued}`, expires_in: microsoft.expiresIn, id_token: `x.${claims}.y` });
  };
  return microsoft;
};
const configureMicrosoft = () => {
  process.env.MS_OAUTH_CLIENT_ID = "client-id-for-tests";
  process.env.MS_OAUTH_CLIENT_SECRET = "client-secret-for-tests";
  process.env.MS_OAUTH_TENANT = TENANT;
};
const unconfigureMicrosoft = () => {
  for (const name of ["MS_OAUTH_CLIENT_ID", "MS_OAUTH_CLIENT_SECRET", "MS_OAUTH_TENANT", "ALLOW_REAL_MESSAGES"]) delete process.env[name];
  if (realFetch) globalThis.fetch = realFetch;
};
const replaceSecondAccount = async () => {
  assert.equal((await call("DELETE", `/recruitment/email/accounts/${ids.hiring}`, null, ADMIN())).status, 200);
  servers["outlook.office365.com"] = server(OUTLOOK.user, "no-password-login", [message(5, { from: "kim@example.test", to: OUTLOOK.user, subject: "Outlook applicant", text: "Hello from Outlook." })]);
};
const connect = async (id, who = ADMIN()) => {
  const started = await call("POST", `/recruitment/email/accounts/${id}/microsoft/authorize`, {}, who);
  assert.equal(started.status, 200, started.text);
  return new URL(started.json.data.url);
};
const complete = (url, who = ADMIN()) => call("POST", "/recruitment/email/microsoft/complete", { code: "code-from-microsoft", state: url.searchParams.get("state") }, who);

test("Microsoft 365 sign-in is offered only when the server is set up for it", async () => {
  const listed = await call("GET", "/recruitment/email/accounts", null, ADMIN());
  assert.equal(listed.json.data.microsoftAvailable, false);
  await call("DELETE", `/recruitment/email/accounts/${ids.hiring}`, null, ADMIN());
  const refused = await call("POST", "/recruitment/email/accounts", OUTLOOK, ADMIN());
  assert.equal(refused.status, 400, refused.text);
});

test("a Microsoft 365 mailbox is connected by its own sign-in, then read and sent from with tokens", async () => {
  configureMicrosoft();
  const microsoft = fakeMicrosoft();
  try {
    await replaceSecondAccount();
    const id = await add(OUTLOOK, ["HR_AMY"]);
    const account = () => stored().accounts.find((item) => item.id === id);
    // Whatever server was typed, only Microsoft's are kept, so a token cannot be sent elsewhere.
    assert.deepEqual([account().host, account().imapHost, account().password], ["smtp.office365.com", "outlook.office365.com", undefined]);
    const early = await call("POST", `/recruitment/email/accounts/${id}/activate`, {}, ADMIN());
    assert.equal(early.status, 400);
    assert.match(early.json.message, /Connect this mailbox/);
    assert.equal((await call("POST", `/recruitment/email/accounts/${id}/microsoft/authorize`, {}, SETTINGS_ONLY())).status, 403);

    const first = await connect(id);
    assert.equal(first.origin + first.pathname, `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`);
    assert.equal(first.searchParams.get("code_challenge_method"), "S256");
    assert.match(first.searchParams.get("redirect_uri"), /\/oauth\/microsoft$/);
    // Only the person who started it can finish it.
    assert.equal((await complete(first, person("HR_BEN"))).status, 400);
    microsoft.signedInAs = "someone-else@example.test";
    const wrong = await complete(first);
    assert.equal(wrong.status, 400);
    assert.match(wrong.json.message, /Sign in as talent@example\.test/);
    assert.deepEqual(database.dump("mailOAuthTokens"), {});
    // The attempt is used up, even though it failed.
    microsoft.signedInAs = OUTLOOK.user;
    assert.equal((await complete(first)).status, 400);

    const second = await connect(id);
    let done;
    const log = await captureConsole(async () => { done = await complete(second); });
    assert.equal(done.status, 200, done.text);
    assert.equal(done.json.data.accounts.find((item) => item.id === id).connected, true);
    const exchange = microsoft.requests.at(-1);
    assert.equal(exchange.grant_type, "authorization_code");
    assert.ok(exchange.code_verifier.length >= 43);
    const kept = JSON.stringify([database.dump("mailOAuthTokens"), database.dump("mailOAuthStates")]);
    assert.doesNotMatch(kept, /refresh-token-|access-token-/);
    assert.doesNotMatch(done.text + log, /refresh-token-|access-token-|client-secret-for-tests/);
    assert.equal((await complete(second)).status, 400, "a finished attempt cannot be replayed");

    const inbox = await call("GET", `/mailboxes/${id}/messages`, null, AMY());
    assert.equal(inbox.status, 200, inbox.text);
    assert.equal(inbox.json.data.messages[0].subject, "Outlook applicant");
    process.env.ALLOW_REAL_MESSAGES = "true"; // the sender is a fake: nothing is sent
    const sentNow = await call("POST", `/mailboxes/${id}/send`, { to: "kim@example.test", subject: "Hello", text: "Thank you." }, AMY());
    assert.equal(sentNow.status, 201, sentNow.text);
    assert.equal(sent.at(-1).host, "smtp.office365.com");
    assert.equal(smtpAuths.at(-1).type, "OAuth2");
    assert.match(smtpAuths.at(-1).accessToken, /^access-token-/);
    assert.equal(smtpAuths.at(-1).pass, undefined);
    assert.equal((await call("POST", `/recruitment/email/accounts/${id}/activate`, {}, ADMIN())).status, 200);
  } finally {
    unconfigureMicrosoft();
  }
});

test("an expired Microsoft token is renewed, a withdrawn one asks for reconnection, and removal forgets it", async () => {
  configureMicrosoft();
  const microsoft = fakeMicrosoft();
  try {
    await replaceSecondAccount();
    const id = await add(OUTLOOK, ["HR_AMY"]);
    microsoft.expiresIn = 30; // less than the safety margin, so the next use renews it
    assert.equal((await complete(await connect(id))).status, 200);
    assert.equal((await call("GET", `/mailboxes/${id}/messages`, null, AMY())).status, 200);
    assert.equal(microsoft.requests.at(-1).grant_type, "refresh_token");
    assert.equal(microsoft.requests.at(-1).refresh_token, "refresh-token-1");
    assert.equal((await call("GET", `/mailboxes/${id}/messages`, null, AMY())).status, 200);
    assert.equal(microsoft.requests.at(-1).refresh_token, "refresh-token-2", "the newest refresh token is kept");

    microsoft.refused = true;
    const withdrawn = await call("GET", `/mailboxes/${id}/messages`, null, AMY());
    assert.equal(withdrawn.status, 502);
    assert.match(withdrawn.json.message, /Connect it again/);

    assert.equal((await call("DELETE", `/recruitment/email/accounts/${id}`, null, ADMIN())).status, 200);
    assert.deepEqual(database.dump("mailOAuthTokens"), {});
  } finally {
    unconfigureMicrosoft();
  }
});

test("pages that only report email status see the saved mailbox on a cold instance", async () => {
  // A hosted instance starts with nothing in memory; the saved settings live in the database.
  for (const path of ["/recruitment/status", "/recruitment/communication/status", "/recruitment/reminders/settings"]) {
    emailService.setDynamicMailConfig(null);
    const response = await call("GET", path, null, AMY());
    assert.equal(response.status, 200, response.text);
    const data = response.json.data;
    const configured = path === "/recruitment/status" ? data.email : path.includes("reminders") ? data.providers.email.configured : data.email.configured;
    assert.equal(configured, true, `${path} reported email as not configured`);
    noSecrets(response.text, path);
  }
});
