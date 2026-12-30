import assert from "node:assert/strict";
import { test } from "node:test";
process.env.DOTENV_CONFIG_PATH = "no-such-env-file";
const { saveEmailConfig } = await import("../services/recruitmentEmailService.js");

test("S-9: an SMTP or IMAP port outside 1-65535 (or not a whole number) is rejected before anything is saved", async () => {
  for (const [section, port] of [["smtp", 99999], ["smtp", 70000], ["imap", 99999], ["smtp", 1.5], ["smtp", -5]]) {
    await assert.rejects(
      saveEmailConfig({ [section]: { host: "smtp.example.test", port, user: "a@example.test", password: "x" } }),
      { statusCode: 400, code: "INVALID_PAYLOAD" },
      `${section} ${port}`,
    );
  }
});
