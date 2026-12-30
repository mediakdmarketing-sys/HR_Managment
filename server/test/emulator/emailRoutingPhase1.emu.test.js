// Phase 1 email routing: original mailbox identity, explicit sender resolution,
// duplicate/resume behavior and reply routing. Firebase is the local emulator; SMTP
// is a loopback-only fake server; IMAP is a loopback-only fake server. No real account,
// credential, candidate, employee or message is used.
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
if (process.platform === "win32" && existsSync(gitOpenSsl)) {
  process.env.PATH = `${gitOpenSsl};${process.env.PATH || ""}`;
}

process.env.DOTENV_CONFIG_PATH = "no-such-env-file";
process.env.FUNCTIONS_EMULATOR = "true";
process.env.NODE_ENV = "test";
process.env.RECRUITMENT_CREDENTIALS_KEY = randomBytes(32).toString("base64");

const certificate = getTestCertificate();
const skip = certificate ? false : "openssl is not available to create a test certificate";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
await assertEmulatorOnly({ firestore, firebaseAuth });
const emailService = await import("../../services/recruitmentEmailService.js");
const senderAccounts = await import("../../services/senderAccounts.js");
const credentialCrypto = await import("../../utils/credentialCrypto.js");
const { recruitmentFirestore } = await import("../../services/recruitmentFirebaseService.js");

const MAILBOXES = {
  main: { id: "main", address: "a@example.test", password: "Fake-A-Password-11", server: null, imapServer: null },
  b: { id: "b", address: "b@example.test", password: "Fake-B-Password-22", server: null },
  c: { id: "c", address: "c@example.test", password: "Fake-C-Password-33", server: null },
};
const MESSAGE_ID = "<routing-phase1@example.test>";
const JOB_ID = "job-routing";

const mime = ({ id = MESSAGE_ID, from, to, subject = "Application for Software Developer", text = "I am applying for the Software Developer position." }) =>
  Buffer.from([
    `Message-ID: ${id}`,
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    "Date: Mon, 23 Nov 2026 09:00:00 +0000",
    "MIME-Version: 1.0",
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
      port: MAILBOXES.main.imapServer.port,
      secure: true,
      user: MAILBOXES.main.address,
      password: MAILBOXES.main.password,
      enabled: true,
    },
    smtp: {
      host: "localhost",
      port: MAILBOXES.main.server.port,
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
    port: box.server.port,
    secure: false,
    user: box.address,
    password: credentialCrypto.encryptSecret(box.password, key, `recruitment-mail:sender:${box.id}:password`),
    auth: "password",
  });
  senderAccounts.applySenderSettings({
    value: { activeId: "c", accounts: [account(MAILBOXES.b), account(MAILBOXES.c)] },
  });
};

const createForMailbox = async (box, sender) => {
  const displayName = sender.split("<")[0].trim() || "Synthetic Candidate";
  const raw = mime({
    from: sender,
    to: box.address,
    text: `Name: ${displayName}\nI am applying for the Software Developer position.`,
  });
  let result;
  if (box.id === "main") {
    MAILBOXES.main.imapServer.messages.length = 0;
    MAILBOXES.main.imapServer.messages.push(raw);
    result = await emailService.pollRecruitmentEmails();
    assert.equal(result.errorCount, 0, result.error);
    assert.equal(result.processedCount, 1, `${MAILBOXES.main.imapServer.record.received}\n--- SENT ---\n${MAILBOXES.main.imapServer.record.sent}`);
  } else {
    const parsed = await simpleParser(raw);
    result = await emailService.processEmail(parsed, MESSAGE_ID, {
      mailboxId: box.id,
      mailboxUser: box.address,
    });
    assert.equal(result.success, true, result.error);
  }
  const [email] = (await recruitmentFirestore.list("recruitmentEmailReplies", {
    providerMessageId: MESSAGE_ID,
    limit: 100,
  })).filter((row) => row.mailboxId === box.id);
  assert.ok(email, `incoming message was not stored for ${box.id}`);
  assert.equal(email.mailboxId, box.id);
  assert.ok(email.applicationId);
  return {
    email,
    application: await recruitmentFirestore.get("recruitmentApplications", email.applicationId),
  };
};

const sendAcknowledgement = (application, email) =>
  emailService.sendApplicationAcknowledgement(application.id, {
    emailRecordId: email.id,
    user: { uid: "synthetic-hr", name: "Synthetic HR" },
  });

const parsedServerMessage = async (server, index) => simpleParser(server.messages[index].raw);

before(async () => {
  if (skip) return;
  MAILBOXES.main.imapServer = await createFakeImapServer({ tls: certificate, acceptLogin: true }).start("::");
  MAILBOXES.main.server = await createDeliveringSmtpServer({ tls: certificate }).start("::");
  MAILBOXES.b.server = await createDeliveringSmtpServer({ tls: certificate }).start("::");
  MAILBOXES.c.server = await createDeliveringSmtpServer({ tls: certificate }).start("::");
});

after(async () => {
  if (skip) return;
  await Promise.all([
    MAILBOXES.main.imapServer.stop(),
    MAILBOXES.main.server.stop(),
    MAILBOXES.b.server.stop(),
    MAILBOXES.c.server.stop(),
  ]);
});

beforeEach(async () => {
  if (skip) return;
  await wipe();
  MAILBOXES.main.imapServer.messages.length = 0;
  for (const box of Object.values(MAILBOXES)) {
    box.server.messages.length = 0;
    box.server.rules.refuse = () => null;
  }
  configure();
  await firestore.collection("recruitmentJobs").doc(JOB_ID).set({
    title: "Software Developer",
    normalizedTitle: "software developer",
    status: "Open",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
});

test("A, B and C acknowledgements and replies use their original mailbox", { skip }, async () => {
  assert.equal(emailService.getRecruitmentSmtpConfig().user, MAILBOXES.c.address, "the active Settings switch must be C");
  const created = [];
  for (const [box, sender] of [
    [MAILBOXES.main, "Synthetic A <candidate-a@example.test>"],
    [MAILBOXES.b, "Synthetic B <candidate-b@example.test>"],
    [MAILBOXES.c, "Synthetic C <candidate-c@example.test>"],
  ]) {
    created.push({ box, ...(await createForMailbox(box, sender)) });
  }

  assert.equal(new Set(created.map(({ email }) => email.threadId)).size, 3, "each mailbox must have a distinct thread");
  for (const item of created) {
    const acknowledgement = await sendAcknowledgement(item.application, item.email);
    assert.equal(acknowledgement.status, "Sent", `${item.box.id}: ${acknowledgement.reason || ""}`);
    const reply = await recruitmentFirestore.mailbox.prepareReply("received", item.email.id);
    assert.equal(reply.mailboxId, item.box.id);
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
        inReplyToEmailId: item.email.id,
        inReplyToKind: "received",
      },
    });
    assert.equal(delivered.status, "Sent");
  }

  for (const item of created) {
    assert.equal(item.box.server.messages.length, 2, `${item.box.id} must receive exactly its acknowledgement and reply`);
    const [acknowledgement, reply] = await Promise.all([
      parsedServerMessage(item.box.server, 0),
      parsedServerMessage(item.box.server, 1),
    ]);
    assert.equal(acknowledgement.from.value[0].address, item.box.address);
    assert.equal(reply.from.value[0].address, item.box.address);
    assert.equal(acknowledgement.replyTo, undefined);
    assert.equal(reply.replyTo, undefined);
  }

  const sent = (await firestore.collection("recruitmentSentEmails").get()).docs.map((doc) => doc.data());
  assert.deepEqual(sent.map((row) => row.mailboxId).sort(), ["b", "c", "main", "b", "c", "main"].sort());
  assert.throws(() => emailService.getRecruitmentSmtpConfig("unknown-mailbox"), /no longer exists/);
});

test("duplicate processing and duplicate acknowledgement are safe, and failed sending retries", { skip }, async () => {
  const a = await createForMailbox(MAILBOXES.main, "Synthetic Duplicate <duplicate-a@example.test>");
  const second = await emailService.pollRecruitmentEmails();
  assert.equal(second.processedCount, 1, "the stored application is rechecked for an interrupted acknowledgement");
  assert.equal(second.skippedCount, 0);
  assert.equal((await recruitmentFirestore.list("recruitmentEmailReplies", { providerMessageId: MESSAGE_ID, limit: 100 })).length, 1);
  assert.equal((await firestore.collection("recruitmentApplications").get()).size, 1);

  const firstAck = await sendAcknowledgement(a.application, a.email);
  const secondAck = await sendAcknowledgement(a.application, a.email);
  assert.equal(firstAck.status, "Sent");
  assert.equal(secondAck.status, "Skipped");
  assert.equal(MAILBOXES.main.server.messages.length, 1, "a duplicate acknowledgement was sent");

  const b = await createForMailbox(MAILBOXES.b, "Synthetic Failed <failed-b@example.test>");
  MAILBOXES.b.server.rules.refuse = () => "550 5.1.1 synthetic recipient rejected";
  const failed = await sendAcknowledgement(b.application, b.email);
  assert.equal(failed.status, "Failed");
  assert.equal(MAILBOXES.b.server.messages.length, 0);
  const failedApplication = await recruitmentFirestore.get("recruitmentApplications", b.application.id);
  assert.equal(failedApplication.acknowledgement.status, "Failed");

  MAILBOXES.b.server.rules.refuse = () => null;
  const retried = await sendAcknowledgement(b.application, b.email);
  assert.equal(retried.status, "Sent");
  assert.equal(MAILBOXES.b.server.messages.length, 1);
});

test("interrupted processing resumes from a stored Processing record", { skip }, async () => {
  const raw = mime({ from: "interrupted-c@example.test", to: MAILBOXES.c.address });
  const parsed = await simpleParser(raw);
  await firestore.collection("recruitmentEmailReplies").doc("interrupted-c").set({
    providerMessageId: MESSAGE_ID,
    mailboxId: "c",
    fromEmail: "interrupted-c@example.test",
    fromName: "Synthetic Interrupted",
    toEmail: MAILBOXES.c.address,
    subject: "Application for Software Developer",
    body: "I am applying for the Software Developer position.",
    receivedAt: "2026-11-23T09:00:00.000Z",
    threadId: "interrupted-thread",
    processingStatus: "Processing",
    createdAt: "2026-11-23T09:00:00.000Z",
  });

  const result = await emailService.processEmail(parsed, MESSAGE_ID, {
    mailboxId: "c",
    mailboxUser: MAILBOXES.c.address,
  });
  assert.equal(result.success, true, result.error);
  const resumed = (await firestore.collection("recruitmentEmailReplies").doc("interrupted-c").get()).data();
  assert.equal(resumed.processingStatus, "Processed");
  assert.ok(resumed.applicationId);
  assert.equal((await firestore.collection("recruitmentApplications").get()).size, 1);
});
