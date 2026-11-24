import assert from "node:assert/strict";
import test from "node:test";
import { conversationMessages } from "../src/utils/mailbox.js";

const received = (id, date) => ({ kind: "received", id, date });
const sent = (id, date) => ({ kind: "sent", id, date });

test("messages appear once, oldest to newest, with the newest marked latest and open", () => {
  const thread = [sent("s1", "2026-11-24T10:00:00Z"), received("r1", "2026-11-24T09:00:00Z"), received("r2", "2026-11-25T09:00:00Z"), received("r1", "2026-11-24T09:00:00Z")];
  const view = conversationMessages(thread, received("r1"));
  assert.deepEqual(view.map((item) => item.key), ["received-r1", "sent-s1", "received-r2"]);
  assert.deepEqual(view.map((item) => item.latest), [false, false, true]);
  assert.deepEqual(view.map((item) => item.initiallyOpen), [true, false, true], "the opened message and the newest start open");
  assert.deepEqual(view.map((item) => item.incoming), [true, false, true]);
});

test("one message, an empty thread, and messages with the same time keep their order", () => {
  assert.deepEqual(conversationMessages([received("a", "2026-11-24T09:00:00Z")], null).map((item) => [item.latest, item.initiallyOpen]), [[true, true]]);
  assert.deepEqual(conversationMessages([], null), []);
  assert.deepEqual(conversationMessages(null, null), []);
  const same = conversationMessages([sent("x", "2026-11-24T09:00:00Z"), received("y", "2026-11-24T09:00:00Z")], null);
  assert.deepEqual(same.map((item) => item.key), ["sent-x", "received-y"]);
});
