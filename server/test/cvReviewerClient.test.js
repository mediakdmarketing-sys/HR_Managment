// CV reviewer provider selection and the Gemini request / response handling, with a fake
// fetch only: no request leaves the machine and no real CV is used.
import assert from "node:assert/strict";
import test from "node:test";
import {
  aiChat, aiModel, cvReviewerProvider, geminiCodeFor, isAiConfigured, toGeminiRequest, verifyAiConnection, describeAiError,
} from "../utils/cvReviewerClient.js";

const KEYS = ["GEMINI_API_KEY", "GROQ_API_KEY", "CV_REVIEW_PROVIDER", "CV_REVIEW_GEMINI_MODEL", "GROQ_MODEL"];
const withEnv = async (values, run) => {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, { GROQ_RETRY_DELAY_MS: "0" }, values);
  try { return await run(); } finally {
    for (const key of KEYS) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  }
};
const FAKE_KEY = "fake-gemini-key-for-tests";
const reply = (status, body, headers = {}) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body), headers: { get: (name) => headers[String(name).toLowerCase()] ?? null } });

test("provider selection: Gemini first, Groq when only it is set, explicit choice respected", async () => {
  await withEnv({}, () => { assert.equal(cvReviewerProvider(), null); assert.equal(isAiConfigured(), false); });
  await withEnv({ GEMINI_API_KEY: FAKE_KEY }, () => { assert.equal(cvReviewerProvider(), "gemini"); assert.equal(aiModel(), "gemini-flash-latest"); });
  await withEnv({ GROQ_API_KEY: "g" }, () => assert.equal(cvReviewerProvider(), "groq"));
  await withEnv({ GEMINI_API_KEY: FAKE_KEY, GROQ_API_KEY: "g" }, () => assert.equal(cvReviewerProvider(), "gemini"));
  await withEnv({ GEMINI_API_KEY: FAKE_KEY, GROQ_API_KEY: "g", CV_REVIEW_PROVIDER: "groq" }, () => assert.equal(cvReviewerProvider(), "groq"));
  await withEnv({ GROQ_API_KEY: "g", CV_REVIEW_PROVIDER: "gemini" }, () => assert.equal(cvReviewerProvider(), null, "an explicit choice without its key is not silently switched"));
  await withEnv({ GEMINI_API_KEY: FAKE_KEY, CV_REVIEW_GEMINI_MODEL: "gemini-x" }, () => assert.equal(aiModel(), "gemini-x"));
});

test("messages become a Gemini request with a system instruction and JSON output", () => {
  const request = toGeminiRequest({ messages: [{ role: "system", content: "rules" }, { role: "user", content: "cv" }], maxTokens: 100, temperature: 0.2, json: true });
  assert.deepEqual(request.systemInstruction, { parts: [{ text: "rules" }] });
  assert.deepEqual(request.contents, [{ role: "user", parts: [{ text: "cv" }] }]);
  assert.equal(request.generationConfig.responseMimeType, "application/json");
});

test("Gemini call: key in a header (not the URL), answer text returned, thoughts skipped", async () => {
  await withEnv({ GEMINI_API_KEY: FAKE_KEY }, async () => {
    const calls = [];
    const fetchImpl = async (url, options) => {
      calls.push({ url, options });
      return reply(200, { candidates: [{ finishReason: "STOP", content: { parts: [{ thought: true, text: "thinking" }, { text: "{\"ok\":true}" }] } }] });
    };
    assert.equal(await aiChat({ messages: [{ role: "user", content: "x" }], fetchImpl }), "{\"ok\":true}");
    assert.match(calls[0].url, /\/models\/gemini-flash-latest:generateContent$/);
    assert.ok(!calls[0].url.includes(FAKE_KEY));
    assert.equal(calls[0].options.headers["x-goog-api-key"], FAKE_KEY);
  });
});

test("Gemini failures map to safe codes; temporary ones are retried up to 3 times in all; nothing echoes the key", async () => {
  await withEnv({ GEMINI_API_KEY: FAKE_KEY }, async () => {
    let attempts = 0;
    const busy = async () => { attempts += 1; return reply(503, { error: { message: `echo ${FAKE_KEY}` } }); };
    const error = await aiChat({ messages: [{ role: "user", content: "x" }], fetchImpl: busy }).catch((caught) => caught);
    assert.equal(error.code, "AI_UNAVAILABLE");
    assert.equal(attempts, 3, "QA B-9: bounded retries (3 attempts)");
    assert.ok(!error.message.includes(FAKE_KEY));

    attempts = 0;
    const badKey = async () => { attempts += 1; return reply(400, { error: { details: [{ reason: "API_KEY_INVALID" }] } }); };
    assert.equal((await aiChat({ messages: [], fetchImpl: badKey }).catch((caught) => caught)).code, "AI_AUTH_FAILED");
    assert.equal(attempts, 1, "a key error is not retried");

    const truncated = async () => reply(200, { candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "{\"partial\":" }] } }] });
    assert.equal((await aiChat({ messages: [], fetchImpl: truncated }).catch((caught) => caught)).code, "AI_INVALID_RESPONSE");
    const blocked = async () => reply(200, { promptFeedback: { blockReason: "SAFETY" }, candidates: [] });
    assert.equal((await aiChat({ messages: [], fetchImpl: blocked }).catch((caught) => caught)).code, "AI_INVALID_RESPONSE");
    const offline = async () => { throw new Error("network down"); };
    assert.equal((await aiChat({ messages: [], fetchImpl: offline }).catch((caught) => caught)).code, "AI_UNAVAILABLE");
  });
  assert.equal(geminiCodeFor(429), "AI_RATE_LIMITED");
  assert.equal(geminiCodeFor(404), "AI_BAD_REQUEST");
  assert.equal(geminiCodeFor(403), "AI_AUTH_FAILED");
});

test("not configured: no request is made", async () => {
  await withEnv({}, async () => {
    let called = false;
    const error = await aiChat({ messages: [], fetchImpl: async () => { called = true; } }).catch((caught) => caught);
    assert.equal(error.code, "AI_NOT_CONFIGURED");
    assert.equal(called, false);
  });
});

test("connection check lists models only and reports whether the model exists", async () => {
  await withEnv({ GEMINI_API_KEY: FAKE_KEY }, async () => {
    const urls = [];
    const fetchImpl = async (url) => { urls.push(url); return reply(200, { models: [{ name: "models/gemini-flash-latest" }] }); };
    assert.deepEqual(await verifyAiConnection({ fetchImpl }), { provider: "gemini", model: "gemini-flash-latest", modelAvailable: true });
    assert.ok(!urls[0].includes("generateContent"));
  });
});

test("depleted credits are reported as a billing problem, with provider and status, and not retried", async () => {
  await withEnv({ GEMINI_API_KEY: FAKE_KEY }, async () => {
    let calls = 0;
    const fetchImpl = async () => { calls += 1; return reply(402, { error: { code: 402, status: "RESOURCE_EXHAUSTED", message: `Your prepayment credits are depleted. ${FAKE_KEY}` } }); };
    const error = await aiChat({ messages: [], fetchImpl }).catch((caught) => caught);
    assert.deepEqual([error.code, error.status, error.provider], ["AI_BILLING", 402, "gemini"]);
    assert.equal(calls, 1);
    const shown = describeAiError(error);
    assert.match(shown, /no credit left \(billing\).*\(Google Gemini, HTTP 402\)$/);
    assert.ok(!shown.includes(FAKE_KEY) && !shown.includes("prepayment"), "provider text is not echoed");
  });
});

test("other statuses keep their own cause", () => {
  assert.equal(geminiCodeFor(402), "AI_BILLING");
  assert.equal(geminiCodeFor(413), "AI_TOO_LARGE");
  assert.equal(geminiCodeFor(503), "AI_UNAVAILABLE");
  assert.match(describeAiError({ code: "AI_UNAVAILABLE", provider: "gemini", status: 503 }), /not responding.*HTTP 503/);
});

test("QA B-9: a busy or rate-limited answer is retried with back-off and succeeds when the provider recovers", async () => {
  await withEnv({ GEMINI_API_KEY: FAKE_KEY }, async () => {
    const good = reply(200, { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "{\"ok\":true}" }] } }] });
    for (const first of [reply(503, {}), reply(429, {}, { "retry-after": "0.01" })]) {
      const answers = [first, reply(503, {}), good];
      let attempts = 0;
      const text = await aiChat({ messages: [{ role: "user", content: "x" }], fetchImpl: async () => { attempts += 1; return answers.shift(); } });
      assert.equal(text, "{\"ok\":true}");
      assert.equal(attempts, 3);
    }
    // A rate limit that never clears stops after 3 attempts and reports the real cause.
    let tries = 0;
    const error = await aiChat({ messages: [], fetchImpl: async () => { tries += 1; return reply(429, {}, { "retry-after": "0.01" }); } }).catch((caught) => caught);
    assert.equal(error.code, "AI_RATE_LIMITED");
    assert.equal(error.status, 429);
    assert.equal(tries, 3);
  });
});
