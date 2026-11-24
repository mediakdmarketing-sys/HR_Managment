// The one place recruitment talks to the configured AI provider (Groq's OpenAI-compatible
// chat API). Errors carry a code and a message that is safe to show HR; provider response
// bodies, API keys and resume text are never put into error messages or logs.
export const DEFAULT_GROQ_MODEL = "llama-3.3-70b-versatile";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const TIMEOUT_MS = 60_000;

export const AI_MESSAGES = {
  AI_NOT_CONFIGURED: "AI summaries are not available: no AI provider key is configured on the server (GROQ_API_KEY).",
  AI_AUTH_FAILED: "The AI provider rejected the configured API key. Check GROQ_API_KEY on the server.",
  AI_RATE_LIMITED: "The AI provider's usage limit was reached. Try again in a few minutes.",
  AI_UNAVAILABLE: "The AI provider is not responding right now. Try again later.",
  AI_BILLING: "The AI provider refused the request because its account has no credit left (billing). Add credit or fix billing for that provider, then retry.",
  AI_TIMEOUT: "The AI provider did not answer in time. Try again later.",
  AI_TOO_LARGE: "The CV and job list are too large for this AI provider's limit.",
  AI_BAD_REQUEST: "The AI provider could not process this request (for example, the configured model may not exist).",
  AI_INVALID_RESPONSE: "The AI provider returned a response that could not be read as an analysis. No summary was saved.",
};

export const aiError = (code) => Object.assign(new Error(AI_MESSAGES[code] || AI_MESSAGES.AI_UNAVAILABLE), { code });

export const isAiConfigured = () => Boolean(String(process.env.GROQ_API_KEY || "").trim());
export const aiModel = () => String(process.env.GROQ_MODEL || "").trim() || DEFAULT_GROQ_MODEL;

const codeForStatus = (status) => {
  if (status === 401 || status === 403) return "AI_AUTH_FAILED";
  if (status === 402) return "AI_BILLING";
  if (status === 429) return "AI_RATE_LIMITED";
  if (status === 413) return "AI_TOO_LARGE";
  if (status === 400 || status === 404 || status === 422) return "AI_BAD_REQUEST";
  return "AI_UNAVAILABLE";
};

// Temporary failures (rate limit, provider down, network) are tried once more after a pause
// (GROQ_RETRY_DELAY_MS, default 2000). Key, request and response errors are never retried.
const RETRYABLE = new Set(["AI_RATE_LIMITED", "AI_UNAVAILABLE"]);
const retryDelayMs = () => {
  const value = Number(process.env.GROQ_RETRY_DELAY_MS);
  return Number.isFinite(value) && value >= 0 ? Math.min(value, 30_000) : 2000;
};

// Returns the assistant message text. `json: true` asks the provider for a JSON object.
export const groqChat = async (options) => {
  try {
    return await groqChatOnce(options);
  } catch (error) {
    if (!RETRYABLE.has(error.code)) throw error;
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs()));
    return groqChatOnce(options);
  }
};

// Read-only check that the key works: lists the account's models (no tokens are used).
export const verifyGroqConnection = async ({ fetchImpl = globalThis.fetch } = {}) => {
  if (!isAiConfigured()) throw aiError("AI_NOT_CONFIGURED");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let response;
  try {
    response = await fetchImpl("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY.trim()}` }, signal: controller.signal,
    });
  } catch {
    throw aiError("AI_UNAVAILABLE");
  } finally { clearTimeout(timer); }
  if (!response.ok) {
    await response.text().catch(() => "");
    throw aiError(codeForStatus(response.status));
  }
  const payload = await response.json().catch(() => ({}));
  const models = Array.isArray(payload?.data) ? payload.data.map((model) => model?.id).filter(Boolean) : [];
  return { model: aiModel(), modelAvailable: models.length ? models.includes(aiModel()) : null };
};

const groqChatOnce = async ({ messages, maxTokens = 4000, temperature = 0.2, json = true, fetchImpl = globalThis.fetch }) => {
  if (!isAiConfigured()) throw aiError("AI_NOT_CONFIGURED");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetchImpl(GROQ_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY.trim()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: aiModel(),
        temperature,
        max_tokens: maxTokens,
        messages,
        ...(json ? { response_format: { type: "json_object" } } : {}),
      }),
      signal: controller.signal,
    });
  } catch {
    throw aiError(controller.signal.aborted ? "AI_TIMEOUT" : "AI_UNAVAILABLE");
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    // Read and discard the body: it can echo request details.
    await response.text().catch(() => "");
    throw Object.assign(aiError(codeForStatus(response.status)), { status: response.status });
  }
  let payload;
  try { payload = await response.json(); } catch { throw aiError("AI_INVALID_RESPONSE"); }
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw aiError("AI_INVALID_RESPONSE");
  return content;
};
