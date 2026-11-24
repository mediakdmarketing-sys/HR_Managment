// HR chat assistant provider: OpenRouter / Gemini selection, free-model guard, data
// authorisation, fallback and safe errors. Fake fetch only; nothing leaves the machine.
import assert from "node:assert/strict";
import test from "node:test";
import { askChatModel, chatMaySendHrData, chatModels, chatProvider } from "../utils/chatProvider.js";
import { cvReviewerProvider } from "../utils/cvReviewerClient.js";

const KEYS = ["CHAT_PROVIDER", "OPENROUTER_API_KEY", "OPENROUTER_MODEL", "OPENROUTER_FALLBACK_MODEL", "OPENROUTER_ALLOW_PAID", "OPENROUTER_ALLOW_HR_DATA", "GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_FALLBACK_MODEL", "GROQ_API_KEY", "CV_REVIEW_PROVIDER"];
const withEnv = async (values, run) => {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, values);
  const log = console.error;
  console.error = () => {};
  try { return await run(); } finally {
    console.error = log;
    for (const key of KEYS) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  }
};
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
const question = { system: "rules", messages: [{ role: "user", text: "hi" }] };

test("the chat assistant and the CV reviewer are configured independently", async () => {
  await withEnv({ OPENROUTER_API_KEY: "or" }, () => { assert.equal(chatProvider(), "openrouter"); assert.equal(cvReviewerProvider(), null); });
  await withEnv({ OPENROUTER_API_KEY: "or", GEMINI_API_KEY: "g" }, () => { assert.equal(chatProvider(), "openrouter"); assert.equal(cvReviewerProvider(), "gemini"); });
  // The CV reviewer's Gemini key alone never turns the chat on; Gemini chat must be chosen explicitly.
  await withEnv({ GEMINI_API_KEY: "g" }, () => assert.equal(chatProvider(), null));
  await withEnv({ GEMINI_API_KEY: "g", CHAT_PROVIDER: "gemini" }, () => assert.equal(chatProvider(), "gemini"));
  await withEnv({ GEMINI_API_KEY: "g", CHAT_PROVIDER: "openrouter" }, () => assert.equal(chatProvider(), null));
});

test("only free models unless paid use is allowed; no fallback unless configured", async () => {
  await withEnv({ OPENROUTER_API_KEY: "or" }, () => assert.deepEqual(chatModels().map((m) => m.name), ["google/gemma-4-31b-it:free"]));
  await withEnv({ OPENROUTER_API_KEY: "or", OPENROUTER_MODEL: "vendor/paid" }, async () => {
    assert.deepEqual(chatModels(), []);
    let called = false;
    const error = await askChatModel(question, { fetchImpl: async () => { called = true; } }).catch((caught) => caught);
    assert.equal(error.statusCode, 503);
    assert.equal(called, false);
  });
  await withEnv({ OPENROUTER_API_KEY: "or", OPENROUTER_MODEL: "vendor/paid", OPENROUTER_ALLOW_PAID: "true" }, () => assert.deepEqual(chatModels().map((m) => m.name), ["vendor/paid"]));
});

test("HR records need explicit approval for OpenRouter", async () => {
  await withEnv({ OPENROUTER_API_KEY: "or" }, () => assert.equal(chatMaySendHrData(), false));
  await withEnv({ OPENROUTER_API_KEY: "or", OPENROUTER_ALLOW_HR_DATA: "true" }, () => assert.equal(chatMaySendHrData(), true));
  // Gemini never receives HR records, even when the flag is on.
  await withEnv({ GEMINI_API_KEY: "g", CHAT_PROVIDER: "gemini", OPENROUTER_ALLOW_HR_DATA: "true" }, () => assert.equal(chatMaySendHrData(), false));
  await withEnv({ OPENROUTER_API_KEY: "or", OPENROUTER_ALLOW_HR_DATA: "yes" }, () => assert.equal(chatMaySendHrData(), false));
});

test("answers, falls back to the configured second model, and reports safe errors", async () => {
  await withEnv({ OPENROUTER_API_KEY: "secret-or-key", OPENROUTER_FALLBACK_MODEL: "vendor/second:free" }, async () => {
    const models = [];
    const fetchImpl = async (url, options) => {
      const body = JSON.parse(options.body);
      models.push(body.model);
      assert.equal(options.headers.Authorization, "Bearer secret-or-key");
      assert.equal(body.messages[0].role, "system");
      return models.length === 1 ? reply(429, {}) : reply(200, { choices: [{ message: { content: "hello" } }] });
    };
    assert.equal(await askChatModel(question, { fetchImpl }), "hello");
    assert.deepEqual(models, ["google/gemma-4-31b-it:free", "vendor/second:free"]);

    const inBody = async () => reply(200, { error: { code: 429, message: "secret-or-key" } });
    const limited = await askChatModel(question, { fetchImpl: inBody }).catch((caught) => caught);
    assert.equal(limited.statusCode, 429);
    assert.ok(!limited.message.includes("secret-or-key"));
    const offline = await askChatModel(question, { fetchImpl: async () => { throw new Error("secret-or-key refused"); } }).catch((caught) => caught);
    assert.equal(offline.statusCode, 502);
    assert.ok(!offline.message.includes("secret-or-key"));
  });
});
