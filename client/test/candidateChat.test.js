import assert from "node:assert/strict";
import test from "node:test";
import { describeChatEntry, orderChat } from "../src/utils/candidateChat.js";

test("notes are internal; text messages stored before SMS was removed are shown as read-only history", () => {
  assert.equal(describeChatEntry({ message: "Strong profile", sender: "HR" }).kind, "note", "older entries without a type are notes");
  assert.match(describeChatEntry({ type: "note" }).label, /not sent to the candidate/);
  const out = describeChatEntry({ type: "sms", direction: "outbound", status: "Sent" });
  assert.deepEqual([out.kind, out.status, out.error], ["history", "Sent", null]);
  assert.match(out.label, /SMS is no longer used/);
  assert.deepEqual([describeChatEntry({ type: "sms", direction: "inbound" }).kind, describeChatEntry({ type: "sms", direction: "inbound" }).status], ["history", "Received"]);
});

test("chat entries are ordered oldest first and shown once", () => {
  const rows = [
    { id: "b", sentAt: "2026-11-26T10:00:00Z" }, { id: "a", createdAt: "2026-11-26T09:00:00Z" },
    { id: "c", receivedAt: "2026-11-26T11:00:00Z" }, { id: "b", sentAt: "2026-11-26T10:00:00Z" },
  ];
  assert.deepEqual(orderChat(rows).map((row) => row.id), ["a", "b", "c"]);
});
