// QA R4-2: a manual "Send now" goes out from the mailbox that received THAT application.
// Emulator only; dry-run sends (recorded as Simulated, nothing is delivered).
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
const { sendApplicationAcknowledgement } = await import("../../services/recruitmentEmailService.js");
const senderAccounts = await import("../../services/senderAccounts.js");
const credentialCrypto = await import("../../utils/credentialCrypto.js");

const wipe = () => fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
before(wipe);
beforeEach(wipe);

// Two synthetic sending accounts ("b" and "c"); "main" is the default account. Nothing connects to them.
const account = (id) => ({
  id, label: id.toUpperCase(), host: "localhost", port: 2525, secure: false, user: `${id}@example.test`,
  password: credentialCrypto.encryptSecret("Synthetic-Password-1", credentialCrypto.loadCredentialKey(), `recruitment-mail:sender:${id}:password`),
  imapHost: "localhost", imapPort: 993, imapSecure: true, auth: "password", userIds: ["HR1"],
});
before(() => senderAccounts.applySenderSettings({ value: { activeId: "main", accounts: [account("b"), account("c")] } }));

const seed = async () => {
  await firestore.collection("recruitmentCandidates").doc("cand-1").set({ name: "Synthetic Candidate", email: "synthetic@example.test", createdAt: new Date().toISOString() });
  await firestore.collection("recruitmentJobs").doc("job-a").set({ title: "Software Developer", department: "Web Development", status: "Open" });
  await firestore.collection("recruitmentJobs").doc("job-b").set({ title: "Tree Surgeon", department: "Field Operations", status: "Open" });
  const base = { candidateId: "cand-1", status: "Applied", appliedAt: "2026-12-10T09:00:00.000Z", createdAt: "2026-12-10T09:00:00.000Z" };
  await firestore.collection("recruitmentApplications").doc("app-a").set({ ...base, jobId: "job-a" });
  await firestore.collection("recruitmentApplications").doc("app-b").set({ ...base, jobId: "job-b" });
  const mail = { fromEmail: "synthetic@example.test", fromName: "Synthetic", subject: "Application", body: "Hello", candidateId: "cand-1", isRead: false, processingStatus: "Processed", providerMessageId: "<x@example.test>", references: [] };
  // Application A arrived on mailbox "b" EARLIER; application B arrived on "main" LATER (the candidate's newest email).
  await firestore.collection("recruitmentEmailReplies").doc("mail-a").set({ ...mail, mailboxId: "b", applicationId: "app-a", threadId: "t-a", receivedAt: "2026-12-10T09:00:00.000Z", providerMessageId: "<a@example.test>" });
  await firestore.collection("recruitmentEmailReplies").doc("mail-b").set({ ...mail, mailboxId: "main", applicationId: "app-b", threadId: "t-b", receivedAt: "2026-12-12T09:00:00.000Z", providerMessageId: "<b@example.test>" });
};
const sentRows = async () => (await firestore.collection("recruitmentSentEmails").get()).docs.map((doc) => doc.data());

test("R4-2: Send now on the older application uses that application's mailbox, not the newest email's", async () => {
  await seed();
  const result = await sendApplicationAcknowledgement("app-a", { user: { uid: "u1", name: "HR User" }, dryRun: true });
  assert.equal(result.status, "Simulated");
  const rows = await sentRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].mailboxId, "b");
});

test("R4-2: the other application still goes out from its own mailbox", async () => {
  await seed();
  await sendApplicationAcknowledgement("app-b", { user: { uid: "u1", name: "HR User" }, dryRun: true });
  assert.equal((await sentRows())[0].mailboxId, "main");
});

test("R4-3: a mailbox with its own company name signs its acknowledgement with it; others keep the default", async () => {
  await seed();
  senderAccounts.applySenderSettings({ value: { activeId: "main", accounts: [{ ...account("b"), senderName: "10x Landscaping HR", companyName: "10x Landscaping" }, account("c")] } });
  await sendApplicationAcknowledgement("app-a", { user: { uid: "u1", name: "HR User" }, dryRun: true });
  await sendApplicationAcknowledgement("app-b", { user: { uid: "u1", name: "HR User" }, dryRun: true });
  const rows = await sentRows();
  const own = rows.find((row) => row.mailboxId === "b");
  const other = rows.find((row) => row.mailboxId === "main");
  assert.match(own.body, /10x Landscaping/);
  assert.doesNotMatch(own.body, /KD Associates INC \(Buffalo\)/);
  assert.match(other.body, /KD Associates INC \(Buffalo\)/);
});

test("R4-4: an unnamed candidate gets a clear message, and saving the name sends the held acknowledgement", async () => {
  await seed();
  await firestore.collection("recruitmentCandidates").doc("cand-1").set({ name: "" }, { merge: true });
  const { retryNameHeldAcknowledgements } = await import("../../services/recruitmentEmailService.js");
  // Automatic acknowledgements must be switched on for the automatic retry (dry run: nothing is delivered).
  const { recruitmentFirestore } = await import("../../services/recruitmentFirebaseService.js");
  const template = await recruitmentFirestore.templates.get("application_acknowledgement");
  await recruitmentFirestore.templates.save("application_acknowledgement", { subject: template.subject, body: template.body, enabled: true }, { name: "QA" });
  const held = await sendApplicationAcknowledgement("app-a", { user: { uid: "u1", name: "HR User" }, dryRun: true });
  assert.equal(held.status, "Not sent");
  assert.match(held.reason, /name is not known yet/i);
  assert.doesNotMatch(held.reason, /\{\{/);
  assert.deepEqual(held.missing, ["candidate_name"]);

  await firestore.collection("recruitmentCandidates").doc("cand-1").set({ name: "Synthetic Candidate" }, { merge: true });
  const tried = await retryNameHeldAcknowledgements("cand-1", { dryRun: true });
  assert.equal(tried.length, 1);
  assert.equal(tried[0].applicationId, "app-a");
  const app = (await firestore.collection("recruitmentApplications").doc("app-a").get()).data();
  assert.notEqual(app.acknowledgement.status, "Not sent");
});
