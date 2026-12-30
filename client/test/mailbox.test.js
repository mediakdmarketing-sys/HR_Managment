import assert from "node:assert/strict";
import test from "node:test";
import {
  canReply,
  emptyMessage,
  filtersForBox,
  formatFileSize,
  mailBadge,
  mailCounterparty,
  mailFromLine,
  mailToLine,
  replyRecipient,
  replySubject,
  summariseMailboxCheck,
  syncStatusTone,
} from "../src/utils/mailbox.js";

const received = { kind: "received", fromName: "Jane", fromEmail: "jane@example.test", toEmail: "hr@example.test" };
const sent = { kind: "sent", fromName: "Helen HR", fromEmail: "hr@example.test", toName: "Jane", toEmail: "jane@example.test", status: "Sent" };

test("rows show the sender for received mail and the recipient for sent mail", () => {
  assert.equal(mailCounterparty(received), "Jane");
  assert.equal(mailCounterparty({ kind: "received", fromEmail: "x@example.test" }), "x@example.test");
  assert.equal(mailCounterparty({ ...received, fromName: "Mum's Laptop", candidateName: "Jane Perera" }), "Jane Perera", "linked candidate name wins over the sender display name");
  assert.equal(mailCounterparty(sent), "To: Jane");
  assert.equal(mailCounterparty({ kind: "legacy-sent", toEmail: "a@example.test, b@example.test" }), "To: a@example.test, b@example.test");
});

test("reader header lines name both sides correctly", () => {
  assert.equal(mailFromLine(received), "Jane <jane@example.test>");
  assert.equal(mailToLine(received), "hr@example.test");
  assert.equal(mailFromLine(sent), "Helen HR (HRMS) <hr@example.test>");
  assert.equal(mailFromLine({ ...sent, fromName: "KD Marketing Group HR", fromIsIdentity: true }), "KD Marketing Group HR <hr@example.test>", "QA R4-7: the real From name is shown as is");
  assert.equal(mailToLine(sent), "Jane <jane@example.test>");
  assert.equal(mailFromLine({ kind: "received", fromName: "a@example.test", fromEmail: "a@example.test" }), "a@example.test");
});

test("reply subject and recipient match the server rules", () => {
  assert.equal(replySubject("Application for Developer"), "Re: Application for Developer");
  assert.equal(replySubject("RE: Interview"), "RE: Interview");
  assert.equal(replySubject(""), "Re: (no subject)");
  assert.equal(replyRecipient(received), "jane@example.test");
  assert.equal(replyRecipient(sent), "jane@example.test");
  assert.equal(replyRecipient({ kind: "legacy-sent", toEmail: "a@example.test" }), "");
});

test("replies are offered only for live, addressable, non-legacy mail", () => {
  assert.equal(canReply(received), true);
  assert.equal(canReply({ ...received, deletedAt: "2026-11-25T00:00:00Z" }), false);
  assert.equal(canReply({ kind: "legacy-sent", toEmail: "a@example.test" }), false);
  assert.equal(canReply({ kind: "received", fromEmail: "" }), false);
});

test("badges separate simulated, failed and delivered mail", () => {
  assert.deepEqual(mailBadge({ ...sent, status: "Simulated", simulated: true }), { label: "Simulated — not sent", tone: "slate" });
  assert.equal(mailBadge({ ...sent, status: "Failed" }).label, "Failed");
  assert.equal(mailBadge(sent).label, "Sent");
  assert.equal(mailBadge({ kind: "legacy-sent", status: "Delivered" }).label, "Sent");
  assert.equal(mailBadge({ ...received, processingStatus: "Needs Review" }).label, "Needs review");
  assert.equal(mailBadge({ ...received, lastRepliedAt: "2026-11-25T00:00:00Z" }).label, "Replied");
  assert.equal(mailBadge(received), null);
});

test("filters exist for each box and empty states explain themselves", () => {
  assert.ok(filtersForBox("inbox").some((item) => item.id === "unread"));
  assert.ok(filtersForBox("sent").some((item) => item.id === "simulated"));
  assert.deepEqual(filtersForBox("unknown"), filtersForBox("inbox"));
  assert.equal(emptyMessage("trash", {}), "Trash is empty.");
  assert.equal(emptyMessage("inbox", { search: "x" }), "No emails match your search or filter.");
});

test("file sizes are readable", () => {
  assert.equal(formatFileSize(512), "512 B");
  assert.equal(formatFileSize(2048), "2 KB");
  assert.equal(formatFileSize(5 * 1024 * 1024), "5 MB");
  assert.equal(formatFileSize(undefined), "0 B");
});

test("messages kept for HR without any automatic action are labelled as such", () => {
  assert.deepEqual(mailBadge({ ...received, processingStatus: "Imported" }), { label: "Earlier message", tone: "slate" });
  assert.deepEqual(mailBadge({ ...received, processingStatus: "Not recruitment" }), { label: "Not an application", tone: "slate" });
  assert.equal(mailBadge({ ...received, processingStatus: "Failed" }).tone, "red", "a failure is still flagged first");
});

test("every status the server reports has its own colour and unknown ones are neutral", () => {
  const tones = ["Synced", "Connected", "Syncing", "Error", "Disabled", "Not synced"].map(syncStatusTone);
  assert.equal(new Set(tones).size >= 5, true);
  assert.match(syncStatusTone("Error"), /red/);
  assert.match(syncStatusTone("Synced"), /emerald/);
  assert.equal(syncStatusTone("something else"), syncStatusTone("Not synced"));
});

test("a mailbox check is reported as a success only when no mailbox had an error", () => {
  const names = { main: "Main", b: "10x", c: "Buffalo" };
  const labelOf = (id) => names[id] || id;
  const good = summariseMailboxCheck({ mailboxes: [
    { mailboxId: "main", success: true, processedCount: 2 },
    { mailboxId: "b", success: true, processedCount: 0 },
  ] }, labelOf);
  assert.equal(good.ok, true);
  assert.match(good.text, /Main: checked, 2 messages saved\./);
  assert.match(good.text, /10x: checked, no new messages\./);

  const mixed = summariseMailboxCheck({ mailboxes: [
    { mailboxId: "main", success: true, processedCount: 1 },
    { mailboxId: "b", success: false, error: "The mail server rejected the login." },
    { mailboxId: "c", skipped: true, reason: "locked" },
  ] }, labelOf);
  assert.equal(mixed.ok, false, "one failed mailbox must not be reported as success");
  assert.match(mixed.text, /10x: The mail server rejected the login\./);
  assert.match(mixed.text, /Buffalo: a check is already running\./);

  const single = summariseMailboxCheck({ mailboxId: "c", success: false, error: "The INBOX folder could not be opened." }, labelOf);
  assert.equal(single.ok, false);
  assert.match(single.text, /^Buffalo: The INBOX folder/);
  assert.equal(summariseMailboxCheck({ mailboxId: "main", success: true, processedCount: 1 }, labelOf).text, "Main: checked, 1 message saved.");
  assert.equal(summariseMailboxCheck({ mailboxes: [] }).text, "No mailbox was checked.");
});
