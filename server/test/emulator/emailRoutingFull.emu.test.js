// Full Email Routing Phase 2-6 behavior against Firebase Emulators and loopback-only
// fake IMAP/SMTP servers. Every account, candidate, message and credential is synthetic.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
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

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
await assertEmulatorOnly({ firestore, firebaseAuth });
const emailService = await import("../../services/recruitmentEmailService.js");
const routing = await import("../../services/emailRoutingService.js");
const senderAccounts = await import("../../services/senderAccounts.js");
const credentialCrypto = await import("../../utils/credentialCrypto.js");
const mailboxService = await import("../../services/mailboxService.js");
const { recruitmentFirestore } = await import("../../services/recruitmentFirebaseService.js");

const JOB_ID = "job-routing-full";
const MESSAGE_ID = "<routing-full@example.test>";
const MAILBOXES = {
  main: { id: "main", address: "a@example.test", password: "Synthetic-A-Password-11", imap: null, smtp: null },
  b: { id: "b", address: "b@example.test", password: "Synthetic-B-Password-22", imap: null, smtp: null },
  c: { id: "c", address: "c@example.test", password: "Synthetic-C-Password-33", imap: null, smtp: null },
};

const mime = ({ id = MESSAGE_ID, from, to, source = "", text = "Name: Synthetic Candidate\nI am applying for the Software Developer position." }) =>
  Buffer.from([
    `Message-ID: ${id}`,
    `From: ${from}`,
    `To: ${to}`,
    "Subject: Application for Software Developer",
    "Date: Mon, 23 Nov 2026 09:00:00 +0000",
    "MIME-Version: 1.0",
    ...(source ? [`X-Source: ${source}`] : []),
    "Content-Type: text/plain; charset=utf-8",
    "",
    text,
  ].join("\r\n"));

const wipe = () => fetch(
  `http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`,
  { method: "DELETE" },
);

const configure = () => {
  emailService.setDynamicMailConfig({
    imap: {
      host: "localhost",
      port: MAILBOXES.main.imap.port,
      secure: true,
      user: MAILBOXES.main.address,
      password: MAILBOXES.main.password,
      enabled: true,
    },
    smtp: {
      host: "localhost",
      port: MAILBOXES.main.smtp.port,
      secure: false,
      user: MAILBOXES.main.address,
      password: MAILBOXES.main.password,
      enabled: true,
    },
    sync: { enabled: true },
  });
  const key = credentialCrypto.loadCredentialKey();
  const account = (box) => ({
    id: box.id,
    label: box.id.toUpperCase(),
    host: "localhost",
    port: box.smtp.port,
    secure: false,
    user: box.address,
    password: credentialCrypto.encryptSecret(box.password, key, `recruitment-mail:sender:${box.id}:password`),
    imapHost: "localhost",
    imapPort: box.imap.port,
    imapSecure: true,
    auth: "password",
    userIds: ["HR1"],
  });
  senderAccounts.applySenderSettings({
    value: { activeId: "c", accounts: [account(MAILBOXES.b), account(MAILBOXES.c)] },
  });
};

const seedJob = () =>
  firestore.collection("recruitmentJobs").doc(JOB_ID).set({
    title: "Software Developer",
    normalizedTitle: "software developer",
    status: "Open",
    createdAt: "2026-01-01T00:00:00.000Z",
  });

const setMessages = ({ a, b, c }) => {
  MAILBOXES.main.imap.messages.length = 0;
  MAILBOXES.b.imap.messages.length = 0;
  MAILBOXES.c.imap.messages.length = 0;
  if (a) MAILBOXES.main.imap.messages.push(a);
  if (b) MAILBOXES.b.imap.messages.push(b);
  if (c) MAILBOXES.c.imap.messages.push(c);
};

const sync = async () => {
  return routing.syncAllMailboxes();
};

const receivedRows = () => recruitmentFirestore.list("recruitmentEmailReplies", { limit: 100 });
const applications = () => firestore.collection("recruitmentApplications").get();

const parsedSmtp = async (box, index) => simpleParser(box.smtp.messages[index].raw);

before(async () => {
  if (skip) return;
  MAILBOXES.main.imap = await createFakeImapServer({ tls: certificate, acceptLogin: true }).start("::");
  MAILBOXES.b.imap = await createFakeImapServer({ tls: certificate, acceptLogin: true }).start("::");
  MAILBOXES.c.imap = await createFakeImapServer({ tls: certificate, acceptLogin: true }).start("::");
  MAILBOXES.main.smtp = await createDeliveringSmtpServer({ tls: certificate }).start("::");
  MAILBOXES.b.smtp = await createDeliveringSmtpServer({ tls: certificate }).start("::");
  MAILBOXES.c.smtp = await createDeliveringSmtpServer({ tls: certificate }).start("::");
});

after(async () => {
  if (skip) return;
  await Promise.all([
    MAILBOXES.main.imap.stop(),
    MAILBOXES.b.imap.stop(),
    MAILBOXES.c.imap.stop(),
    MAILBOXES.main.smtp.stop(),
    MAILBOXES.b.smtp.stop(),
    MAILBOXES.c.smtp.stop(),
  ]);
});

beforeEach(async () => {
  if (skip) return;
  await wipe();
  configure();
  await seedJob();
  for (const box of Object.values(MAILBOXES)) {
    box.smtp.messages.length = 0;
    box.smtp.rules.refuse = () => null;
  }
  setMessages({});
});

test("A, B and C sync independently into a filtered Central Inbox", { skip }, async () => {
  await routing.syncAllMailboxes();
  setMessages({
    a: mime({ from: "Synthetic A <a-candidate@example.test>", to: MAILBOXES.main.address, source: "Indeed" }),
    b: mime({ id: "<routing-b@example.test>", from: "Synthetic B <b-candidate@example.test>", to: MAILBOXES.b.address, source: "LinkedIn" }),
    c: mime({ id: "<routing-c@example.test>", from: "Synthetic C <c-candidate@example.test>", to: MAILBOXES.c.address, source: "Website" }),
  });
  const result = await sync();
  assert.equal(result.success, true, JSON.stringify(result));
  assert.equal(result.processedCount, 3, JSON.stringify({
    result,
    messages: [MAILBOXES.main.imap.messages.length, MAILBOXES.b.imap.messages.length, MAILBOXES.c.imap.messages.length],
    received: [MAILBOXES.main.imap.record.received, MAILBOXES.b.imap.record.received, MAILBOXES.c.imap.record.received],
  }));
  assert.equal(result.errorCount, 0);

  const rows = await receivedRows();
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((row) => row.mailboxId).sort(), ["b", "c", "main"]);
  assert.deepEqual(rows.map((row) => row.source).sort(), ["Indeed", "LinkedIn", "Website"].sort());
  assert.equal(new Set(rows.map((row) => row.threadId)).size, 3);
  assert.equal(new Set(rows.map((row) => row.mailboxAddress)).size, 3);

  const indeed = await recruitmentFirestore.mailbox.list({
    box: "inbox",
    source: "Indeed",
    allowedMailboxIds: ["main", "b", "c"],
  });
  assert.equal(indeed.length, 1);
  assert.equal(indeed[0].mailboxId, "main");
  const bOnly = await recruitmentFirestore.mailbox.list({
    box: "inbox",
    mailboxId: "b",
    allowedMailboxIds: ["main", "b", "c"],
  });
  assert.equal(bOnly.length, 1);
  assert.equal(bOnly[0].source, "LinkedIn");

  const hr1 = { id: "HR1", uid: "hr1", name: "Synthetic HR1", role: "HR", status: "Active" };
  const hr2 = { id: "HR2", uid: "hr2", name: "Synthetic HR2", role: "HR", status: "Active" };
  assert.deepEqual(mailboxService.allowedMailboxIdsForUser(hr1).sort(), ["b", "c", "main"]);
  assert.deepEqual(mailboxService.allowedMailboxIdsForUser(hr2), ["main"]);
  assert.equal(mailboxService.canOpenMailbox("b", hr2), false);
  assert.equal(mailboxService.canOpenMailbox("b", hr1), true);
  const publicBoxes = mailboxService.listMailboxes(hr1);
  assert.equal(publicBoxes.length, 3);
  assert.equal(JSON.stringify(publicBoxes).includes("Synthetic-"), false);

  const statuses = await routing.getMailboxSyncStatuses();
  assert.deepEqual(statuses.map((status) => status.mailboxId).sort(), ["b", "c", "main"]);
  assert.equal(statuses.every((status) => status.lastSuccessfulSyncAt), true);
  const syncLogs = (await firestore.collection("adminAuditLog").get()).docs
    .map((doc) => doc.data())
    .filter((entry) => entry.action === "MAILBOX_SYNC");
  assert.deepEqual([...new Set(syncLogs.map((entry) => entry.details.mailboxId))].sort(), ["b", "c", "main"]);
});

test("source classification is conservative and explicit Direct Email evidence is supported", { skip }, async () => {
  await routing.syncAllMailboxes();
  setMessages({
    a: mime({ from: "Synthetic Unknown <unknown@example.test>", to: MAILBOXES.main.address }),
  });
  await routing.syncAllMailboxes();
  await routing.syncAllMailboxes();
  let rows = await receivedRows();
  assert.equal(rows[0].source, "Other/Unknown");

  await wipe();
  configure();
  await seedJob();
  setMessages({});
  await routing.syncAllMailboxes();
  setMessages({
    a: mime({
      id: "<routing-direct@example.test>",
      from: "Synthetic Direct <direct@example.test>",
      to: MAILBOXES.main.address,
      source: "Direct Email",
    }),
  });
  await routing.syncAllMailboxes();
  await routing.syncAllMailboxes();
  rows = await receivedRows();
  assert.equal(rows[0].source, "Direct Email");
});

test("acknowledgements and replies always use the original mailbox", { skip }, async () => {
  await routing.syncAllMailboxes();
  setMessages({
    a: mime({ from: "Synthetic A <ack-a@example.test>", to: MAILBOXES.main.address, source: "Indeed" }),
    b: mime({ id: "<ack-b@example.test>", from: "Synthetic B <ack-b@example.test>", to: MAILBOXES.b.address, source: "LinkedIn" }),
    c: mime({ id: "<ack-c@example.test>", from: "Synthetic C <ack-c@example.test>", to: MAILBOXES.c.address, source: "Website" }),
  });
  await sync();
  const rows = await receivedRows();
  const created = [];
  for (const box of [MAILBOXES.main, MAILBOXES.b, MAILBOXES.c]) {
    const email = rows.find((row) => row.mailboxId === box.id);
    const application = await recruitmentFirestore.get("recruitmentApplications", email.applicationId);
    const ack = await emailService.sendApplicationAcknowledgement(application.id, {
      emailRecordId: email.id,
      user: { uid: "synthetic-hr", name: "Synthetic HR" },
    });
    assert.equal(ack.status, "Sent", `${box.id}: ${ack.reason || ""}`);
    const reply = await recruitmentFirestore.mailbox.prepareReply("received", email.id);
    const delivered = await emailService.deliverRecruitmentEmail({
      to: reply.toEmail,
      subject: reply.subject,
      text: "Synthetic reply",
      user: { uid: "synthetic-hr", name: "Synthetic HR" },
      mailboxId: reply.mailboxId,
      thread: {
        threadId: reply.threadId,
        inReplyTo: reply.inReplyTo,
        references: reply.references,
      },
    });
    assert.equal(delivered.status, "Sent");
    created.push({ box, email, application });
  }

  for (const item of created) {
    assert.equal(item.box.smtp.messages.length, 2, `${item.box.id} did not receive exactly acknowledgement and reply`);
    const [ack, reply] = await Promise.all([
      parsedSmtp(item.box, 0),
      parsedSmtp(item.box, 1),
    ]);
    assert.equal(ack.from.value[0].address, item.box.address);
    assert.equal(reply.from.value[0].address, item.box.address);
    assert.equal(ack.replyTo, undefined);
    assert.equal(reply.replyTo, undefined);
  }
  const deliveryLogs = (await firestore.collection("adminAuditLog").get()).docs
    .map((doc) => doc.data());
  assert.equal(deliveryLogs.some((entry) => entry.action === "EMAIL_OUTBOX_SENT"), true);
  assert.equal(deliveryLogs.some((entry) => entry.action === "EMAIL_DELIVERY_SENT"), true);
  assert.equal(emailService.getRecruitmentSmtpConfig().user, MAILBOXES.c.address, "active Settings switch must remain C");
});

test("duplicate imports and failed acknowledgements remain safe and retryable", { skip }, async () => {
  await routing.syncAllMailboxes();
  const shared = mime({ id: "<shared-routing@example.test>", from: "Synthetic Shared <shared@example.test>", to: MAILBOXES.main.address, source: "Indeed" });
  setMessages({ a: shared, b: mime({ id: "<shared-routing@example.test>", from: "Synthetic Shared <shared@example.test>", to: MAILBOXES.b.address, source: "Indeed" }) });
  await sync();
  const rows = await receivedRows();
  assert.equal(rows.length, 2);
  assert.equal((await applications()).size, 1);
  assert.equal(new Set(rows.map((row) => row.threadId)).size, 2);

  const a = rows.find((row) => row.mailboxId === "main");
  const app = await recruitmentFirestore.get("recruitmentApplications", a.applicationId);
  assert.equal((await emailService.sendApplicationAcknowledgement(app.id, {
    emailRecordId: a.id,
    user: { uid: "synthetic-hr", name: "Synthetic HR" },
  })).status, "Sent");
  assert.equal((await emailService.sendApplicationAcknowledgement(app.id, {
    emailRecordId: rows.find((row) => row.mailboxId === "b").id,
    user: { uid: "synthetic-hr", name: "Synthetic HR" },
  })).status, "Skipped");

  setMessages({
    c: mime({ id: "<failed-routing@example.test>", from: "Synthetic Failed <failed@example.test>", to: MAILBOXES.c.address, source: "Website" }),
  });
  await sync();
  const failedEmail = (await receivedRows()).find((row) => row.fromEmail === "failed@example.test");
  const failedApplication = await recruitmentFirestore.get("recruitmentApplications", failedEmail.applicationId);
  MAILBOXES.c.smtp.rules.refuse = () => "451 4.3.0 synthetic temporary refusal";
  const failed = await emailService.sendApplicationAcknowledgement(failedApplication.id, {
    emailRecordId: failedEmail.id,
    user: { uid: "synthetic-hr", name: "Synthetic HR" },
  });
  assert.equal(failed.status, "Failed");
  assert.equal((await recruitmentFirestore.get("recruitmentApplications", failedApplication.id)).acknowledgement.status, "Failed");

  MAILBOXES.c.smtp.rules.refuse = () => null;
  await new Promise((resolve) => setTimeout(resolve, 10));
  const retried = await emailService.processEmailOutbox();
  assert.equal(retried.sent, 1);
  assert.equal((await recruitmentFirestore.get("recruitmentApplications", failedApplication.id)).acknowledgement.status, "Sent");
});

test("interrupted sync and interrupted send can resume safely", { skip }, async () => {
  setMessages({
    c: mime({ id: "<interrupted-routing@example.test>", from: "Synthetic Interrupted <interrupted@example.test>", to: MAILBOXES.c.address, source: "Website" }),
  });
  await recruitmentFirestore.rawCollection("mailboxSyncState").doc("c").set({
    mailboxId: "c",
    uidValidity: 1,
    lastUid: 0,
    createdAt: "2026-11-23T09:00:00.000Z",
  });
  const syncResult = await routing.syncMailboxOnce("c");
  assert.equal(syncResult.success, true);
  assert.equal(syncResult.processedCount, 1);

  const interrupted = (await receivedRows()).find((row) => row.fromEmail === "interrupted@example.test");
  const application = await recruitmentFirestore.get("recruitmentApplications", interrupted.applicationId);
  MAILBOXES.c.smtp.rules.refuse = () => "451 4.3.0 synthetic temporary refusal";
  await emailService.sendApplicationAcknowledgement(application.id, {
    emailRecordId: interrupted.id,
    user: { uid: "synthetic-hr", name: "Synthetic HR" },
  });
  const outboxSnapshot = await recruitmentFirestore.rawCollection("emailOutbox").get();
  const [outboxDoc] = outboxSnapshot.docs;
  await outboxDoc.ref.set({
    state: "Sending",
    claimedAt: new Date(Date.now() - 11 * 60 * 1000).toISOString(),
  }, { merge: true });

  MAILBOXES.c.smtp.rules.refuse = () => null;
  const resumed = await emailService.processEmailOutbox();
  assert.equal(resumed.sent, 1);
  assert.equal((await recruitmentFirestore.get("recruitmentApplications", application.id)).acknowledgement.status, "Sent");
});

test("interrupted intake retries the acknowledgement when the application already exists", { skip }, async () => {
  const candidateId = "existing-candidate";
  const applicationId = "existing-application";
  await firestore.collection("recruitmentCandidates").doc(candidateId).set({
    name: "Synthetic Existing",
    email: "existing-resume@example.test",
    status: "New",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await firestore.collection("recruitmentApplications").doc(applicationId).set({
    candidateId,
    jobId: JOB_ID,
    status: "Pending",
    source: "Email",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await firestore.collection("recruitmentEmailReplies").doc("interrupted-existing").set({
    providerMessageId: "<interrupted-existing@example.test>",
    mailboxId: "c",
    mailboxAddress: MAILBOXES.c.address,
    fromEmail: "existing-resume@example.test",
    fromName: "Synthetic Existing",
    toEmail: MAILBOXES.c.address,
    subject: "Application for Software Developer",
    body: "Name: Synthetic Existing\nI am applying for the Software Developer position.",
    receivedAt: "2026-11-23T09:00:00.000Z",
    threadId: "interrupted-existing-thread",
    processingStatus: "Processing",
    createdAt: "2026-11-23T09:00:00.000Z",
  });
  const template = await recruitmentFirestore.templates.get("application_acknowledgement");
  await recruitmentFirestore.templates.save("application_acknowledgement", {
    name: template.name,
    enabled: true,
    subject: template.subject,
    body: template.body,
  }, { uid: "synthetic-hr", name: "Synthetic HR" });

  const parsed = await simpleParser(mime({
    id: "<interrupted-existing@example.test>",
    from: "Synthetic Existing <existing-resume@example.test>",
    to: MAILBOXES.c.address,
  }));
  const result = await emailService.processEmail(parsed, "<interrupted-existing@example.test>", {
    mailboxId: "c",
    mailboxUser: MAILBOXES.c.address,
  });
  assert.equal(result.success, true, result.error);
  assert.equal(MAILBOXES.c.smtp.messages.length, 1);
  assert.equal((await recruitmentFirestore.get("recruitmentApplications", applicationId)).acknowledgement.status, "Sent");
});

test("a failed UID does not advance the checkpoint past later successful UIDs", { skip }, async () => {
  const first = mime({ id: "<checkpoint-1@example.test>", from: "Synthetic Checkpoint <checkpoint-1@example.test>", to: MAILBOXES.main.address });
  setMessages({ a: first });
  await routing.syncAllMailboxes();
  await routing.syncAllMailboxes();

  const second = mime({ id: "<checkpoint-2@example.test>", from: "Synthetic Checkpoint <checkpoint-2@example.test>", to: MAILBOXES.main.address });
  const third = mime({ id: "<checkpoint-3@example.test>", from: "Synthetic Checkpoint <checkpoint-3@example.test>", to: MAILBOXES.main.address });
  MAILBOXES.main.imap.messages.length = 0;
  MAILBOXES.main.imap.messages.push(first, second, third);
  MAILBOXES.main.imap.failFetch.add(2);

  const partial = await routing.syncMailboxOnce("main");
  assert.equal(partial.errorCount, 1);
  assert.equal(partial.processedCount, 1);
  let state = await recruitmentFirestore.rawCollection("mailboxSyncState").doc("main").get();
  assert.equal(state.data().lastUid, 1);

  MAILBOXES.main.imap.failFetch.clear();
  const resumed = await routing.syncMailboxOnce("main");
  assert.equal(resumed.errorCount, 0);
  assert.equal(resumed.processedCount, 2);
  assert.equal(resumed.skippedCount, 0);
  state = await recruitmentFirestore.rawCollection("mailboxSyncState").doc("main").get();
  assert.equal(state.data().lastUid, 3, JSON.stringify(resumed));
  // Message 1 was already waiting when the mailbox was first checked: it is kept as an earlier
  // message (no automatic action) instead of being dropped, next to messages 2 and 3.
  const stored = await receivedRows();
  assert.equal(stored.length, 3);
  assert.equal(stored.find((row) => row.providerMessageId === "<checkpoint-1@example.test>").processingStatus, "Imported");
});
