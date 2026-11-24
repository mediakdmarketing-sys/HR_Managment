// QA R4-1 / R4-1b: a retried acknowledgement must not leave the Sent box on "Sending" or keep the
// old error. Emulator + an in-process fake send function only: no network, no real mailbox.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";
import { randomBytes } from "node:crypto";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

process.env.DOTENV_CONFIG_PATH = "no-such-env-file";
process.env.FUNCTIONS_EMULATOR = "true";
process.env.NODE_ENV = "test";
process.env.RECRUITMENT_CREDENTIALS_KEY = randomBytes(32).toString("base64");

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
await assertEmulatorOnly({ firestore, firebaseAuth });
const { enqueueAndSendEmail } = await import("../../services/emailOutboxService.js");
const { recruitmentFirestore } = await import("../../services/recruitmentFirebaseService.js");

const wipe = () => fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
const smtp = { host: "smtp.example.test", user: "hr@example.test", password: "synthetic-password-1" };
const newSentRow = (status = "Sending") => recruitmentFirestore.mailbox.recordSent({
  toEmail: "candidate@example.test", subject: "Thanks", body: "Hello", mailboxId: "main", status, deliveryMode: "smtp",
});
const attempt = (sentEmailId, sendFn, extra = {}) => enqueueAndSendEmail({
  key: "acknowledgement:app-1", mailboxId: "main", to: "candidate@example.test", subject: "Thanks", text: "Hello",
  thread: {}, messageId: `<${sentEmailId}@example.test>`, sentEmailId, completion: null, smtp, sendFn, ...extra,
});
const sentRow = async (id) => (await firestore.collection("recruitmentSentEmails").doc(id).get()).data();

before(wipe);
beforeEach(wipe);

test("R4-1: after a failed send, a manual retry updates the NEW Sent-box row to Sent", async () => {
  const first = await newSentRow();
  const failing = async () => { throw Object.assign(new Error("auth"), { failure: { reason: "SMTP authentication failed (535)", category: "authentication", temporary: true } }); };
  const failed = await attempt(first.id, failing);
  assert.equal(failed.status, "Failed");
  assert.equal((await sentRow(first.id)).status, "Failed");

  const second = await newSentRow(); // what a retry from the UI creates
  const sent = [];
  const result = await attempt(second.id, async (mail) => { sent.push(mail.to); }, { force: true });
  assert.equal(result.status, "Sent");
  assert.equal(sent.length, 1);
  const row = await sentRow(second.id);
  assert.equal(row.status, "Sent", "the new row must not stay on Sending");
  assert.equal(row.error, null);
});

test("R4-1b: a row that finally succeeds carries no error from the earlier failed attempt", async () => {
  const first = await newSentRow();
  const failing = async () => { throw Object.assign(new Error("auth"), { failure: { reason: "SMTP authentication failed (535)", category: "authentication", temporary: true } }); };
  await attempt(first.id, failing);
  assert.equal((await sentRow(first.id)).error, "SMTP authentication failed (535)");
  const result = await attempt(first.id, async () => {}, { force: true });
  assert.equal(result.status, "Sent");
  const row = await sentRow(first.id);
  assert.equal(row.status, "Sent");
  assert.equal(row.error, null);
  assert.equal(row.failureCategory, null);
});

test("R4-1: a duplicate retry while a send is in progress is marked, not left on Sending, and sends nothing", async () => {
  const first = await newSentRow();
  let release;
  const slow = new Promise((resolve) => { release = resolve; });
  const inFlight = attempt(first.id, async () => { await slow; });
  await new Promise((resolve) => setTimeout(resolve, 300));
  const second = await newSentRow();
  let duplicateSends = 0;
  const duplicate = await attempt(second.id, async () => { duplicateSends += 1; }, { force: true });
  assert.equal(duplicate.status, "Failed");
  assert.equal(duplicateSends, 0);
  assert.equal((await sentRow(second.id)).status, "Failed");
  release();
  assert.equal((await inFlight).status, "Sent");
});
