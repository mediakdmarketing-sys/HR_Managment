import assert from "node:assert/strict";
import test from "node:test";
import { offsetText, reminderLabel, toggleTiming } from "../src/utils/reminders.js";

test("reminder timings and labels", () => {
  assert.equal(offsetText(1440), "24 hours");
  assert.equal(offsetText(2880), "2 days");
  assert.equal(offsetText(60), "1 hour");
  assert.equal(offsetText(180), "3 hours");
  assert.equal(offsetText(30), "30 minutes");
  assert.equal(reminderLabel({ offsetMinutes: 60, audience: "hr", channel: "email", recipientName: "Helen" }), "1 hour before · HR email (Helen)");
  assert.equal(reminderLabel({ offsetMinutes: 1440, audience: "candidate", channel: "whatsapp" }), "24 hours before · Candidate WhatsApp");
  assert.deepEqual(toggleTiming([60, 1440], 180), [1440, 180, 60]);
  assert.deepEqual(toggleTiming([1440, 60], 60), [1440]);
});
