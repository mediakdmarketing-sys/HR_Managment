import assert from "node:assert/strict";
import test from "node:test";
import { providerSummary, stateLabel } from "../src/utils/providerStatus.js";

test("a provider is never summarised as Connected without a successful check", () => {
  assert.equal(providerSummary("email", null), "Email: checking…");
  assert.equal(providerSummary("email", null, { failed: true }), "Email: status unavailable");
  assert.equal(providerSummary("email", { configured: false, missing: ["SMTP host"] }), "Email: Not configured — needs SMTP host");
  assert.equal(providerSummary("email", { configured: true }), "Email: Configured");
  assert.equal(providerSummary("email", { configured: true, state: "Configured, not verified" }), "Email: Configured (not verified)");
  assert.equal(providerSummary("email", { configured: true, state: "Connected" }), "Email: Connected");
  assert.equal(providerSummary("email", { configured: true, state: "Connection failed" }), "Email: Failed");
  assert.equal(providerSummary("whatsapp", { configured: false, missing: [] }), "WhatsApp: Not configured (interview reminders only)");
  assert.equal(providerSummary("whatsapp", { configured: true, state: "Connected" }), "WhatsApp: Connected (interview reminders only)");
  assert.equal(stateLabel("Connection failed"), "Failed");
});
