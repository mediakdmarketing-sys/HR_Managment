import { onRequest } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { app, initializeDatabase } from "./index.js";
import { autoAnalysisEnabled } from "./config/localAiSettings.js";
import { backgroundJobsAllowed } from "./utils/runtimeEnvironment.js";
import {
  loadSavedMailConfig,
  processEmailOutbox,
  processPendingRecruitmentEvents,
} from "./services/recruitmentEmailService.js";
import { syncAllMailboxes } from "./services/emailRoutingService.js";
import { processPendingAIAnalysis } from "./services/recruitmentAIService.js";
import { resumeCampaigns } from "./services/recruitmentCampaignService.js";
import { processDueReminders } from "./services/recruitmentReminderService.js";
import { runConfiguredProviderChecks } from "./services/providerStatusService.js";
import { runInterviewAutomation } from "./services/interviewScheduling.js";

// Started on the first request, not when the file loads: Firebase loads this file at deploy time to
// find the functions, and that must not touch the database. A failed start is retried next time.
let starting = null;
const ready = () => {
  starting ??= initializeDatabase().catch((error) => { starting = null; throw error; });
  return starting;
};
const region = "us-central1";

// The API. The web app calls it on the same address (/api, through Firebase Hosting), so no
// cross-origin access is opened up here; the app's own CORS list still applies.
// RUNTIME_SERVICE_ACCOUNT runs the functions as a least-privilege account
// (scripts/runtimeServiceAccount.sh). Unset, they run as the project's default account.
const identity = process.env.RUNTIME_SERVICE_ACCOUNT ? { serviceAccount: process.env.RUNTIME_SERVICE_ACCOUNT } : {};

export const api = onRequest({ region, ...identity, memory: "1GiB", timeoutSeconds: 300, maxInstances: 10 }, async (request, response) => {
  await ready();
  return app(request, response);
});

// Background work. A serverless instance is not kept running between requests, so the timers
// the server uses on a normal host are scheduled functions here. Nothing is sent by these
// unless the feature is configured and enabled in the app.
const job = (name, fn) => async () => {
  // Never from the local Functions emulator, unless ENABLE_BACKGROUND_JOBS=true.
  if (!backgroundJobsAllowed()) return;
  await ready();
  try {
    await fn();
  } catch (error) {
    console.error(`[${name}] failed:`, error.code || error.message);
  }
};
const scheduled = { region, ...identity, memory: "512MiB", timeoutSeconds: 300, retryCount: 0, maxInstances: 1 };

export const backgroundSweep = onSchedule({ ...scheduled, schedule: "every 1 minutes" }, job("sweep", async () => {
  // This function has its own memory: load the saved mailbox and the chosen sending account.
  await loadSavedMailConfig();
  await processEmailOutbox();
  await resumeCampaigns();
  await processPendingRecruitmentEvents();
  await processDueReminders();
  await runInterviewAutomation();
}));

export const backgroundMail = onSchedule({ ...scheduled, schedule: "every 2 minutes" }, job("mail", async () => {
  await loadSavedMailConfig();
  await syncAllMailboxes();
}));

export const backgroundMaintenance = onSchedule({ ...scheduled, schedule: "every 5 minutes" }, job("maintenance", async () => {
  if (autoAnalysisEnabled() && (process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY)) await processPendingAIAnalysis();
  // Read-only provider checks about every 6 hours (72 five-minute slots).
  if (Math.floor(Date.now() / 300000) % 72 === 0) await runConfiguredProviderChecks();
}));
