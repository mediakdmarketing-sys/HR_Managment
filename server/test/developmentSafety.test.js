// A development machine sends nothing to real people and runs no background automation unless
// that is switched on. All transports here are fakes that record whether they were reached.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "development";
const SWITCHES = ["ALLOW_REAL_MESSAGES", "ENABLE_BACKGROUND_JOBS", "INTERVIEW_AUTOMATION", "AI_AUTO_ANALYSIS", "RENDER", "K_SERVICE", "FUNCTION_TARGET", "FUNCTIONS_EMULATOR", "AI_SETTINGS_SOURCE"];
for (const name of SWITCHES) delete process.env[name];
Object.assign(process.env, { SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "465", SMTP_USER: "nobody@example.test", SMTP_PASS: "not-a-real-password" });
Object.assign(process.env, { WHATSAPP_ACCESS_TOKEN: "fake-token", WHATSAPP_PHONE_NUMBER_ID: "1", WHATSAPP_REMINDER_TEMPLATE: "fake" });

const smtp = { transports: 0, sent: 0 };
mock.module("nodemailer", { defaultExport: { createTransport: () => { smtp.transports += 1; return { sendMail: async () => { smtp.sent += 1; return {}; }, close() {} }; } } });
const network = [];
globalThis.fetch = async (url) => { network.push(String(url)); return { ok: true, json: async () => ({ contact: { id: "c1" }, messageId: "m1", messages: [{ id: "w1" }] }) }; };

const runtime = await import("../utils/runtimeEnvironment.js");
const { sendRecruitmentMail, sendPasswordResetMail } = await import("../services/mailService.js");
const { sendWhatsappTemplate, REMINDER_TEMPLATE_PARAMETERS } = await import("../utils/whatsappProvider.js");
const { scheduleBackgroundJobs } = await import("../utils/backgroundSchedule.js");

const realSmtp = { host: "smtp.gmail.com", port: 465, secure: true, user: "nobody@example.test", password: "not-a-real-password" };
const email = () => sendRecruitmentMail({ to: "candidate@example.test", subject: "s", text: "t", smtp: realSmtp });
const whatsapp = () => sendWhatsappTemplate({ phone: "+94771234567", parameters: REMINDER_TEMPLATE_PARAMETERS.map(() => "x") });
const reset = () => sendPasswordResetMail({ to: "hr@example.test", name: "H", link: "http://localhost/x" });

beforeEach(() => {
  for (const name of SWITCHES) delete process.env[name];
  process.env.NODE_ENV = "development";
  Object.assign(smtp, { transports: 0, sent: 0 });
  network.length = 0;
});

test("only a hosted server counts as live", () => {
  const { isLiveRuntime } = runtime;
  for (const env of [{ NODE_ENV: "production" }, { K_SERVICE: "api" }, { FUNCTION_TARGET: "api" }, { RENDER: "true" }]) assert.equal(isLiveRuntime(env), true, JSON.stringify(env));
  for (const env of [{}, { NODE_ENV: "development" }, { NODE_ENV: "test" }, { RENDER: "false" }, { K_SERVICE: "api", FUNCTIONS_EMULATOR: "true" }]) assert.equal(isLiveRuntime(env), false, JSON.stringify(env));
});

test("only this computer and reserved test names count as test mail servers", () => {
  for (const host of ["localhost", "127.0.0.1", "::1", "smtp.example.test", "mail.invalid", "smtp.example.com", "LOCALHOST."]) assert.equal(runtime.isLocalTestHost(host), true, host);
  for (const host of ["smtp.gmail.com", "localhost.attacker.com", "example.com.attacker.io", "mytest", "notexample.com", "10.0.0.5", ""]) assert.equal(runtime.isLocalTestHost(host), false, host);
});

test("by default no email or WhatsApp leaves a development machine", async () => {
  await assert.rejects(email, { code: "OUTBOUND_BLOCKED" });
  await assert.rejects(reset, { code: "OUTBOUND_BLOCKED" });
  await assert.rejects(whatsapp, { code: "MESSAGING_BLOCKED" });
  assert.deepEqual(smtp, { transports: 0, sent: 0 });
  assert.deepEqual(network, []);
});

test("the blocked reason is safe to store and says how to switch sending on", async () => {
  await assert.rejects(email, (error) => error.failure.category === "blocked" && /ALLOW_REAL_MESSAGES/.test(error.failure.reason) && !/not-a-real-password|gmail/.test(error.failure.reason));
});

for (const [label, settings] of [["ALLOW_REAL_MESSAGES=true", { ALLOW_REAL_MESSAGES: "true" }], ["the hosted server (Render)", { RENDER: "true" }], ["the hosted server (NODE_ENV=production)", { NODE_ENV: "production" }]]) {
  test(`sending works with ${label}`, async () => {
    Object.assign(process.env, settings);
    await email();
    await reset();
    await whatsapp();
    assert.equal(smtp.sent, 2);
    assert.equal(network.length, 1);
  });
}

const schedule = (env) => {
  const lines = [];
  const timers = [];
  const names = ["analyseCvs", "sweep", "interviewAutomation", "checkProviders"];
  const jobs = Object.fromEntries(names.map((name) => [name, () => {}]));
  const add = (job) => timers.push(job);
  const started = scheduleBackgroundJobs({ jobs, env, every: add, after: add, log: (line) => lines.push(line) });
  return { started, timers: timers.length, lines };
};

test("a development machine schedules no background job", () => {
  for (const env of [{ NODE_ENV: "development" }, {}, { GEMINI_API_KEY: "fake" }, { NODE_ENV: "test", ENABLE_BACKGROUND_JOBS: "true" }]) {
    const result = schedule(env);
    assert.deepEqual(result.started, [], JSON.stringify(env));
    assert.equal(result.timers, 0);
  }
  assert.match(schedule({}).lines.join("\n"), /ENABLE_BACKGROUND_JOBS=true/);
});

test("background jobs run on the hosted server or when switched on; single features need their own switch", () => {
  const all = ["sweep", "checkProviders"];
  assert.deepEqual(schedule({ RENDER: "true", NODE_ENV: "production" }).started, all);
  assert.deepEqual(schedule({ ENABLE_BACKGROUND_JOBS: "true" }).started, all);
  assert.deepEqual(schedule({ INTERVIEW_AUTOMATION: "true" }).started, ["interviewAutomation"]);
  assert.deepEqual(schedule({ AI_AUTO_ANALYSIS: "true", GROQ_API_KEY: "fake" }).started, ["analyseCvs"]);
  assert.deepEqual(schedule({ NODE_ENV: "production", GROQ_API_KEY: "fake" }).started, ["analyseCvs", ...all]);
});
