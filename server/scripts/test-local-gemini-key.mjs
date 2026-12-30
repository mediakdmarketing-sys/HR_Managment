// Tests the Gemini key in server/.env with a fixed one-word prompt (no CV, no HR data). Prints the
// model, HTTP status and the provider's quota information. The key is never printed.
//   Run from the project folder:   node server/scripts/test-local-gemini-key.mjs
import { readFileSync } from "node:fs";
import dotenv from "dotenv";
import { aiModel, toGeminiRequest } from "../utils/cvReviewerClient.js";
import { keyProblem } from "./set-local-gemini-key.mjs";

const base = "https://generativelanguage.googleapis.com/v1beta/models";

// Returns the exit code. The script never calls process.exit(): on Windows that, straight after a
// network call, trips a Node assertion (UV_HANDLE_CLOSING).
const run = async () => {
  const local = dotenv.parse(readFileSync(new URL("../.env", import.meta.url)));
  const key = String(local.GEMINI_API_KEY || "").trim();
  if (!key) {
    console.log("server/.env has no GEMINI_API_KEY, so nothing was tested. Run set-local-gemini-key.mjs first.");
    return 2;
  }
  // A badly formed value is not sent anywhere.
  const problem = keyProblem(key);
  if (problem) {
    console.log(`The GEMINI_API_KEY in server/.env was not sent. ${problem}`);
    console.log("Run set-local-gemini-key.mjs again.");
    return 2;
  }
  if (local.CV_REVIEW_GEMINI_MODEL) process.env.CV_REVIEW_GEMINI_MODEL = local.CV_REVIEW_GEMINI_MODEL;
  process.env.GEMINI_API_KEY = key;

  const headers = { "Content-Type": "application/json", "x-goog-api-key": key };
  const redact = (text) => String(text || "").split(key).join("<key>").replace(/(AIza|AQ\.)[\w.-]{10,}/g, "<redacted>").slice(0, 500);
  const call = async (url, options = {}) => {
    try {
      const response = await fetch(url, { ...options, headers, signal: AbortSignal.timeout(60_000) });
      return { status: response.status, body: await response.json().catch(() => ({})) };
    } catch (error) {
      return { status: 0, body: { error: { message: error.cause?.code || error.name } } };
    }
  };
  const explain = (body) => {
    const error = body.error || {};
    console.log(`   provider status: ${error.status || "-"}`);
    console.log(`   provider message: ${redact(error.message)}`);
    for (const detail of error.details || []) {
      if (detail.reason) console.log(`   reason: ${detail.reason}`);
      if (detail.retryDelay) console.log(`   retry after: ${detail.retryDelay}`);
      for (const violation of detail.violations || []) console.log(`   quota: ${violation.quotaId || violation.quotaMetric} limit ${violation.quotaValue ?? "?"}`);
    }
  };

  console.log("Key source: server/.env (value not shown)");
  const list = await call(`${base}?pageSize=1000`);
  console.log(`list models: HTTP ${list.status}`);
  if (list.status !== 200) {
    explain(list.body);
    return 1;
  }
  const models = (list.body.models || []).filter((model) => (model.supportedGenerationMethods || []).includes("generateContent")).map((model) => model.name.replace(/^models\//, ""));
  const configured = aiModel();
  console.log(`configured model: ${configured} | listed for this key: ${models.includes(configured)}`);
  console.log(`flash models this key lists: ${models.filter((name) => /flash/.test(name) && !/image|tts|audio|live/.test(name)).join(", ")}`);

  let worked = null;
  for (const model of [...new Set([configured, "gemini-flash-lite-latest"])]) {
    const result = await call(`${base}/${model}:generateContent`, {
      method: "POST",
      body: JSON.stringify(toGeminiRequest({ messages: [{ role: "user", content: "Connectivity test. Reply with {\"ok\": true}" }], maxTokens: 512, temperature: 0, json: true })),
    });
    console.log(`generate with ${model}: HTTP ${result.status}`);
    if (result.status === 200) {
      const candidate = result.body.candidates?.[0];
      const usage = result.body.usageMetadata || {};
      console.log(`   finishReason: ${candidate?.finishReason} | model served: ${result.body.modelVersion} | tokens used: ${usage.totalTokenCount}`);
      console.log(`   service tier reported: ${usage.serviceTier || "not reported"}`);
      worked = model;
      break;
    }
    explain(result.body);
  }
  console.log(worked ? `RESULT: the key works with ${worked}.` : "RESULT: the key did not produce an answer; see the errors above.");
  console.log("Remaining free-tier quota is not returned by the API; see https://aistudio.google.com/rate-limit");
  return worked ? 0 : 1;
};

process.exitCode = await run();
