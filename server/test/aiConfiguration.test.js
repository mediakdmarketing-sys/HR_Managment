// How the two AI features get their configuration: the local loader, provider selection and
// the Groq summary step. All fetches are fakes; no key is real.
import assert from "node:assert/strict";
import test from "node:test";
import { AI_SETTING_NAMES, autoAnalysisEnabled, loadLocalAiSettings } from "../config/localAiSettings.js";
import { cvReviewerProvider } from "../utils/cvReviewerClient.js";
import { aiSummaryProvider, summariseCv } from "../utils/aiSummaryClient.js";

const GEMINI = "fake-gemini-key-0000";
const GROQ = "fake-groq-key-0000";
const FILE = `GEMINI_API_KEY=${GEMINI}\nGROQ_API_KEY=${GROQ}\nCV_REVIEW_PROVIDER=gemini\nGHL_TOKEN=must-not-load\nRECRUITMENT_CREDENTIALS_KEY=must-not-load\nSMTP_PASS=must-not-load\n`;
const read = () => Buffer.from(FILE);

test("local development borrows only the AI settings it does not set itself", () => {
  const env = {};
  const loaded = loadLocalAiSettings({ env, read });
  assert.deepEqual(loaded, ["GEMINI_API_KEY", "GROQ_API_KEY", "CV_REVIEW_PROVIDER"]);
  assert.equal(env.GEMINI_API_KEY, GEMINI);
  assert.equal(env.GROQ_API_KEY, GROQ);
  for (const name of Object.keys(env)) assert.ok([...AI_SETTING_NAMES, "AI_SETTINGS_SOURCE"].includes(name), name);
  assert.ok(!JSON.stringify(loaded).includes(GEMINI), "only names are returned");

  // A new local Gemini key is kept; Groq still comes from the file, and automatic analysis stays off.
  const own = { GEMINI_API_KEY: "mine" };
  assert.deepEqual(loadLocalAiSettings({ env: own, read }), ["GROQ_API_KEY", "CV_REVIEW_PROVIDER"]);
  assert.equal(own.GEMINI_API_KEY, "mine");
  assert.equal(own.GROQ_API_KEY, GROQ);
  assert.equal(autoAnalysisEnabled(own), false);
  const both = { GEMINI_API_KEY: "mine", GROQ_API_KEY: "mine too" };
  assert.deepEqual(loadLocalAiSettings({ env: both, read }), []);
  assert.deepEqual(both, { GEMINI_API_KEY: "mine", GROQ_API_KEY: "mine too" });
});

test("hosted runtimes, tests, a missing file and blank keys load nothing", () => {
  for (const env of [{ K_SERVICE: "api" }, { FUNCTION_TARGET: "api" }, { FUNCTIONS_EMULATOR: "true" }, { NODE_ENV: "production" }, { NODE_ENV: "test" }]) {
    assert.deepEqual(loadLocalAiSettings({ env, read }), []);
  }
  assert.deepEqual(loadLocalAiSettings({ env: {}, read: () => { throw Object.assign(new Error("no file"), { code: "ENOENT" }); } }), []);
  assert.deepEqual(loadLocalAiSettings({ env: {}, read: () => Buffer.from("GEMINI_API_KEY=\nGROQ_API_KEY=\nCV_REVIEW_PROVIDER=gemini\n") }), []);
});

test("borrowed keys never start automatic analysis unless asked; hosted keys do", () => {
  const env = {};
  loadLocalAiSettings({ env, read });
  assert.equal(autoAnalysisEnabled(env), false);
  assert.equal(autoAnalysisEnabled({ ...env, AI_AUTO_ANALYSIS: "true" }), true);
  assert.equal(autoAnalysisEnabled({ GEMINI_API_KEY: "x" }), true);
  assert.equal(autoAnalysisEnabled({ AI_AUTO_ANALYSIS: "false" }), false);
});

const NAMES = ["GEMINI_API_KEY", "GROQ_API_KEY", "CV_REVIEW_PROVIDER", "AI_SUMMARY_PROVIDER", "GROQ_RETRY_DELAY_MS"];
const withEnv = async (values, fn) => {
  const saved = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
  NAMES.forEach((name) => delete process.env[name]);
  Object.assign(process.env, { GROQ_RETRY_DELAY_MS: "0" }, values);
  try { return await fn(); } finally {
    NAMES.forEach((name) => { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; });
  }
};

test("one provider serves both AI features unless Groq summaries are asked for; missing keys are handled", async () => {
  const pick = () => [cvReviewerProvider(), aiSummaryProvider()];
  await withEnv({}, () => assert.deepEqual(pick(), [null, null]));
  await withEnv({ GEMINI_API_KEY: GEMINI }, () => assert.deepEqual(pick(), ["gemini", "gemini"]));
  await withEnv({ GROQ_API_KEY: GROQ }, () => assert.deepEqual(pick(), ["groq", "groq"]));
  await withEnv({ GEMINI_API_KEY: GEMINI, GROQ_API_KEY: GROQ, CV_REVIEW_PROVIDER: "gemini" }, () => assert.deepEqual(pick(), ["gemini", "gemini"]));
  await withEnv({ GEMINI_API_KEY: GEMINI, GROQ_API_KEY: GROQ, CV_REVIEW_PROVIDER: "groq" }, () => assert.deepEqual(pick(), ["groq", "groq"]));
  await withEnv({ GEMINI_API_KEY: GEMINI, GROQ_API_KEY: GROQ, AI_SUMMARY_PROVIDER: "groq" }, () => assert.deepEqual(pick(), ["gemini", "groq"]));
  await withEnv({ GEMINI_API_KEY: GEMINI, GROQ_API_KEY: GROQ, AI_SUMMARY_PROVIDER: "reviewer" }, () => assert.deepEqual(pick(), ["gemini", "gemini"]));
});

const input = { reviewerSummary: "Reviewer summary.", resumeText: "Skills: React", jobTitle: "Developer" };
const reply = (status, content) => async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });

test("the Groq summary is used when it works and the reviewer's is kept, and labelled, when it does not", async () => {
  await withEnv({ GEMINI_API_KEY: GEMINI, GROQ_API_KEY: GROQ, AI_SUMMARY_PROVIDER: "groq" }, async () => {
    const calls = [];
    const ok = await summariseCv({ ...input, fetchImpl: async (url, options) => { calls.push({ url: String(url), options }); return reply(200, JSON.stringify({ overallSummary: " Groq summary. " }))(); } });
    assert.deepEqual([ok.overallSummary, ok.summaryProvider, ok.summaryNote], ["Groq summary.", "groq", null]);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /api\.groq\.com/);
    assert.equal(calls[0].options.headers.Authorization, `Bearer ${GROQ}`);
    assert.ok(!calls[0].options.body.includes(GEMINI));
    for (const fetchImpl of [reply(401, ""), reply(500, ""), reply(200, "not json"), reply(200, "{}")]) {
      const kept = await summariseCv({ ...input, fetchImpl });
      assert.deepEqual([kept.overallSummary, kept.summaryProvider], ["Reviewer summary.", "gemini"]);
      assert.match(kept.summaryNote, /Groq summary was not available/);
      assert.ok(!kept.summaryNote.includes("fake-"));
      assert.ok(!JSON.stringify(kept).includes(GROQ));
    }
  });
});

test("without a Groq key nothing is sent to Groq", async () => {
  // With one provider the summary is its own request to that provider, never to Groq.
  await withEnv({ GEMINI_API_KEY: GEMINI, GROQ_API_KEY: GROQ }, async () => {
    const calls = [];
    const answer = (text) => async (url, options) => { calls.push({ url: String(url), body: options.body }); return new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] }), { status: 200 }); };
    const ok = await summariseCv({ ...input, fetchImpl: answer(JSON.stringify({ overallSummary: "Separate summary." })) });
    assert.deepEqual([ok.overallSummary, ok.summaryProvider, ok.summaryNote], ["Separate summary.", "gemini", null]);
    assert.match(calls[0].url, /generativelanguage\.googleapis\.com/);
    assert.match(calls[0].body, /Never add a level or quality/);
    for (const fetchImpl of [answer("not json"), async () => new Response("{}", { status: 401 })]) {
      const kept = await summariseCv({ ...input, fetchImpl });
      assert.deepEqual([kept.overallSummary, kept.summaryProvider], ["Reviewer summary.", "gemini"]);
      assert.match(kept.summaryNote, /Google Gemini summary was not available/);
    }
    assert.ok(calls.every((call) => !call.url.includes("groq")));
  });
});
