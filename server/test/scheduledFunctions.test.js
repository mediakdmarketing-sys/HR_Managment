// The Cloud Scheduler jobs run in the cloud, and never from the local Functions emulator unless
// background jobs are switched on there.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

const ran = [];
const record = (name) => async () => { ran.push(name); };
const stub = (path, exports) => mock.module(new URL(path, import.meta.url).href, { namedExports: exports });
stub("../index.js", { app: () => {}, initializeDatabase: async () => {} });
stub("../services/recruitmentEmailService.js", {
  loadSavedMailConfig: record("mail settings"),
  processEmailOutbox: record("outbox"),
  processPendingRecruitmentEvents: record("events"),
});
stub("../services/emailRoutingService.js", { syncAllMailboxes: record("mail") });
stub("../services/recruitmentAIService.js", { processPendingAIAnalysis: record("ai") });
stub("../services/recruitmentCampaignService.js", { resumeCampaigns: record("campaigns") });
stub("../services/recruitmentReminderService.js", { processDueReminders: record("reminders") });
stub("../services/providerStatusService.js", { runConfiguredProviderChecks: record("checks") });
stub("../services/interviewScheduling.js", { runInterviewAutomation: record("interviews") });

for (const name of ["K_SERVICE", "FUNCTION_TARGET", "RENDER", "NODE_ENV", "ENABLE_BACKGROUND_JOBS", "FUNCTIONS_EMULATOR", "GEMINI_API_KEY", "GROQ_API_KEY"]) delete process.env[name];
const functions = await import("../functions.js");
const runAll = async () => { for (const job of [functions.backgroundSweep, functions.backgroundMail, functions.backgroundMaintenance]) await job.run({}); };

beforeEach(() => {
  ran.length = 0;
  delete process.env.ENABLE_BACKGROUND_JOBS;
  delete process.env.FUNCTIONS_EMULATOR;
  process.env.K_SERVICE = "backgroundsweep";
});

test("scheduled functions do their work in the cloud", async () => {
  await runAll();
  for (const name of ["mail settings", "campaigns", "events", "outbox", "reminders", "interviews", "mail"]) assert.ok(ran.includes(name), name);
  assert.ok(ran.indexOf("mail settings") < ran.indexOf("campaigns"), "the sweep loads the saved mailbox before sending");
});

test("in the local Functions emulator they do nothing", async () => {
  process.env.FUNCTIONS_EMULATOR = "true";
  await runAll();
  assert.deepEqual(ran, []);
});
