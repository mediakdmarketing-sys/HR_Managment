// Local development reads server/.env only; the AI keys prepared for the live project live in
// server/.env.hrms-65efa, which only Firebase loads. So that both AI features work locally without
// copying keys between files, this reads ONLY the AI settings below from that file, into memory,
// for whatever server/.env does not set itself (a local Gemini key is used, and Groq can still come
// from that file). Nothing is written or logged but names.
//
// Because those keys are borrowed, automatic analysis of pending CVs stays OFF on that machine
// (starting a dev server must not send CVs to an AI provider by itself). HR can still analyse a CV
// from the app; set AI_AUTO_ANALYSIS=true in server/.env to turn the automatic processor on.
import { readFileSync } from "node:fs";
import dotenv from "dotenv";

export const AI_SETTING_NAMES = ["GEMINI_API_KEY", "GROQ_API_KEY", "CV_REVIEW_PROVIDER", "CV_REVIEW_GEMINI_MODEL", "GROQ_MODEL", "AI_SUMMARY_PROVIDER"];
const BORROWED = "production-file";
const filled = (value) => String(value || "").trim() !== "";

// Cloud Functions loads its own settings file; tests and production hosts use their environment.
const isHosted = (env) => Boolean(
  env.K_SERVICE || env.FUNCTION_TARGET || env.FUNCTIONS_WORKER_RUNTIME || env.FUNCTIONS_CONTROL_API || env.FUNCTIONS_EMULATOR ||
  env.NODE_ENV === "test" || env.HRMS_ISOLATED_TEST || env.NODE_ENV === "production",
);

/** Returns the NAMES of the settings taken from the file (empty when nothing was needed). */
export const loadLocalAiSettings = ({ env = process.env, file = new URL("../.env.hrms-65efa", import.meta.url), read = readFileSync } = {}) => {
  if (isHosted(env) || (filled(env.GEMINI_API_KEY) && filled(env.GROQ_API_KEY))) return [];
  let values;
  try { values = dotenv.parse(read(file)); } catch { return []; }
  const loaded = AI_SETTING_NAMES.filter((name) => !filled(env[name]) && filled(values[name]));
  // Nothing to borrow unless the file supplies a key this machine does not have.
  if (!loaded.some((name) => name.endsWith("_API_KEY"))) return [];
  for (const name of loaded) env[name] = values[name].trim();
  env.AI_SETTINGS_SOURCE = BORROWED;
  return loaded;
};

/** Whether pending CV analyses are processed without anyone asking. AI_AUTO_ANALYSIS overrides. */
export const autoAnalysisEnabled = (env = process.env) => {
  const choice = String(env.AI_AUTO_ANALYSIS || "").trim().toLowerCase();
  if (choice === "true") return true;
  if (choice === "false") return false;
  return env.AI_SETTINGS_SOURCE !== BORROWED;
};
