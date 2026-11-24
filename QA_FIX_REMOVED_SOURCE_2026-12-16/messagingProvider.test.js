// SMS provider helpers. The provider is a fake fetch: nothing is sent.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { maskPhone, messagingStatus, normalizePhone, phoneProblem, sendSms, smsSegments } from "../utils/messagingProvider.js";

beforeEach(() => { delete process.env.GHL_TOKEN; delete process.env.GHL_LOCATION_ID; });

test("phone numbers must be international; local numbers are not guessed", () => {
  assert.equal(normalizePhone("+94 77 123-4567"), "+94771234567");
  assert.equal(normalizePhone("0094 (77) 1234567"), "+94771234567");
  assert.equal(normalizePhone("0771234567"), null);
  assert.equal(normalizePhone("+0123456789"), null);
  assert.equal(normalizePhone("+94 77"), null);
  assert.equal(phoneProblem(""), "Missing phone number");
  assert.match(phoneProblem("0771234567"), /international format/);
  assert.equal(phoneProblem("+44 7700 900123"), null);
});

test("masking and SMS segment counts", () => {
  assert.equal(maskPhone("+94 77 123 4567"), "+94 ••• ••567");
  assert.equal(maskPhone(""), "");
  assert.equal(smsSegments("x".repeat(160)), 1);
  assert.equal(smsSegments("x".repeat(161)), 2);
});

test("not configured: nothing is attempted and the missing settings are named", async () => {
  assert.deepEqual(messagingStatus().missing, ["GHL_TOKEN", "GHL_LOCATION_ID"]);
  let called = false;
  await assert.rejects(sendSms({ phone: "+94771234567", message: "hi", fetchImpl: async () => { called = true; } }), { code: "MESSAGING_NOT_CONFIGURED" });
  assert.equal(called, false);
});

test("provider errors keep only a code and a safe message", async () => {
  Object.assign(process.env, { GHL_TOKEN: "fake-token", GHL_LOCATION_ID: "loc" });
  const failing = async () => new Response('{"error":"secret provider detail"}', { status: 401 });
  const error = await sendSms({ phone: "+94771234567", message: "hi", fetchImpl: failing }).catch((caught) => caught);
  assert.equal(error.code, "MESSAGING_AUTH_FAILED");
  assert.equal(error.message.includes("secret"), false);
  await assert.rejects(sendSms({ phone: "0771234567", message: "hi", fetchImpl: failing }), { code: "MESSAGING_INVALID_PHONE" });
  const unreachable = async () => { throw new Error("ECONNREFUSED fake-token"); };
  const network = await sendSms({ phone: "+94771234567", message: "hi", fetchImpl: unreachable }).catch((caught) => caught);
  assert.equal(network.code, "MESSAGING_UNAVAILABLE");
  assert.equal(network.message.includes("fake-token"), false);
});

test("accepted by the provider is reported as Sent, never Delivered", async () => {
  Object.assign(process.env, { GHL_TOKEN: "fake-token", GHL_LOCATION_ID: "loc" });
  const requests = [];
  const ok = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return new Response(JSON.stringify(url.endsWith("/contacts/upsert") ? { contact: { id: "c1" } } : { messageId: "m1" }), { status: 200 });
  };
  const result = await sendSms({ phone: "+94 77 123 4567", message: "Hello", name: "Ann", fetchImpl: ok });
  assert.deepEqual(result, { status: "Sent", providerMessageId: "m1", conversationId: null, contactId: "c1" });
  assert.deepEqual(requests.map((request) => request.url.split(".com")[1]), ["/contacts/upsert", "/conversations/messages"]);
  assert.deepEqual(requests[1].body, { type: "SMS", contactId: "c1", message: "Hello" });
});
