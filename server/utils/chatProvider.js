// The AI provider for the HR chat assistant, independent of the recruitment CV reviewer
// (utils/cvReviewerClient.js): its own key, model, timeouts and errors.
//
//   OPENROUTER_API_KEY         OpenRouter key (server only)
//   OPENROUTER_MODEL           default google/gemma-4-31b-it:free
//   OPENROUTER_FALLBACK_MODEL  optional second model; no fallback unless this is set
//   OPENROUTER_ALLOW_PAID      "true" to allow models that are not ":free" (they cost money)
//   OPENROUTER_ALLOW_HR_DATA   "true" to send HR records to OpenRouter (needs management approval)
//   CHAT_PROVIDER              unset or "openrouter": OpenRouter when its key is set. "gemini" must be
//                              chosen explicitly (the CV reviewer's Gemini key is never used for chat
//                              by accident). HR records are NEVER sent to Gemini, whatever is set.
export const DEFAULT_OPENROUTER_MODEL = "google/gemma-4-31b-it:free";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models";

const env = (name) => String(process.env[name] || "").trim();

/** "openrouter" | "gemini" | null */
export const chatProvider = () => {
  const requested = env("CHAT_PROVIDER").toLowerCase();
  if (requested === "openrouter") return env("OPENROUTER_API_KEY") ? "openrouter" : null;
  if (requested === "gemini") return env("GEMINI_API_KEY") ? "gemini" : null;
  if (requested && requested !== "openrouter") return null;
  return env("OPENROUTER_API_KEY") ? "openrouter" : null;
};

export const isChatConfigured = () => chatProvider() !== null;
// HR records can leave the server only for OpenRouter and only when OPENROUTER_ALLOW_HR_DATA is
// exactly "true" (management approval). Gemini, or any other provider, never receives them.
export const chatMaySendHrData = () => chatProvider() === "openrouter" && env("OPENROUTER_ALLOW_HR_DATA").toLowerCase() === "true";

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const blank = () => httpError(502, "The AI assistant returned an empty answer. Please try again.");

export const chatModels = () => {
  if (chatProvider() === "gemini") {
    return [
      { name: env("GEMINI_MODEL") || "gemini-3.5-flash", timeout: 30_000 },
      { name: env("GEMINI_FALLBACK_MODEL") || "gemini-flash-lite-latest", timeout: 25_000 },
    ];
  }
  const allowPaid = env("OPENROUTER_ALLOW_PAID").toLowerCase() === "true";
  return [
    { name: env("OPENROUTER_MODEL") || DEFAULT_OPENROUTER_MODEL, timeout: 30_000 },
    { name: env("OPENROUTER_FALLBACK_MODEL"), timeout: 25_000 },
  ].filter((model) => model.name && (allowPaid || model.name.endsWith(":free")));
};

const failure = (status, keyName) => {
  if (status === 429) return httpError(429, "The AI assistant has reached its usage limit. Please try again in a minute.");
  if ([400, 401, 403, 404].includes(status)) return httpError(502, `The AI assistant is not set up correctly (check ${keyName} and the chat model).`);
  if (status === 402) return httpError(502, "The AI provider asked for payment. Check the chat model and the account's credit.");
  return httpError(502, "The AI assistant is unavailable right now. Please try again.");
};

const callOpenRouter = async (model, { system, messages }, fetchImpl) => {
  const response = await fetchImpl(OPENROUTER_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env("OPENROUTER_API_KEY")}` },
    body: JSON.stringify({
      model: model.name,
      temperature: 0.2,
      max_tokens: 2048,
      messages: [{ role: "system", content: system }, ...messages.map((message) => ({ role: message.role, content: message.text }))],
    }),
    signal: AbortSignal.timeout(model.timeout),
  });
  const body = await response.json().catch(() => ({}));
  // Only the status is logged: provider messages can quote the request.
  // OpenRouter can also report a provider error inside a 200 response.
  const status = response.ok ? Number(body?.error?.code) || null : response.status;
  if (status) {
    console.error(`[Chat] OpenRouter ${model.name} failed with status ${status}`);
    throw failure(status, "OPENROUTER_API_KEY");
  }
  const text = String(body.choices?.[0]?.message?.content || "").trim();
  if (!text) throw blank();
  return text;
};

const callGemini = async (model, { system, messages }, fetchImpl) => {
  const response = await fetchImpl(`${GEMINI_URL}/${model.name}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env("GEMINI_API_KEY") },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((message) => ({ role: message.role === "assistant" ? "model" : "user", parts: [{ text: message.text }] })),
      generationConfig: { temperature: 0.2, maxOutputTokens: 4096 },
    }),
    signal: AbortSignal.timeout(model.timeout),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error(`[Chat] Gemini ${model.name} failed with status ${response.status}`);
    throw failure(response.status, "GEMINI_API_KEY");
  }
  const candidate = body.candidates?.[0];
  const text = candidate?.content?.parts?.map((part) => (part.thought ? "" : part.text || "")).join("").trim();
  if (text) return text;
  if (candidate?.finishReason === "SAFETY" || body.promptFeedback?.blockReason) return "I can't help with that request.";
  throw blank();
};

/** Asks the configured models in order. messages: [{ role: "user"|"assistant", text }]. */
export const askChatModel = async ({ system, messages }, { fetchImpl = globalThis.fetch } = {}) => {
  const provider = chatProvider();
  if (!provider) throw httpError(503, "The AI assistant is not set up yet (OPENROUTER_API_KEY is missing).");
  const models = chatModels();
  if (!models.length) throw httpError(503, "No free chat model is configured. Set OPENROUTER_MODEL to a \":free\" model, or allow paid models.");
  const call = provider === "openrouter" ? callOpenRouter : callGemini;
  let lastError;
  for (const model of models) {
    try {
      return await call(model, { system, messages }, fetchImpl);
    } catch (error) {
      if (error.name === "TimeoutError") lastError = httpError(504, "The AI assistant took too long to answer. Please try again.");
      else lastError = error.statusCode ? error : httpError(502, "The AI assistant is unavailable right now. Please try again.");
    }
  }
  throw lastError;
};
