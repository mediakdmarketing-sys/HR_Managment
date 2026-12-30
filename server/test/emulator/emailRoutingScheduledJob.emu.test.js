// The scheduled Cloud Function bodies (backgroundMail, backgroundSweep) run the way they do in
// production: a fresh process that knows nothing, reads the saved mailbox settings from the
// database, and has no signed-in user, no browser and no HTTP request.
//
// Emulator Suite and loopback fake IMAP/SMTP servers only. All data is synthetic.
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
process.env.ENABLE_BACKGROUND_JOBS = "true";
process.env.RECRUITMENT_CREDENTIALS_KEY = randomBytes(32).toString("base64");

const certificate = getTestCertificate();
const skip = certificate ? false : "openssl is not available to create a test certificate";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
await assertEmulatorOnly({ firestore, firebaseAuth });
const emailService = await import("../../services/recruitmentEmailService.js");
const senderAccounts = await import("../../services/senderAccounts.js");
const credentialCrypto = await import("../../utils/credentialCrypto.js");
const { recruitmentFirestore } = await import("../../services/recruitmentFirebaseService.js");
const functions = await import("../../functions.js");

const BOXES = [
  { id: "main", address: "a@example.test", password: "Synthetic-A-Password-11" },
  { id: "b", address: "b@example.test", password: "Synthetic-B-Password-22" },
  { id: "c", address: "c@example.test", password: "Synthetic-C-Password-33" },
];
const application = (id, from, to) => Buffer.from([
  `Message-ID: ${id}`, `From: ${from}`, `To: ${to}`, "Subject: Application for Software Developer",
  "Date: Mon, 23 Nov 2026 09:00:00 +0000", "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "",
  "Name: Synthetic Candidate\nI am applying for the Software Developer position.",
].join("\r\n"));

const wipe = () => fetch(
  `http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`,
  { method: "DELETE" },
);

before(async () => {
  if (skip) return;
  for (const box of BOXES) {
    box.imap = await createFakeImapServer({ tls: certificate, acceptLogin: true }).start("::");
    box.smtp = await createDeliveringSmtpServer({ tls: certificate }).start("::");
  }
});

after(async () => {
  if (skip) return;
  await Promise.all(BOXES.flatMap((box) => [box.imap.stop(), box.smtp.stop()]));
});

beforeEach(async () => {
  if (skip) return;
  await wipe();
  for (const box of BOXES) {
    box.imap.messages.length = 0;
    box.smtp.messages.length = 0;
  }
});

// Everything is saved the way the settings screen saves it, then the process "forgets" it.
const saveSettings = async () => {
  const main = BOXES[0];
  const key = credentialCrypto.loadCredentialKey();
  await firestore.collection("recruitmentSettings").doc("mail").set({
    key: "recruitment_email_config",
    value: credentialCrypto.encryptMailConfigSecrets({
      imap: { host: "localhost", port: main.imap.port, secure: true, user: main.address, password: main.password, enabled: true },
      smtp: { host: "localhost", port: main.smtp.port, secure: false, user: main.address, password: main.password, enabled: true },
      sync: { enabled: true },
    }, key),
  });
  const account = (box) => ({
    id: box.id, label: box.id.toUpperCase(), host: "localhost", port: box.smtp.port, secure: false, user: box.address,
    password: credentialCrypto.encryptSecret(box.password, key, `recruitment-mail:sender:${box.id}:password`),
    imapHost: "localhost", imapPort: box.imap.port, imapSecure: true, auth: "password", userIds: [],
  });
  await firestore.collection("recruitmentSettings").doc("senders").set({
    key: senderAccounts.SENDER_SETTINGS_KEY,
    // The Settings page has "use this account" switched to C.
    value: { activeId: "c", accounts: [account(BOXES[1]), account(BOXES[2])] },
  });
  emailService.setDynamicMailConfig(null);
  senderAccounts.applySenderSettings(null);
};

test("the scheduled jobs collect and acknowledge all three mailboxes with nobody signed in", { skip }, async () => {
  await firestore.collection("recruitmentJobs").doc("job-1").set({
    title: "Software Developer", normalizedTitle: "software developer", status: "Open", createdAt: "2026-01-01T00:00:00.000Z",
  });
  const template = await recruitmentFirestore.templates.get("application_acknowledgement");
  await recruitmentFirestore.templates.save("application_acknowledgement", {
    name: template.name, enabled: true, subject: template.subject, body: template.body,
  }, { uid: "synthetic-hr", name: "Synthetic HR" });
  await saveSettings();

  // First run of the job: it learns the mailboxes from the database and checks each one.
  await functions.backgroundMail.run({});
  const states = (await firestore.collection("mailboxSyncState").get()).docs.map((doc) => doc.id).sort();
  assert.deepEqual(states, ["b", "c", "main"], "the job must check every configured mailbox, not just the main one");

  for (const box of BOXES) {
    box.imap.messages.push(application(`<job-${box.id}@example.test>`, `Candidate ${box.id} <cand-${box.id}@example.org>`, box.address));
  }
  // A new process again, with no memory of the settings.
  emailService.setDynamicMailConfig(null);
  senderAccounts.applySenderSettings(null);
  await functions.backgroundMail.run({});
  await functions.backgroundSweep.run({});

  const rows = await recruitmentFirestore.list("recruitmentEmailReplies", { limit: 50 });
  assert.equal(rows.length, 3);
  for (const box of BOXES) {
    const row = rows.find((item) => item.mailboxId === box.id);
    assert.ok(row, `${box.id}: the message is not in the Central Inbox`);
    assert.equal(row.mailboxAddress, box.address);
    assert.equal(box.smtp.messages.length, 1, `${box.id} sent ${box.smtp.messages.length} acknowledgements`);
    const ack = await simpleParser(box.smtp.messages[0].raw);
    assert.equal(ack.from.value[0].address, box.address, `the acknowledgement for ${box.id} came from another mailbox`);
    assert.equal(ack.to.value[0].address, `cand-${box.id}@example.org`);
    assert.equal(ack.replyTo, undefined);
  }

  // Run again: nothing is collected twice and no second acknowledgement goes out.
  await functions.backgroundMail.run({});
  await functions.backgroundSweep.run({});
  assert.equal((await recruitmentFirestore.list("recruitmentEmailReplies", { limit: 50 })).length, 3);
  for (const box of BOXES) assert.equal(box.smtp.messages.length, 1);
});
