import assert from "node:assert/strict";
import { test } from "node:test";
process.env.DOTENV_CONFIG_PATH = "no-such-env-file";
const { fromNameFor } = await import("../services/mailService.js");
const { brandingForMailbox, applySenderSettings } = await import("../services/senderAccounts.js");

test("R4-3: From name uses the mailbox's own name when valid, the system default otherwise", () => {
  assert.equal(fromNameFor({ senderName: "10x Landscaping HR" }), "10x Landscaping HR");
  assert.equal(fromNameFor({}), "KD Marketing Group HR");
  assert.equal(fromNameFor({ senderName: 'Evil"\r\nBcc: x@y.z' }), "KD Marketing Group HR");
  assert.equal(fromNameFor({ senderName: "x".repeat(81) }), "KD Marketing Group HR");
});

test("R4-3: branding lookup is per mailbox and blank for main or unknown mailboxes", () => {
  applySenderSettings({ value: { activeId: "main", accounts: [{ id: "b", senderName: "B HR", companyName: "B Co", auth: "password" }] } });
  assert.deepEqual(brandingForMailbox("b"), { senderName: "B HR", companyName: "B Co" });
  assert.deepEqual(brandingForMailbox("main"), { senderName: "", companyName: "" });
  assert.deepEqual(brandingForMailbox("nope"), { senderName: "", companyName: "" });
  assert.deepEqual(brandingForMailbox(null), { senderName: "", companyName: "" });
});
