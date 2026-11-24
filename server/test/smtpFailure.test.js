// SMTP failure reasons: a fixed sentence chosen from the SMTP status codes only. The error
// objects below copy the shape nodemailer produces for common Gmail/Workspace refusals. The
// server's free text (which can quote addresses or credentials) must never appear.
import assert from "node:assert/strict";
import { test } from "node:test";
import { describeSmtpFailure } from "../services/mailService.js";

const gmail = (fields) => Object.assign(new Error(fields.response || "failed"), fields);

test("each common refusal gets its own reason with the SMTP codes", () => {
  const cases = [
    [gmail({ code: "EENVELOPE", command: "RCPT TO", responseCode: 550, response: "550-5.1.1 The email account that you tried to reach does not exist. jane.private@example.test" }), "recipient", "550 5.1.1", false],
    [gmail({ code: "EAUTH", command: "AUTH PLAIN", responseCode: 535, response: "535-5.7.8 Username and Password not accepted. secret-user" }), "auth", "535 5.7.8", false],
    [gmail({ code: "EENVELOPE", command: "MAIL FROM", responseCode: 421, response: "421-4.7.0 Try again later, closing connection." }), "temporary", "421 4.7.0", true],
    [gmail({ code: "EAUTH", responseCode: 454, response: "454 4.7.0 Too many login attempts, please try again later." }), "temporary", "454 4.7.0", true],
    [gmail({ code: "EMESSAGE", command: "DATA", responseCode: 554, response: "554 5.7.0 Message rejected as unsolicited" }), "policy", "554 5.7.0", false],
    [gmail({ code: "EMESSAGE", command: "DATA", responseCode: 552, response: "552-5.3.4 Your message exceeded Google's message size limits." }), "policy", "552 5.3.4", false],
    [Object.assign(new Error("Connection timeout"), { code: "ETIMEDOUT" }), "connection", null, true],
    [Object.assign(new Error("getaddrinfo ENOTFOUND smtp.example.test"), { code: "EDNS" }), "connection", null, true],
    [Object.assign(new Error("self-signed certificate"), { code: "ETLS" }), "tls", null, false],
    [new Error("something unexpected"), "unknown", null, false],
  ];
  for (const [error, category, smtpCode, temporary] of cases) {
    const failure = describeSmtpFailure(error);
    assert.equal(failure.category, category, error.response || error.message);
    assert.equal(failure.smtpCode, smtpCode, error.response || error.message);
    assert.equal(failure.temporary, temporary, error.response || error.message);
    for (const leaked of ["jane.private@example.test", "secret-user", "does not exist", "unsolicited", "Too many login"]) {
      assert.equal(failure.reason.includes(leaked), false, `reason repeats server text: ${failure.reason}`);
    }
  }
});

test("the reason text names the cause and the codes", () => {
  const recipient = describeSmtpFailure(gmail({ code: "EENVELOPE", command: "RCPT TO", responseCode: 550, response: "550-5.1.1 no such user" }));
  assert.equal(recipient.reason, "The recipient's mail server rejected the address; it may not exist or may be mistyped (SMTP 550 5.1.1)");
  const auth = describeSmtpFailure(gmail({ code: "EAUTH", responseCode: 535, response: "535 5.7.8 bad credentials" }));
  assert.equal(auth.reason, "The mail server refused the login. Check the SMTP user and app password in Email Settings (SMTP 535 5.7.8)");
  assert.equal(describeSmtpFailure(new Error("x")).reason, "Email provider delivery failed");
});
