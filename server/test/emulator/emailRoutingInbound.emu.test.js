// Incoming mail for three independent mailboxes (A = main, B, C), end to end:
// fake IMAP server -> background sync -> Central Inbox data -> reply / acknowledgement by SMTP.
//
// Runs only against the Firebase Emulator Suite and loopback fake IMAP/SMTP servers. Every
// address, message, password and candidate here is synthetic. Nothing leaves this computer.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import net from "node:net";
import { after, before, beforeEach, mock, test } from "node:test";
import { format } from "node:util";
import express from "express";
import { simpleParser } from "mailparser";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";
import { createDeliveringSmtpServer, createFakeImapServer } from "../support/fakeMailServers.js";
import { getTestCertificate } from "../support/testCertificate.js";

const gitOpenSsl = "C:\\Program Files\\Git\\usr\\bin";
if (process.platform === "win32" && existsSync(gitOpenSsl)) process.env.PATH = `${gitOpenSsl};${process.env.PATH || ""}`;

process.env.DOTENV_CONFIG_PATH = "no-such-env-file";
process.env.FUNCTIONS_EMULATOR = "true";
process.env.NODE_ENV = "test";
process.env.RECRUITMENT_CREDENTIALS_KEY = randomBytes(32).toString("base64");

const certificate = getTestCertificate();
const skip = certificate ? false : "openssl is not available to create a test certificate";

// Everything the code prints is kept, so a test can prove no password reached the logs.
const LOG = [];
for (const method of ["log", "info", "warn", "error", "debug"]) {
  console[method] = (...args) => { LOG.push(format(...args)); };
}

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const USERS = {
  HR1: { id: "HR1", uid: "hr1", name: "Synthetic HR One", role: "HR", status: "Active" },
  HR2: { id: "HR2", uid: "hr2", name: "Synthetic HR Two", role: "HR", status: "Active" },
};
const passThrough = (req, res, next) => {
  req.user = USERS[req.headers["x-test-user"]] || USERS.HR1;
  next();
};
mock.module(new URL("../../middleware/authMiddleware.js", import.meta.url).href, {
  defaultExport: passThrough,
  namedExports: { verifyToken: passThrough },
});

const emailService = await import("../../services/recruitmentEmailService.js");
const routing = await import("../../services/emailRoutingService.js");
const senderAccounts = await import("../../services/senderAccounts.js");
const credentialCrypto = await import("../../utils/credentialCrypto.js");
const mailboxService = await import("../../services/mailboxService.js");
const { secretVariants } = await import("../../utils/mailSecurity.js");
const { default: recruitmentRouter } = await import("../../routes/recruitment.route.js");
const { recruitmentFirestore } = await import("../../services/recruitmentFirebaseService.js");

const JOB_ID = "job-inbound";
const MAILBOXES = {
  main: { id: "main", address: "a@example.test", password: "Synthetic-A-Password-11", imap: null, smtp: null },
  b: { id: "b", address: "b@example.test", password: "Synthetic-B-Password-22", imap: null, smtp: null },
  c: { id: "c", address: "c@example.test", password: "Synthetic-C-Password-33", imap: null, smtp: null },
};
const BOXES = [MAILBOXES.main, MAILBOXES.b, MAILBOXES.c];
const NEVER_IN_OUTPUT = BOXES.map((box) => ({ user: box.address, password: box.password }));

// ---------- synthetic messages ----------
const plain = ({ id, from = "Outside Sender <outside@example.org>", to, subject = "Test", text = "Hello, this is a test message." }) =>
  Buffer.from([
    `Message-ID: ${id}`, `From: ${from}`, `To: ${to}`, `Subject: ${subject}`,
    "Date: Mon, 23 Nov 2026 09:00:00 +0000", "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8", "", text,
  ].join("\r\n"));
const application = ({ id, from, to, name = "Synthetic Candidate" }) =>
  plain({ id, from, to, subject: "Application for Software Developer", text: `Name: ${name}\nI am applying for the Software Developer position.` });

// ---------- harness ----------
let httpServer;
let baseUrl;

const wipe = () => fetch(
  `http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`,
  { method: "DELETE" },
);

const accountFor = (box, overrides = {}) => ({
  id: box.id,
  label: box.id === "b" ? "10x Landscaping" : "Buffalo Tree Services",
  host: "localhost",
  port: box.smtp.port,
  secure: false,
  user: box.address,
  password: credentialCrypto.encryptSecret(box.password, credentialCrypto.loadCredentialKey(), `recruitment-mail:sender:${box.id}:password`),
  imapHost: "localhost",
  imapPort: box.imap.port,
  imapSecure: true,
  auth: "password",
  userIds: ["HR1"],
  ...overrides,
});

// The accounts are kept in memory (as the sync reads them) and also saved in the database, because
// every request to the API reloads the saved settings first, exactly as the real server does.
const saveAccounts = async (value) => {
  senderAccounts.applySenderSettings({ value });
  await firestore.collection("recruitmentSettings").doc("sender-accounts").set({ key: senderAccounts.SENDER_SETTINGS_KEY, value });
};

const configure = async ({ b = {}, c = {}, mainEnabled = true } = {}) => {
  emailService.setDynamicMailConfig({
    imap: { host: "localhost", port: MAILBOXES.main.imap.port, secure: true, user: MAILBOXES.main.address, password: MAILBOXES.main.password, enabled: mainEnabled },
    smtp: { host: "localhost", port: MAILBOXES.main.smtp.port, secure: false, user: MAILBOXES.main.address, password: MAILBOXES.main.password, enabled: true },
    sync: { enabled: true },
  });
  // The Settings "use this account" switch points at C. It must not affect anything below.
  await saveAccounts({ activeId: "c", accounts: [accountFor(MAILBOXES.b, b), accountFor(MAILBOXES.c, c)] });
};

const setMessages = ({ a = [], b = [], c = [] }) => {
  for (const [box, list] of [[MAILBOXES.main, a], [MAILBOXES.b, b], [MAILBOXES.c, c]]) {
    box.imap.messages.length = 0;
    box.imap.messages.push(...list);
  }
};

const enableAcknowledgements = async () => {
  const template = await recruitmentFirestore.templates.get("application_acknowledgement");
  await recruitmentFirestore.templates.save("application_acknowledgement", {
    name: template.name, enabled: true, subject: template.subject, body: template.body,
  }, { uid: "synthetic-hr", name: "Synthetic HR" });
};

const syncAll = () => routing.syncAllMailboxes();
const rows = () => recruitmentFirestore.list("recruitmentEmailReplies", { limit: 200 });
const rowFor = async (box, id) => (await rows()).find((row) => row.mailboxId === box.id && row.providerMessageId === id);
const applications = () => firestore.collection("recruitmentApplications").get();
const stateOf = async (id) => (await firestore.collection("mailboxSyncState").doc(id).get()).data();
const statusOf = async (id) => (await routing.getMailboxSyncStatuses()).find((status) => status.mailboxId === id);
const sentBy = (box) => box.smtp.messages;
const idFor = (prefix, box) => `<${prefix}-${box.id}@example.test>`;
const api = async (path, { method = "GET", user = "HR1", body } = {}) => {
  const response = await fetch(`${baseUrl}/api/recruitment${path}`, {
    method,
    headers: { "content-type": "application/json", "x-test-user": user },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, json: await response.json().catch(() => ({})) };
};
const connections = () => BOXES.map((box) => box.imap.record.connections);

before(async () => {
  if (skip) return;
  routing.timeouts.loginGap = 0;
  for (const box of BOXES) {
    box.imap = await createFakeImapServer({ tls: certificate, acceptLogin: true }).start("::");
    box.smtp = await createDeliveringSmtpServer({ tls: certificate }).start("::");
  }
  const app = express();
  app.use(express.json());
  app.use("/api/recruitment", recruitmentRouter);
  await new Promise((resolve) => { httpServer = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  if (skip) return;
  await new Promise((resolve) => httpServer.close(resolve));
  await Promise.all(BOXES.flatMap((box) => [box.imap.stop(), box.smtp.stop()]));
});

beforeEach(async () => {
  if (skip) return;
  await wipe();
  await firestore.collection("recruitmentJobs").doc(JOB_ID).set({
    title: "Software Developer", normalizedTitle: "software developer", status: "Open", createdAt: "2026-01-01T00:00:00.000Z",
  });
  for (const box of BOXES) {
    box.smtp.messages.length = 0;
    box.smtp.rules.refuse = () => null;
    box.imap.uidValidity = 1;
    box.imap.uids = null;
    box.imap.selectError = "";
    box.imap.failFetch.clear();
  }
  await configure();
  setMessages({});
});

// ---------- Tests 1-4: each mailbox, then all three together ----------
for (const box of BOXES) {
  test(`mailbox ${box.id}: a plain test email from outside reaches the Central Inbox with its own identity`, { skip }, async () => {
    await syncAll(); // first check of an empty mailbox
    const id = idFor("plain", box);
    setMessages({ [box.id === "main" ? "a" : box.id]: [plain({ id, to: box.address })] });
    const result = await syncAll();
    assert.equal(result.success, true, JSON.stringify(result));
    assert.equal(result.errorCount, 0);

    const row = await rowFor(box, id);
    assert.ok(row, `${box.id}: the email is not in the Central Inbox`);
    assert.equal(row.mailboxAddress, box.address);
    assert.equal(row.toEmail, box.address);
    assert.equal(row.fromEmail, "outside@example.org");
    assert.equal(row.subject, "Test");
    assert.match(row.body, /this is a test message/);
    assert.ok(row.threadId && row.receivedAt && row.source);
    assert.deepEqual(row.attachments, []);
    assert.notEqual(row.processingStatus, "Failed");

    const listed = await recruitmentFirestore.mailbox.list({ box: "inbox", mailboxId: box.id, allowedMailboxIds: ["main", "b", "c"] });
    assert.equal(listed.length, 1);
    assert.equal(listed[0].mailboxId, box.id);
    assert.equal((await applications()).size, 0, "a plain test message must not create an application");
    assert.equal(sentBy(box).length, 0, "a plain test message must not be acknowledged");
  });
}

test("simultaneous emails reach the Central Inbox, each in its own mailbox", { skip }, async () => {
  await syncAll();
  setMessages({
    a: [plain({ id: idFor("sim", MAILBOXES.main), to: MAILBOXES.main.address })],
    b: [plain({ id: idFor("sim", MAILBOXES.b), to: MAILBOXES.b.address })],
    c: [plain({ id: idFor("sim", MAILBOXES.c), to: MAILBOXES.c.address })],
  });
  const result = await syncAll();
  assert.equal(result.success, true, JSON.stringify(result));
  const all = await rows();
  assert.equal(all.length, 3);
  for (const box of BOXES) {
    const mine = all.filter((row) => row.mailboxId === box.id);
    assert.equal(mine.length, 1, `${box.id} has ${mine.length} messages`);
    assert.equal(mine[0].mailboxAddress, box.address);
    assert.equal(mine[0].providerMessageId, idFor("sim", box));
  }
  assert.equal(new Set(all.map((row) => row.threadId)).size, 3);
  const everything = await recruitmentFirestore.mailbox.list({ box: "inbox", allowedMailboxIds: ["main", "b", "c"] });
  assert.equal(everything.length, 3);
});

// ---------- the two reported symptoms ----------
test("mail that was already waiting when a mailbox is first checked is imported, with no automatic reply", { skip }, async () => {
  await enableAcknowledgements();
  setMessages({
    a: [application({ id: idFor("old", MAILBOXES.main), from: "Old A <old-a@example.org>", to: MAILBOXES.main.address })],
    b: [plain({ id: idFor("old", MAILBOXES.b), to: MAILBOXES.b.address })],
    c: [application({ id: idFor("old", MAILBOXES.c), from: "Old C <old-c@example.org>", to: MAILBOXES.c.address })],
  });
  const result = await syncAll(); // the very first check of all three
  assert.equal(result.success, true, JSON.stringify(result));
  const all = await rows();
  assert.equal(all.length, 3, "earlier mail must not be dropped on the first check");
  assert.deepEqual(all.map((row) => row.mailboxId).sort(), ["b", "c", "main"]);
  assert.equal(all.every((row) => row.processingStatus === "Imported"), true);
  assert.equal((await applications()).size, 0, "earlier mail must not create applications");
  for (const box of BOXES) assert.equal(sentBy(box).length, 0, `${box.id} must not reply to earlier mail`);
  for (const box of BOXES) assert.equal((await statusOf(box.id)).status, "Synced");
});

test("a mailbox that was checked by the earlier version recovers the messages it silently skipped", { skip }, async () => {
  const when = "2026-12-01T00:00:00.000Z";
  // What the earlier version left behind: a checkpoint past two messages that were never stored.
  await firestore.collection("mailboxSyncState").doc("c").set({
    mailboxId: "c", uidValidity: 1, lastUid: 2, baselineAt: when, lastSuccessfulSyncAt: when, lastSyncCompletedAt: when, failureCount: 0,
  });
  setMessages({ c: [
    plain({ id: "<legacy-1@example.test>", to: MAILBOXES.c.address }),
    plain({ id: "<legacy-2@example.test>", to: MAILBOXES.c.address }),
    plain({ id: "<legacy-3@example.test>", to: MAILBOXES.c.address }),
  ] });
  const before = await statusOf("c");
  assert.notEqual(before.status, "Synced", "a mailbox the earlier version baselined must not claim to be synced");
  const result = await routing.syncMailboxOnce("c");
  assert.equal(result.success, true, JSON.stringify(result));
  const mine = (await rows()).filter((row) => row.mailboxId === "c");
  assert.equal(mine.length, 3);
  assert.equal(mine.filter((row) => row.processingStatus === "Imported").length, 2);
  assert.equal((await statusOf("c")).status, "Synced");
  const again = await routing.syncMailboxOnce("c");
  assert.equal((await rows()).length, 3, "a second check must not duplicate anything");
  assert.equal(again.detectedCount, 0);
});

// ---------- acknowledgement and reply by the original mailbox ----------
test("the background pass acknowledges each mailbox from itself, whatever the Settings switch says", { skip }, async () => {
  await enableAcknowledgements();
  assert.equal(emailService.getRecruitmentSmtpConfig().user, MAILBOXES.c.address, "the Settings switch is set to C");
  await syncAll();
  setMessages({
    a: [application({ id: idFor("app", MAILBOXES.main), from: "Candidate A <cand-a@example.org>", to: MAILBOXES.main.address })],
    b: [application({ id: idFor("app", MAILBOXES.b), from: "Candidate B <cand-b@example.org>", to: MAILBOXES.b.address })],
    c: [application({ id: idFor("app", MAILBOXES.c), from: "Candidate C <cand-c@example.org>", to: MAILBOXES.c.address })],
  });
  // Exactly what the scheduled job does: no user, no browser.
  await syncAll();
  await emailService.processEmailOutbox();
  for (const box of BOXES) {
    assert.equal(sentBy(box).length, 1, `${box.id} sent ${sentBy(box).length} acknowledgements`);
    const ack = await simpleParser(sentBy(box)[0].raw);
    assert.equal(ack.from.value[0].address, box.address);
    assert.equal(ack.replyTo, undefined);
    assert.equal(ack.to.value[0].address, `cand-${box.id === "main" ? "a" : box.id}@example.org`);
  }
  // Running the same pass again, or processing the outbox again, never sends a second one.
  await syncAll();
  await emailService.processEmailOutbox();
  for (const box of BOXES) assert.equal(sentBy(box).length, 1);
});

test("a reply goes out from the mailbox that received the message, whichever account Settings has switched on", { skip }, async () => {
  await syncAll();
  setMessages({
    a: [plain({ id: idFor("reply", MAILBOXES.main), to: MAILBOXES.main.address, from: "Person A <person-a@example.org>" })],
    b: [plain({ id: idFor("reply", MAILBOXES.b), to: MAILBOXES.b.address, from: "Person B <person-b@example.org>" })],
    c: [plain({ id: idFor("reply", MAILBOXES.c), to: MAILBOXES.c.address, from: "Person C <person-c@example.org>" })],
  });
  await syncAll();
  for (const box of BOXES) {
    const row = await rowFor(box, idFor("reply", box));
    const response = await api(`/mail/received/${row.id}/reply`, { method: "POST", body: { body: "Synthetic reply" } });
    assert.equal(response.status, 200, JSON.stringify(response.json));
  }
  for (const box of BOXES) {
    assert.equal(sentBy(box).length, 1, `${box.id} sent ${sentBy(box).length} replies`);
    const reply = await simpleParser(sentBy(box)[0].raw);
    assert.equal(reply.from.value[0].address, box.address);
    assert.equal(reply.inReplyTo, idFor("reply", box));
    assert.ok(String(reply.references || "").includes(idFor("reply", box)));
    assert.equal(reply.replyTo, undefined);
  }
  assert.equal(emailService.getRecruitmentSmtpConfig().user, MAILBOXES.c.address, "the Settings switch is still C");
});

// ---------- Test 5: duplicates ----------
test("processing the same email twice keeps one record per mailbox and Message-ID", { skip }, async () => {
  await syncAll();
  const shared = "<shared-id@example.test>";
  setMessages({
    a: [plain({ id: shared, to: MAILBOXES.main.address })],
    b: [plain({ id: shared, to: MAILBOXES.b.address })],
  });
  await syncAll();
  await syncAll();
  // Forget the checkpoints so everything is fetched again.
  for (const id of ["main", "b", "c"]) await firestore.collection("mailboxSyncState").doc(id).set({ lastUid: 0 }, { merge: true });
  await syncAll();
  const all = await rows();
  assert.equal(all.length, 2, "one record for each mailbox that received the message");
  assert.deepEqual(all.map((row) => row.mailboxId).sort(), ["b", "main"]);
  assert.equal(new Set(all.map((row) => row.threadId)).size, 2);
});

// ---------- Test 6: retries and recovery ----------
test("one mailbox being unreachable does not stop the others, and it recovers by itself", { skip }, async () => {
  await syncAll();
  const port = MAILBOXES.b.imap.port;
  await MAILBOXES.b.imap.stop();
  setMessages({
    a: [plain({ id: idFor("down", MAILBOXES.main), to: MAILBOXES.main.address })],
    c: [plain({ id: idFor("down", MAILBOXES.c), to: MAILBOXES.c.address })],
  });
  const during = await syncAll();
  assert.equal(during.success, false);
  const failed = during.mailboxes.find((item) => item.mailboxId === "b");
  assert.equal(failed.success, false);
  assert.equal((await rows()).length, 2, "A and C were still collected");
  const status = await statusOf("b");
  assert.equal(status.status, "Error");
  assert.equal(status.lastErrorCode, "CONNECTION_REFUSED");
  assert.equal(status.failureCount, 1);
  assert.equal((await statusOf("main")).status, "Synced");
  assert.equal((await statusOf("c")).status, "Synced");

  await MAILBOXES.b.imap.start("::", port);
  setMessages({ a: MAILBOXES.main.imap.messages.slice(), c: MAILBOXES.c.imap.messages.slice(), b: [plain({ id: idFor("down", MAILBOXES.b), to: MAILBOXES.b.address })] });
  const after = await syncAll();
  assert.equal(after.success, true, JSON.stringify(after));
  assert.equal((await rows()).length, 3);
  const recovered = await statusOf("b");
  assert.equal(recovered.status, "Synced");
  assert.equal(recovered.failureCount, 0);
  assert.equal(recovered.lastError, null);
});

test("a database failure while saving a message is reported, retried and never duplicates", { skip }, async () => {
  await syncAll();
  setMessages({ b: [plain({ id: idFor("db", MAILBOXES.b), to: MAILBOXES.b.address })] });
  const original = recruitmentFirestore.create;
  let failures = 0;
  recruitmentFirestore.create = async (table, ...rest) => {
    if (table === "recruitmentEmailReplies" && failures === 0) {
      failures += 1;
      throw Object.assign(new Error("synthetic storage outage"), { code: 14 });
    }
    return original.call(recruitmentFirestore, table, ...rest);
  };
  try {
    const first = await routing.syncMailboxOnce("b");
    assert.equal(first.success, false);
    assert.equal(first.errorCount, 1);
    assert.equal((await rows()).length, 0);
    const status = await statusOf("b");
    assert.equal(status.status, "Error");
    assert.equal(status.lastErrorCode, "STORAGE_ERROR");
    assert.equal((await stateOf("b")).lastUid, 0, "the checkpoint must not move past an unsaved message");
  } finally {
    recruitmentFirestore.create = original;
  }
  const second = await routing.syncMailboxOnce("b");
  assert.equal(second.success, true, JSON.stringify(second));
  assert.equal((await rows()).length, 1);
  assert.equal((await statusOf("b")).status, "Synced");
});

test("a message that cannot be processed keeps the mailbox in Error, not Synced, until it succeeds", { skip }, async () => {
  await syncAll();
  setMessages({ c: [
    plain({ id: "<fail-1@example.test>", to: MAILBOXES.c.address }),
    plain({ id: "<fail-2@example.test>", to: MAILBOXES.c.address }),
    plain({ id: "<fail-3@example.test>", to: MAILBOXES.c.address }),
  ] });
  MAILBOXES.c.imap.failFetch.add(2);
  const partial = await routing.syncMailboxOnce("c");
  assert.equal(partial.success, false);
  assert.equal(partial.processedCount, 2);
  assert.equal(partial.errorCount, 1);
  const status = await statusOf("c");
  assert.equal(status.status, "Error");
  assert.equal(status.detectedCount, 3);
  assert.equal(status.processedCount, 2);
  assert.equal(status.failureCount, 1);
  assert.equal((await stateOf("c")).lastUid, 1);

  MAILBOXES.c.imap.failFetch.clear();
  const fixed = await routing.syncMailboxOnce("c");
  assert.equal(fixed.success, true);
  assert.equal((await rows()).length, 3);
  assert.equal((await statusOf("c")).status, "Synced");
  assert.equal((await stateOf("c")).lastUid, 3);
});

test("an interrupted check resumes: a stale lock is taken over, a live lock is respected", { skip }, async () => {
  await syncAll();
  setMessages({ b: [plain({ id: idFor("lock", MAILBOXES.b), to: MAILBOXES.b.address })] });
  await firestore.collection("mailboxSyncState").doc("b").set({ lockToken: "other-run", lockUntil: new Date(Date.now() + 60_000).toISOString() }, { merge: true });
  const busy = await routing.syncMailboxOnce("b");
  assert.equal(busy.skipped, true);
  assert.equal(busy.reason, "locked");
  assert.equal((await statusOf("b")).status, "Syncing");
  assert.equal((await rows()).length, 0);

  await firestore.collection("mailboxSyncState").doc("b").set({ lockUntil: new Date(Date.now() - 1000).toISOString() }, { merge: true });
  const resumed = await routing.syncMailboxOnce("b");
  assert.equal(resumed.success, true, JSON.stringify(resumed));
  assert.equal((await rows()).length, 1);
});

test("a run that stored a message but died before moving the checkpoint creates no duplicate and no second reply", { skip }, async () => {
  await enableAcknowledgements();
  await syncAll();
  setMessages({ b: [application({ id: idFor("died", MAILBOXES.b), from: "Died <died@example.org>", to: MAILBOXES.b.address })] });
  await routing.syncMailboxOnce("b");
  await emailService.processEmailOutbox();
  assert.equal(sentBy(MAILBOXES.b).length, 1);
  await firestore.collection("mailboxSyncState").doc("b").set({ lastUid: 0 }, { merge: true });
  await routing.syncMailboxOnce("b");
  await emailService.processEmailOutbox();
  assert.equal((await rows()).length, 1);
  assert.equal((await applications()).size, 1);
  assert.equal(sentBy(MAILBOXES.b).length, 1);
});

test("a changed UIDVALIDITY loses nothing and duplicates nothing", { skip }, async () => {
  await syncAll();
  setMessages({ a: [
    plain({ id: "<uv-1@example.test>", to: MAILBOXES.main.address }),
    plain({ id: "<uv-2@example.test>", to: MAILBOXES.main.address }),
  ] });
  await syncAll();
  assert.equal((await rows()).length, 2);
  // The server renumbers the folder and a new message arrives.
  MAILBOXES.main.imap.messages.push(plain({ id: "<uv-3@example.test>", to: MAILBOXES.main.address }));
  MAILBOXES.main.imap.uidValidity = 2;
  MAILBOXES.main.imap.uids = [11, 12, 13];
  const result = await routing.syncMailboxOnce("main");
  assert.equal(result.success, true, JSON.stringify(result));
  const mine = await rows();
  assert.equal(mine.length, 3);
  assert.equal(new Set(mine.map((row) => row.providerMessageId)).size, 3);
  const state = await stateOf("main");
  assert.equal(state.uidValidity, 2);
  assert.equal(state.lastUid, 13);
  assert.equal((await statusOf("main")).status, "Synced");
});

test("UID gaps from deleted mail do not stall the checkpoint or refetch old mail", { skip }, async () => {
  setMessages({ a: [
    plain({ id: "<gap-1@example.test>", to: MAILBOXES.main.address }),
    plain({ id: "<gap-2@example.test>", to: MAILBOXES.main.address }),
  ] });
  MAILBOXES.main.imap.uids = [1, 5];
  await routing.syncMailboxOnce("main");
  MAILBOXES.main.imap.messages.push(plain({ id: "<gap-3@example.test>", to: MAILBOXES.main.address }));
  MAILBOXES.main.imap.uids = [1, 5, 9];
  const result = await routing.syncMailboxOnce("main");
  assert.equal(result.detectedCount, 1);
  assert.equal((await stateOf("main")).lastUid, 9);
  const again = await routing.syncMailboxOnce("main");
  assert.equal(again.detectedCount, 0);
  assert.equal((await rows()).length, 3);
});

test("a temporary sending failure on B is retried once from B, with no duplicate", { skip }, async () => {
  await enableAcknowledgements();
  await syncAll();
  MAILBOXES.b.smtp.rules.refuse = () => "451 4.3.0 synthetic temporary refusal";
  setMessages({ b: [application({ id: idFor("tmp", MAILBOXES.b), from: "Temp <temp@example.org>", to: MAILBOXES.b.address })] });
  await syncAll();
  assert.equal(sentBy(MAILBOXES.b).length, 0);
  MAILBOXES.b.smtp.rules.refuse = () => null;
  await new Promise((resolve) => setTimeout(resolve, 20));
  const retried = await emailService.processEmailOutbox();
  assert.equal(retried.sent, 1);
  await emailService.processEmailOutbox();
  assert.equal(sentBy(MAILBOXES.b).length, 1);
  for (const box of [MAILBOXES.main, MAILBOXES.c]) assert.equal(sentBy(box).length, 0);
  assert.equal((await simpleParser(sentBy(MAILBOXES.b)[0].raw)).from.value[0].address, MAILBOXES.b.address);
});

// ---------- status and error reporting ----------
test("each mailbox reports its own accurate status", { skip }, async () => {
  const fresh = await routing.getMailboxSyncStatuses();
  assert.equal(fresh.every((status) => status.status === "Not synced"), true, "nothing has been checked yet");
  await syncAll();
  for (const box of BOXES) {
    const status = await statusOf(box.id);
    assert.equal(status.status, "Synced");
    assert.equal(status.connectionStatus, "ok");
    assert.equal(status.authStatus, "ok");
    assert.ok(status.lastSuccessfulSyncAt && status.lastAttemptAt);
    assert.equal(status.failureCount, 0);
    assert.equal(status.address, box.address);
  }
  setMessages({ b: [plain({ id: "<count-1@example.test>", to: MAILBOXES.b.address }), plain({ id: "<count-2@example.test>", to: MAILBOXES.b.address })] });
  await syncAll();
  const counted = await statusOf("b");
  assert.equal(counted.detectedCount, 2);
  assert.equal(counted.processedCount, 2);
  assert.equal(counted.errorCount, 0);
});

test("a disabled mailbox and a send-only account are shown as Disabled", { skip }, async () => {
  await configure({ mainEnabled: false });
  await saveAccounts({ activeId: "main", accounts: [accountFor(MAILBOXES.b), accountFor(MAILBOXES.c, { imapHost: "", imapPort: null })] });
  const statuses = await routing.getMailboxSyncStatuses();
  const byId = Object.fromEntries(statuses.map((status) => [status.mailboxId, status]));
  assert.equal(byId.main.status, "Disabled");
  assert.equal(byId.c.status, "Disabled");
  assert.match(byId.c.reason, /incoming/i);
  assert.notEqual(byId.b.status, "Disabled");
  const result = await syncAll();
  assert.equal(result.mailboxes.some((item) => item.mailboxId === "main" && item.processedCount), false);
});

test("a rejected login is reported as a login problem for that mailbox only, without revealing a secret", { skip }, async () => {
  const rejecting = await createFakeImapServer({ tls: certificate, acceptLogin: false }).start("::");
  try {
    await configure({ b: { imapPort: rejecting.port } });
    const result = await syncAll();
    assert.equal(result.mailboxes.find((item) => item.mailboxId === "b").success, false);
    assert.equal(result.mailboxes.find((item) => item.mailboxId === "main").success, true);
    const status = await statusOf("b");
    assert.equal(status.status, "Error");
    assert.equal(status.lastErrorCode, "AUTH_FAILED");
    assert.equal(status.authStatus, "failed");
    assert.match(status.lastError, /login|password/i);
    assert.match(status.lastError, new RegExp(MAILBOXES.b.address.replace(".", "\\.")));
    for (const credential of NEVER_IN_OUTPUT) {
      for (const variant of secretVariants(credential)) assert.equal(JSON.stringify(status).includes(variant), false);
    }
  } finally {
    await rejecting.stop();
  }
});

test("a secure-connection mismatch and a missing folder are each named", { skip }, async () => {
  const plainServer = await createFakeImapServer({ acceptLogin: true }).start("::");
  try {
    await configure({ b: { imapPort: plainServer.port } });
    await routing.syncMailboxOnce("b");
    const tlsStatus = await statusOf("b");
    assert.equal(tlsStatus.status, "Error");
    assert.equal(tlsStatus.lastErrorCode, "TLS_ERROR");
    assert.match(tlsStatus.lastError, /SSL|TLS|secure/i);
  } finally {
    await plainServer.stop();
  }
  await configure();
  MAILBOXES.c.imap.selectError = "Mailbox does not exist";
  await routing.syncMailboxOnce("c");
  const folder = await statusOf("c");
  assert.equal(folder.status, "Error");
  assert.equal(folder.lastErrorCode, "FOLDER_NOT_FOUND");
  assert.equal(folder.authStatus, "ok");
  assert.match(folder.lastError, /INBOX/);
});

test("a saved password that cannot be read is reported, not silently skipped", { skip }, async () => {
  await configure({ b: { password: "not-encrypted-so-it-cannot-be-read" } });
  const result = await syncAll();
  assert.equal(result.mailboxes.find((item) => item.mailboxId === "b").success, false);
  const status = await statusOf("b");
  assert.equal(status.status, "Error");
  assert.equal(status.lastErrorCode, "PASSWORD_UNREADABLE");
  assert.match(status.lastError, /password/i);
});

test("error text for the common failures is specific and mentions the server only by name", () => {
  const cases = [
    [Object.assign(new Error("Command failed"), { authenticationFailed: true }), "AUTH_FAILED"],
    [Object.assign(new Error("getaddrinfo ENOTFOUND imap.example.test"), { code: "ENOTFOUND" }), "HOST_NOT_FOUND"],
    [Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }), "CONNECTION_REFUSED"],
    [Object.assign(new Error("Socket timeout"), { code: "ETIMEOUT" }), "TIMEOUT"],
    [Object.assign(new Error("wrong version number"), { code: "ERR_SSL_WRONG_VERSION_NUMBER" }), "TLS_ERROR"],
    [Object.assign(new Error("Command failed"), { serverResponseCode: "NONEXISTENT" }), "FOLDER_NOT_FOUND"],
    [Object.assign(new Error("Command failed"), { serverResponseCode: "NOPERM" }), "PERMISSION_DENIED"],
    [Object.assign(new Error("deadline"), { code: 4 }), "STORAGE_ERROR"],
    [new Error("something unexpected"), "IMAP_ERROR"],
  ];
  for (const [error, code] of cases) {
    const described = routing.describeSyncError(error, { host: "imap.example.test", user: "x@example.test" });
    assert.equal(described.code, code);
    assert.ok(described.message.length > 20);
  }
  const smtpName = routing.describeSyncError(Object.assign(new Error("x"), { code: "ETIMEOUT" }), { host: "smtp.example.test", user: "x@example.test" });
  assert.match(smtpName.message, /outgoing|SMTP/i, "an smtp.* name used for incoming mail is pointed out");
});

// ---------- Test 8: permissions ----------
test("HR users reach only the mailboxes they are allowed: list, status, manual check and reply", { skip }, async () => {
  await syncAll();
  setMessages({
    a: [plain({ id: idFor("perm", MAILBOXES.main), to: MAILBOXES.main.address })],
    b: [plain({ id: idFor("perm", MAILBOXES.b), to: MAILBOXES.b.address })],
    c: [plain({ id: idFor("perm", MAILBOXES.c), to: MAILBOXES.c.address })],
  });
  await syncAll();

  const forHr1 = await api("/mail?box=inbox", { user: "HR1" });
  assert.equal(forHr1.status, 200);
  assert.equal(forHr1.json.data.length, 3);
  const forHr2 = await api("/mail?box=inbox", { user: "HR2" });
  assert.deepEqual(forHr2.json.data.map((item) => item.mailboxId), ["main"]);
  assert.equal((await api("/mail?box=inbox&mailboxId=b", { user: "HR2" })).status, 404);

  const statusHr1 = await api("/email/status", { user: "HR1" });
  assert.deepEqual(statusHr1.json.data.mailboxes.map((item) => item.mailboxId).sort(), ["b", "c", "main"]);
  const statusHr2 = await api("/email/status", { user: "HR2" });
  assert.deepEqual(statusHr2.json.data.mailboxes.map((item) => item.mailboxId), ["main"]);
  assert.equal(JSON.stringify([statusHr1.json, statusHr2.json]).match(/Synthetic-[ABC]-Password/), null);

  const before = connections();
  assert.equal((await api("/email/sync/b", { method: "POST", user: "HR2" })).status, 404);
  assert.deepEqual(connections(), before, "a refused check must not even connect");
  const allowed = await api("/email/sync/b", { method: "POST", user: "HR1" });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.json));
  assert.equal(allowed.json.data.mailboxId, "b");
  assert.equal(allowed.json.data.success, true);
  const after = connections();
  assert.equal(after[0], before[0], "checking B must not connect to A");
  assert.equal(after[2], before[2], "checking B must not connect to C");
  assert.ok(after[1] > before[1]);

  const own = connections();
  await api("/email/sync", { method: "POST", user: "HR2" });
  const afterAll = connections();
  assert.ok(afterAll[0] > own[0]);
  assert.equal(afterAll[1], own[1]);
  assert.equal(afterAll[2], own[2]);

  const cRow = await rowFor(MAILBOXES.c, idFor("perm", MAILBOXES.c));
  assert.equal((await api(`/mail/received/${cRow.id}/reply`, { method: "POST", user: "HR2", body: { body: "Not allowed" } })).status, 404);
  assert.equal(sentBy(MAILBOXES.c).length, 0);
  assert.equal(mailboxService.canOpenMailbox("c", USERS.HR2), false);
});

// ---------- future mailboxes ----------
test("further mailboxes added through the settings code are synced with no code change", { skip }, async () => {
  const savedLimit = process.env.MAIL_ACCOUNT_LIMIT;
  process.env.MAIL_ACCOUNT_LIMIT = "5";
  const extra = [];
  try {
    await wipe();
    emailService.setDynamicMailConfig({
      imap: { host: "localhost", port: MAILBOXES.main.imap.port, secure: true, user: MAILBOXES.main.address, password: MAILBOXES.main.password, enabled: true },
      smtp: { host: "localhost", port: MAILBOXES.main.smtp.port, secure: false, user: MAILBOXES.main.address, password: MAILBOXES.main.password, enabled: true },
      sync: { enabled: true },
    });
    const main = emailService.getMainSmtpConfig();
    const ids = {};
    for (const [name, box] of [["b", MAILBOXES.b], ["c", MAILBOXES.c]]) {
      ids[name] = await senderAccounts.saveSenderAccount({
        label: name, user: box.address, host: "localhost", port: box.smtp.port, secure: false, password: box.password,
        imapHost: "localhost", imapPort: box.imap.port, imapSecure: true, userIds: ["HR1"],
      }, { main, performedBy: "Synthetic" });
    }
    for (const name of ["d", "e"]) {
      const imap = await createFakeImapServer({ tls: certificate, acceptLogin: true }).start("::");
      const smtp = await createDeliveringSmtpServer({ tls: certificate }).start("::");
      extra.push(imap, smtp);
      const address = `${name}@example.test`;
      ids[name] = await senderAccounts.saveSenderAccount({
        label: name, user: address, host: "localhost", port: smtp.port, secure: false, password: `Synthetic-${name}-Password-44`,
        imapHost: "localhost", imapPort: imap.port, imapSecure: true, userIds: ["HR1"],
      }, { main, performedBy: "Synthetic" });
      imap.messages.push(plain({ id: `<future-${name}@example.test>`, to: address }));
    }
    await syncAll();
    const all = await rows();
    for (const name of ["d", "e"]) {
      const row = all.find((item) => item.mailboxId === ids[name]);
      assert.ok(row, `mailbox ${name} was not synced`);
      assert.equal(row.mailboxAddress, `${name}@example.test`);
    }
    assert.equal((await routing.getMailboxSyncStatuses()).length, 5);
  } finally {
    if (savedLimit === undefined) delete process.env.MAIL_ACCOUNT_LIMIT;
    else process.env.MAIL_ACCOUNT_LIMIT = savedLimit;
    await Promise.all(extra.map((server) => server.stop()));
  }
});

// ---------- no secrets anywhere ----------
test("no mailbox password or login reaches the database, API responses or logs", { skip }, async () => {
  const rejecting = await createFakeImapServer({ tls: certificate, acceptLogin: false }).start("::");
  try {
    await configure({ b: { imapPort: rejecting.port } });
    await syncAll();
    setMessages({ a: [plain({ id: "<secret-a@example.test>", to: MAILBOXES.main.address })] });
    await syncAll();
    const collections = ["mailboxSyncState", "adminAuditLog", "recruitmentEmailReplies", "emailOutbox", "recruitmentSentEmails"];
    const stored = [];
    for (const name of collections) stored.push(JSON.stringify((await firestore.collection(name).get()).docs.map((doc) => doc.data())));
    stored.push(JSON.stringify((await api("/email/status")).json), JSON.stringify((await api("/mail?box=inbox")).json));
    const haystack = `${stored.join("\n")}\n${LOG.join("\n")}`;
    for (const credential of NEVER_IN_OUTPUT) {
      for (const variant of secretVariants(credential)) {
        if (variant.length < 6) continue;
        assert.equal(haystack.includes(variant), false, `a stored or printed value contains a credential form of ${credential.user}`);
      }
    }
  } finally {
    await rejecting.stop();
  }
});

// ---------- Mailbox B: "did not answer in time" ----------
// A TCP front for a fake IMAP server. `silent` connections are accepted and then left without a
// single byte (what a firewall that drops the traffic, or a server that ignores the login, looks like).
const frontFor = async (target, { silentFirst = 0, silentAll = false } = {}) => {
  const seen = { accepted: 0, at: [] };
  const sockets = new Set();
  const server = net.createServer((socket) => {
    seen.accepted += 1;
    seen.at.push(Date.now());
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    if (silentAll || seen.accepted <= silentFirst) return;
    const upstream = net.connect(target.port, "localhost");
    sockets.add(upstream);
    upstream.on("close", () => sockets.delete(upstream));
    upstream.on("error", () => socket.destroy());
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: server.address().port,
    seen,
    stop: () => new Promise((resolve) => { for (const socket of sockets) socket.destroy(); server.close(resolve); }),
  };
};

const withShortTimeouts = async (values, run) => {
  const saved = { ...routing.timeouts };
  Object.assign(routing.timeouts, values);
  try { return await run(); } finally { Object.assign(routing.timeouts, saved); }
};

test("timeout wording names the step, the server and port, and the SSL/TLS mode", () => {
  const timeout = Object.assign(new Error("Socket timeout"), { code: "ETIMEOUT" });
  const connecting = routing.describeSyncError(Object.assign(new Error("Failed to establish connection in required time"), { code: "CONNECT_TIMEOUT" }), { host: "imap.example.test", port: 993, secure: true, stage: "connecting", attempts: 2, user: "x@example.test" });
  assert.equal(connecting.code, "TIMEOUT");
  assert.match(connecting.message, /imap\.example\.test:993, SSL\/TLS/);
  assert.match(connecting.message, /did not answer in time while connecting/);
  assert.match(connecting.message, /firewall|blocked port/i);
  assert.match(connecting.message, /tried 2 times/);
  assert.equal(connecting.connection, "failed");

  const reading = routing.describeSyncError(timeout, { host: "imap.example.test", port: 993, secure: true, stage: "reading", user: "x@example.test" });
  assert.equal(reading.code, "TIMEOUT");
  assert.match(reading.message, /while reading a message/);
  assert.match(reading.message, /went quiet/);
  assert.doesNotMatch(reading.message, /firewall/i, "a mid-check silence is not a connection problem");

  const greeting = routing.describeSyncError(Object.assign(new Error("Failed to receive greeting from server in required time. Maybe should use TLS?"), { code: "GREETING_TIMEOUT" }),
    { host: "imap.example.test", port: 993, secure: false, stage: "greeting", user: "x@example.test" });
  assert.equal(greeting.code, "TIMEOUT", "a missing welcome message is a timeout, not a generic server error");
  assert.match(greeting.message, /STARTTLS/);
  assert.match(greeting.message, /993 needs SSL\/TLS/);
});

test("mailbox B on a server that never answers: the error names the step, server and port, and is retried once", { skip }, async () => {
  const silent = await frontFor(MAILBOXES.b.imap, { silentAll: true });
  try {
    await configure({ b: { imapPort: silent.port } });
    await withShortTimeouts({ connection: 600, greeting: 600, retryPause: 20 }, async () => {
      const started = Date.now();
      const result = await routing.syncMailboxOnce("b");
      assert.equal(result.success, false);
      assert.equal(result.errorCode, "TIMEOUT");
      assert.ok(Date.now() - started < 8000, "the check must give up, not hang");
    });
    assert.equal(silent.seen.accepted, 2, "a connect-time silence is tried twice, then reported");
    const status = await statusOf("b");
    assert.equal(status.status, "Error");
    assert.equal(status.lastErrorCode, "TIMEOUT");
    assert.equal(status.lastErrorStage, "connecting");
    assert.match(status.lastError, new RegExp(`localhost:${silent.port}, SSL/TLS`));
    assert.match(status.lastError, /while connecting/);
    assert.match(status.lastError, /tried 2 times/);
    assert.deepEqual(status.server, { host: "localhost", port: silent.port, security: "SSL/TLS" });
    assert.equal(status.connectionStatus, "failed");
    for (const credential of NEVER_IN_OUTPUT) for (const variant of secretVariants(credential)) assert.equal(JSON.stringify(status).includes(variant), false);
    // The other mailboxes were not affected.
    setMessages({ a: [plain({ id: "<iso-a@example.test>", to: MAILBOXES.main.address })] });
    await withShortTimeouts({ connection: 600, greeting: 600, retryPause: 20 }, () => syncAll());
    assert.equal((await statusOf("main")).status, "Synced");
    assert.equal((await statusOf("b")).status, "Error");
  } finally {
    await silent.stop();
  }
});

test("a first connection that is dropped silently is retried and the check still succeeds", { skip }, async () => {
  const flaky = await frontFor(MAILBOXES.b.imap, { silentFirst: 1 });
  try {
    await configure({ b: { imapPort: flaky.port } });
    await withShortTimeouts({ connection: 600, greeting: 600, retryPause: 20 }, () => syncAll()); // baseline
    setMessages({ b: [plain({ id: "<flaky-b@example.test>", to: MAILBOXES.b.address })] });
    await withShortTimeouts({ connection: 600, greeting: 600, retryPause: 20 }, async () => {
      flaky.seen.accepted = 0;
      const result = await routing.syncMailboxOnce("b");
      assert.equal(result.success, true, JSON.stringify(result));
      assert.equal(result.processedCount, 1);
    });
    assert.equal(flaky.seen.accepted, 2);
    const status = await statusOf("b");
    assert.equal(status.status, "Synced");
    assert.equal(status.lastError, null);
    assert.ok(await rowFor(MAILBOXES.b, "<flaky-b@example.test>"));
  } finally {
    await flaky.stop();
  }
});

test("a mailbox saved with SSL/TLS off on a server that needs it is reported as a missing welcome message, not retried", { skip }, async () => {
  // A non-standard port keeps the saved tick in charge, which is exactly the broken setting.
  await configure({ b: { imapSecure: false } });
  await withShortTimeouts({ connection: 2000, greeting: 700, retryPause: 20 }, async () => {
    const front = await frontFor(MAILBOXES.b.imap);
    try {
      await configure({ b: { imapSecure: false, imapPort: front.port } });
      await routing.syncMailboxOnce("b");
      assert.equal(front.seen.accepted, 1, "a wrong TLS setting is certain, so it is not retried");
      const status = await statusOf("b");
      assert.equal(status.lastErrorCode, "TIMEOUT");
      assert.equal(status.lastErrorStage, "greeting");
      assert.match(status.lastError, /STARTTLS/);
      assert.match(status.lastError, /welcome message/);
      assert.deepEqual(status.server, { host: "localhost", port: front.port, security: "STARTTLS" });
    } finally {
      await front.stop();
    }
  });
});

test("the standard ports decide the security mode, so a wrong tick on 993 or 143 cannot stop a mailbox", async () => {
  const { imapTlsOptions, imapSecureFor, describeImapSecurity } = await import("../../utils/mailSecurity.js");
  assert.equal(imapTlsOptions({ port: 993, secure: false }).secure, true, "993 is SSL/TLS whatever the tick says");
  assert.equal(imapTlsOptions({ port: "993", secure: false }).secure, true);
  assert.equal(imapTlsOptions({ port: 143, secure: true }).secure, false);
  assert.equal(imapTlsOptions({ port: 143, secure: true }).doSTARTTLS, true, "143 still requires STARTTLS, never plain text");
  assert.equal(imapSecureFor({ port: 1993, secure: true }), true);
  assert.equal(imapSecureFor({ port: 1993, secure: false }), false, "other ports follow the saved setting");
  assert.equal(describeImapSecurity({ port: 993, secure: false }), "SSL/TLS");
  for (const port of [993, 143, 1993]) {
    for (const secure of [true, false]) {
      const options = imapTlsOptions({ port, secure });
      assert.equal(options.tls.rejectUnauthorized, true, "certificates are always checked");
      assert.ok(options.secure || options.doSTARTTLS, "a connection is never plain text");
    }
  }
});

test("logins to the same mail server are spaced out when several mailboxes are checked together", { skip }, async () => {
  const fronts = await Promise.all(BOXES.map((box) => frontFor(box.imap)));
  try {
    await configure();
    emailService.setDynamicMailConfig({
      imap: { host: "localhost", port: fronts[0].port, secure: true, user: MAILBOXES.main.address, password: MAILBOXES.main.password, enabled: true },
      smtp: { host: "localhost", port: MAILBOXES.main.smtp.port, secure: false, user: MAILBOXES.main.address, password: MAILBOXES.main.password, enabled: true },
      sync: { enabled: true },
    });
    await saveAccounts({ activeId: "c", accounts: [accountFor(MAILBOXES.b, { imapPort: fronts[1].port }), accountFor(MAILBOXES.c, { imapPort: fronts[2].port })] });
    routing.timeouts.loginGap = 400;
    const result = await syncAll();
    assert.equal(result.success, true, JSON.stringify(result));
    const starts = fronts.map((front) => front.seen.at[0]).sort((a, b) => a - b);
    assert.equal(starts.length, 3);
    assert.ok(starts[1] - starts[0] >= 350, `second login came ${starts[1] - starts[0]} ms after the first`);
    assert.ok(starts[2] - starts[1] >= 350, `third login came ${starts[2] - starts[1]} ms after the second`);
    for (const box of BOXES) assert.equal((await statusOf(box.id)).status, "Synced", "all three still sync");
  } finally {
    routing.timeouts.loginGap = 0;
    await Promise.all(fronts.map((front) => front.stop()));
  }
});

test("a long check keeps its lock renewed, so a second check cannot start in the middle of it", { skip }, async () => {
  await syncAll();
  const messages = [1, 2, 3, 4].map((n) => plain({ id: `<lock-${n}@example.test>`, to: MAILBOXES.b.address }));
  setMessages({ b: messages });
  const renewals = [];
  const original = recruitmentFirestore.rawTransaction.bind(recruitmentFirestore);
  const spy = mock.method(recruitmentFirestore, "rawTransaction", async (work) => {
    const before = Date.now();
    const out = await original(work);
    renewals.push(before);
    return out;
  });
  const savedRenew = routing.timeouts.lockRenew;
  routing.timeouts.lockRenew = 0;
  try {
    const result = await routing.syncMailboxOnce("b");
    assert.equal(result.success, true, JSON.stringify(result));
    assert.equal(result.processedCount, 4);
  } finally {
    routing.timeouts.lockRenew = savedRenew;
    spy.mock.restore();
  }
  // take the lock + give it back = 2; one renewal per message adds 4 more
  assert.ok(renewals.length >= 6, `only ${renewals.length} lock operations`);
  assert.equal((await stateOf("b")).lockToken ?? null, null, "the lock is released at the end");
});
