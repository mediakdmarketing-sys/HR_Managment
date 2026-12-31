import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";

const sent = [];
const transports = [];
let failWith = null;
mock.module("nodemailer", {
  defaultExport: {
    createTransport: (options) => {
      transports.push(options);
      return {
        sendMail: async (mail) => { if (failWith) throw failWith; sent.push(mail); return {}; },
        close: () => {},
      };
    },
  },
});
for (const name of ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "MAIL_FROM"]) delete process.env[name];

const mail = await import("../services/mailService.js");
const saved = { host: "smtp.example.test", port: 465, secure: true, user: "hr@example.test", password: "secret-app-password", enabled: true };
const link = { to: "person@example.test", name: "Person", link: "https://app.example.test/x" };

afterEach(() => { sent.length = 0; transports.length = 0; failWith = null; mail.setSavedMailSource(null); });

test("with no environment SMTP, system mail goes from the account saved in Settings", async () => {
  mail.setSavedMailSource(async () => saved);
  assert.equal(await mail.isMailConfigured(), true);
  await mail.sendLeaveLinkMail(link);
  await mail.sendPasswordResetMail(link);
  await mail.sendHrInviteMail({ ...link, loginLink: "https://app.example.test/login" });
  assert.equal(sent.length, 3);
  assert.ok(sent.every((item) => item.from.endsWith("<hr@example.test>") && item.to === link.to));
  assert.equal(transports[0].host, "smtp.example.test");
  assert.deepEqual(transports[0].auth, { user: "hr@example.test", pass: "secret-app-password" });
});

test("nothing is sent when there is no usable saved account or outgoing email is off", async () => {
  for (const account of [{ ...saved, enabled: false }, { ...saved, password: "" }, { enabled: true, host: "" }]) {
    mail.setSavedMailSource(async () => account);
    assert.equal(await mail.isMailConfigured(), false);
    await assert.rejects(mail.sendLeaveCodeMail({ ...link, code: "123456", minutes: 10 }), { code: "CONFIG_REQUIRED" });
  }
  assert.equal(sent.length, 0);
});

test("unreadable settings count as not configured", async () => {
  mail.setSavedMailSource(async () => { throw new Error("database unavailable"); });
  assert.equal(await mail.isMailConfigured(), false);
});

test("a failed send never carries the saved password", async () => {
  mail.setSavedMailSource(async () => saved);
  failWith = Object.assign(new Error("535 rejected secret-app-password"), { code: "EAUTH" });
  await assert.rejects(mail.sendLeaveLinkMail(link), (error) => error.code === "EAUTH" && !error.message.includes("secret-app-password"));
});
