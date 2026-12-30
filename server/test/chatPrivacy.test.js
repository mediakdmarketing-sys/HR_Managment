import assert from "node:assert/strict";
import { mock, test } from "node:test";

// The chat assistant must not read or send HR records unless OpenRouter is the provider AND
// OPENROUTER_ALLOW_HR_DATA is "true". The mocked Firestore fails the test if anything reads it.
let reads = 0;
mock.module("../config/firebase.js", {
  namedExports: {
    firestore: { collection: (name) => { reads += 1; return { get: async () => ({ docs: [{ id: "e1", data: () => ({ name: "SECRET-EMPLOYEE-NAME", email: "secret@example.test", status: "Active" }) }] }) }; } },
  },
});
const { ask } = await import("../services/aiService.js");

const KEYS = ["CHAT_PROVIDER", "OPENROUTER_API_KEY", "OPENROUTER_ALLOW_HR_DATA", "GEMINI_API_KEY"];
const run = async (env, fn) => {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  KEYS.forEach((key) => delete process.env[key]);
  Object.assign(process.env, env);
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, options) => {
    sent.push({ url: String(url), body: String(options?.body || "") });
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "ok" } }], candidates: [{ content: { parts: [{ text: "ok" }] } }] }) };
  };
  reads = 0;
  try { await fn(sent); } finally {
    globalThis.fetch = realFetch;
    KEYS.forEach((key) => { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; });
  }
};
const messages = [{ role: "user", text: "How many employees do we have?" }];
const user = { name: "Test HR" };

test("by default nothing from the HR database is read or sent to OpenRouter", async () => {
  await run({ OPENROUTER_API_KEY: "key" }, async (sent) => {
    await ask(messages, user);
    assert.equal(reads, 0);
    assert.equal(sent.length, 1);
    assert.match(sent[0].url, /openrouter\.ai/);
    assert.doesNotMatch(sent[0].body, /SECRET-EMPLOYEE-NAME|secret@example\.test|Current data/);
    assert.match(sent[0].body, /NO access to employee/);
  });
});

test("Gemini never gets HR records, even with the flag on", async () => {
  await run({ GEMINI_API_KEY: "g", CHAT_PROVIDER: "gemini", OPENROUTER_ALLOW_HR_DATA: "true" }, async (sent) => {
    await ask(messages, user);
    assert.equal(reads, 0);
    assert.doesNotMatch(sent[0].body, /SECRET-EMPLOYEE-NAME|Current data/);
  });
});

test("a Gemini key alone (for the CV reviewer) does not turn the chat on", async () => {
  await run({ GEMINI_API_KEY: "g" }, async (sent) => {
    await assert.rejects(() => ask(messages, user), (error) => error.statusCode === 503);
    assert.equal(sent.length, 0);
    assert.equal(reads, 0);
  });
});

test("only OpenRouter with the explicit flag reads records (the approved opt-in)", async () => {
  await run({ OPENROUTER_API_KEY: "key", OPENROUTER_ALLOW_HR_DATA: "true" }, async () => {
    await ask(messages, user).catch(() => {});
    assert.ok(reads > 0);
  });
});
