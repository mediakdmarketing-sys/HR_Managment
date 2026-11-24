// WhatsApp Cloud API helpers. No network: sends use a fake fetch.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { beforeEach, test } from "node:test";
import {
  sendWhatsappTemplate, statusFromWebhook, verifyWebhookHandshake, verifyWebhookSignature, whatsappNumber, whatsappStatus,
} from "../utils/whatsappProvider.js";

beforeEach(() => { for (const name of Object.keys(process.env)) if (name.startsWith("WHATSAPP_")) delete process.env[name]; });

test("status names what is missing; nothing is configured by default", () => {
  const status = whatsappStatus();
  assert.equal(status.configured, false);
  assert.deepEqual(status.missing, ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_REMINDER_TEMPLATE"]);
  assert.deepEqual(status.webhookMissing, ["WHATSAPP_APP_SECRET", "WHATSAPP_WEBHOOK_VERIFY_TOKEN"]);
  assert.equal(status.templateLanguage, "en");
});

test("not configured or bad input never calls Meta", async () => {
  let called = false;
  const fetchImpl = async () => { called = true; };
  await assert.rejects(sendWhatsappTemplate({ phone: "+94771234567", parameters: ["a", "b", "c", "d", "e", "f", "g"], fetchImpl }), { code: "WHATSAPP_NOT_CONFIGURED" });
  Object.assign(process.env, { WHATSAPP_ACCESS_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "p", WHATSAPP_REMINDER_TEMPLATE: "r" });
  await assert.rejects(sendWhatsappTemplate({ phone: "0771234567", parameters: ["a", "b", "c", "d", "e", "f", "g"], fetchImpl }), { code: "WHATSAPP_INVALID_PHONE" });
  await assert.rejects(sendWhatsappTemplate({ phone: "+94771234567", parameters: ["a", "", "c", "d", "e", "f", "g"], fetchImpl }), { code: "WHATSAPP_MISSING_VALUES" });
  assert.equal(called, false);
  assert.equal(whatsappNumber("+94 77 123 4567"), "94771234567");
});

test("webhook signatures and the verification handshake", () => {
  const body = Buffer.from('{"entry":[]}');
  assert.equal(verifyWebhookSignature(body, "sha256=abc"), false, "no secret configured");
  process.env.WHATSAPP_APP_SECRET = "s3cret";
  const good = `sha256=${createHmac("sha256", "s3cret").update(body).digest("hex")}`;
  assert.equal(verifyWebhookSignature(body, good), true);
  assert.equal(verifyWebhookSignature(Buffer.from('{"entry":[1]}'), good), false, "tampered body");
  assert.equal(verifyWebhookSignature(body, undefined), false);
  assert.equal(verifyWebhookHandshake({ mode: "subscribe", token: "x" }), false, "no verify token configured");
  process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = "x";
  assert.equal(verifyWebhookHandshake({ mode: "subscribe", token: "x" }), true);
  assert.equal(verifyWebhookHandshake({ mode: "unsubscribe", token: "x" }), false);
});

test("Meta statuses map to reminder statuses; accepted is never Delivered", () => {
  assert.equal(statusFromWebhook("sent"), "Sent");
  assert.equal(statusFromWebhook("delivered"), "Delivered");
  assert.equal(statusFromWebhook("read"), "Delivered");
  assert.equal(statusFromWebhook("failed"), "Failed");
  assert.equal(statusFromWebhook("deleted"), null);
});
