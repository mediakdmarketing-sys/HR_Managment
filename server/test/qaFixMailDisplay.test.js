// QA U-3 (list previews) and U-4 (source detection).
import assert from "node:assert/strict";
import test from "node:test";
import { previewText } from "../services/recruitmentMailbox.js";
import { classifyEmailSource } from "../utils/emailSource.js";

test("U-3: previews drop tracking links, invisible padding and a pasted Forwarded-message header", () => {
  const body = "Hello,\u200B\u034F\u200B I applied.\nSee https://track.example.test/click?id=abc123&u=xyz for details\n---------- Forwarded message ---------\nFrom: A <a@example.test>\nDate: Mon\nSubject: Job\nTo: b@example.test\nThanks";
  const text = previewText(body).replace(/\s+/g, " ").trim();
  assert.equal(text, "Hello, I applied. See for details Thanks");
});

test("U-4: job boards are recognised from their mail domain, display name, reply-to or subject", () => {
  const parsed = (extra) => ({ headers: new Map(), ...extra });
  assert.equal(classifyEmailSource(parsed({}), "candidate@indeedemail.com").source, "Indeed");
  assert.equal(classifyEmailSource(parsed({ from: { value: [{ name: "Indeed Apply", address: "x@y.test" }] } }), "x@y.test").source, "Indeed");
  assert.equal(classifyEmailSource(parsed({ subject: "New application via LinkedIn" }), "x@y.test").source, "LinkedIn");
  assert.equal(classifyEmailSource(parsed({ replyTo: { value: [{ address: "a@linkedin.com" }] } }), "x@y.test").source, "LinkedIn");
  assert.equal(classifyEmailSource(parsed({ subject: "My CV" }), "jane@example.test").source, "Other/Unknown");
});

test("U-5: a mailbox name that is really an address is shown as the company or sender name", async () => {
  const { friendlyMailboxLabel } = await import("../services/mailboxService.js");
  assert.equal(friendlyMailboxLabel({ label: "HR@10xlandscaping", companyName: "10x Landscaping" }), "10x Landscaping");
  assert.equal(friendlyMailboxLabel({ label: "HR@buffalotreeservices", senderName: "Buffalo Tree Services HR" }), "Buffalo Tree Services HR");
  assert.equal(friendlyMailboxLabel({ label: "HR@10xlandscaping" }), "HR@10xlandscaping", "nothing better to show");
  assert.equal(friendlyMailboxLabel({ label: "Careers", companyName: "Acme" }), "Careers", "a typed name is kept");
});
