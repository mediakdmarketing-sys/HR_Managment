// Which timers a long-running server starts. Kept apart from index.js so the rule that a
// development machine starts none of them can be tested without starting a server.
import { autoAnalysisEnabled } from "../config/localAiSettings.js";
import { backgroundJobsAllowed, realMessagingAllowed } from "./runtimeEnvironment.js";

const MINUTE = 60 * 1000;

/**
 * `jobs`: analyseCvs, sweep, interviewAutomation, checkProviders (each handles its own
 * errors). Returns the names of the jobs that were scheduled.
 */
export const scheduleBackgroundJobs = ({ jobs, env = process.env, every = setInterval, after = setTimeout, log = console.log }) => {
  const started = [];
  const schedule = (name, interval, firstAfter) => {
    if (firstAfter !== undefined) after(jobs[name], firstAfter);
    every(jobs[name], interval);
    started.push(name);
  };

  if (!realMessagingAllowed(env)) log("[Safety] Development machine: no email or WhatsApp message will be sent (ALLOW_REAL_MESSAGES=true overrides).");

  const hasAiKey = Boolean(env.GEMINI_API_KEY || env.GROQ_API_KEY);
  if (hasAiKey && !autoAnalysisEnabled(env)) {
    log("[AI] Keys are configured; automatic analysis of pending CVs is OFF on this machine (AI_AUTO_ANALYSIS=true turns it on). HR can analyse a CV from the app.");
  }
  if (env.NODE_ENV === "test") return started;

  // Analysis sends CVs to the AI provider, so a development machine needs an explicit switch.
  if (hasAiKey && autoAnalysisEnabled(env) && (backgroundJobsAllowed(env) || env.AI_AUTO_ANALYSIS === "true")) {
    schedule("analyseCvs", 5 * MINUTE, 10_000);
  }

  if (!backgroundJobsAllowed(env)) {
    log("[Safety] Background jobs are off on this development machine (ENABLE_BACKGROUND_JOBS=true turns them on).");
    // INTERVIEW_AUTOMATION=true still runs interview scheduling alone, with simulated invitations.
    if (env.INTERVIEW_AUTOMATION === "true") schedule("interviewAutomation", MINUTE);
    return started;
  }

  schedule("sweep", MINUTE, 15_000);
  schedule("checkProviders", 6 * 60 * MINUTE, 20_000);
  return started;
};
