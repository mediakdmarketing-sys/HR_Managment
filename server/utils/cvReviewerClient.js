// The AI provider for the recruitment CV reviewer, kept separate from the HR chat assistant
// (services/aiService.js). Google Gemini is the primary provider; Groq (utils/groqClient.js)
// remains available for installations that already use it.
//
//   GEMINI_API_KEY        Gemini key (server only; never sent to the browser)
//   CV_REVIEW_GEMINI_MODEL Gemini model id (default gemini-flash-latest)
//   GROQ_API_KEY / GROQ_MODEL  optional Groq configuration
//   CV_REVIEW_PROVIDER    "gemini" or "groq" to choose explicitly; by default Gemini is used
//                         when its key is set, otherwise Groq when its key is set.
//
// No fallback between providers: one CV is sent to one provider per analysis, so HR always
// knows where it went. Errors carry a code and a fixed message that is safe to show; provider
// response bodies, API keys and CV text never appear in errors or logs.
import { groqChat, isAiConfigured as isGroqConfigured, aiModel as groqModel, verifyGroqConnection } from "./groqClient.js";

export const DEFAULT_GEMINI_CV_MODEL = "gemini-flash-latest";
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models";
const TIMEOUT_MS = 60_000;

const geminiKey = () => String(process.env.GEMINI_API_KEY || "").trim();
const isGeminiConfigured = () => Boolean(geminiKey());

/** "gemini" | "groq" | null (nothing configured). */
export const cvReviewerProvider = () => {
  const requested = String(process.env.CV_REVIEW_PROVIDER || "").trim().toLowerCase();
  if (requested === "gemini") return isGeminiConfigured() ? "gemini" : null;
  if (requested === "groq") return isGroqConfigured() ? "groq" : null;
  if (isGeminiConfigured()) return "gemini";
  if (isGroqConfigured()) return "groq";
  return null;
};

export const PROVIDER_LABELS = { gemini: "Google Gemini", groq: "Groq" };

export const AI_MESSAGES = {
  AI_NOT_CONFIGURED: "AI summaries are not available: no AI provider key is configured on the server (GEMINI_API_KEY, or GROQ_API_KEY).",
  AI_AUTH_FAILED: "The AI provider rejected the configured API key. Check the AI key on the server.",
  AI_RATE_LIMITED: "The AI provider's usage limit was reached. Try again in a few minutes.",
  AI_UNAVAILABLE: "The AI provider is not responding right now. Try again later.",
  AI_BILLING: "The AI provider refused the request because its account has no credit left (billing). Add credit or fix billing for that provider, then retry.",
  AI_TIMEOUT: "The AI provider did not answer in time. Try again later.",
  AI_TOO_LARGE: "The CV and job list are too large for this AI provider's limit.",
  AI_BAD_REQUEST: "The AI provider could not process this request (for example, the configured model may not exist).",
  AI_INVALID_RESPONSE: "The AI provider returned a response that could not be read as an analysis. No summary was saved.",
};

export const aiError = (code) => Object.assign(new Error(AI_MESSAGES[code] || AI_MESSAGES.AI_UNAVAILABLE), { code });

/** The message HR sees: what went wrong, which provider, and its HTTP status. Never provider text. */
export const describeAiError = (error, fallbackCode = "AI_UNAVAILABLE") => {
  const message = AI_MESSAGES[error?.code] || AI_MESSAGES[fallbackCode];
  const detail = [PROVIDER_LABELS[error?.provider], Number.isInteger(error?.status) ? `HTTP ${error.status}` : ""].filter(Boolean).join(", ");
  return detail ? `${message} (${detail})` : message;
};

export const isAiConfigured = () => cvReviewerProvider() !== null;

export const aiModel = () => {
  const provider = cvReviewerProvider();
  if (provider === "gemini") return String(process.env.CV_REVIEW_GEMINI_MODEL || "").trim() || DEFAULT_GEMINI_CV_MODEL;
  return groqModel();
};

// Maps an HTTP status (and Gemini's error reason, never its message) to an error code.
export const geminiCodeFor = (status, reason) => {
  if (status === 401 || status === 403 || reason === "API_KEY_INVALID") return "AI_AUTH_FAILED";
  if (status === 402) return "AI_BILLING";
  if (status === 429) return "AI_RATE_LIMITED";
  if (status === 413) return "AI_TOO_LARGE";
  if (status === 400 || status === 404) return "AI_BAD_REQUEST";
  return "AI_UNAVAILABLE";
};

const geminiErrorReason = async (response) => {
  const body = await response.json().catch(() => ({}));
  return (body?.error?.details || []).map((detail) => detail?.reason).find(Boolean) || null;
};

// Busy or rate-limited answers are retried a bounded number of times with growing waits (QA B-9):
// at most MAX_ATTEMPTS calls in all, waiting the base delay, then twice, then four times as long
// (or what the provider's Retry-After header asks for, up to MAX_WAIT_MS). Key, billing and request
// errors are never retried.
const RETRYABLE = new Set(["AI_RATE_LIMITED", "AI_UNAVAILABLE"]);
export const MAX_ATTEMPTS = 3;
const MAX_WAIT_MS = 30_000;
const retryDelayMs = () => {
  const value = Number(process.env.GROQ_RETRY_DELAY_MS);
  return Number.isFinite(value) && value >= 0 ? Math.min(value, 30_000) : 2000;
};

/** OpenAI-style messages → a Gemini generateContent request. */
export const toGeminiRequest = ({ messages, maxTokens, temperature, json }) => {
  const system = messages.filter((message) => message.role === "system").map((message) => message.content).join("\n\n");
  return {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents: messages
      .filter((message) => message.role !== "system")
      .map((message) => ({ role: message.role === "assistant" ? "model" : "user", parts: [{ text: String(message.content ?? "") }] })),
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens,
      ...(json ? { responseMimeType: "application/json" } : {}),
    },
  };
};

const geminiChatOnce = async ({ messages, maxTokens = 8192, temperature = 0.2, json = true, fetchImpl = globalThis.fetch }) => {
  if (!isGeminiConfigured()) throw aiError("AI_NOT_CONFIGURED");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetchImpl(`${GEMINI_URL}/${encodeURIComponent(aiModel())}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey() },
      body: JSON.stringify(toGeminiRequest({ messages, maxTokens, temperature, json })),
      signal: controller.signal,
    });
  } catch {
    throw aiError(controller.signal.aborted ? "AI_TIMEOUT" : "AI_UNAVAILABLE");
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    const reason = await geminiErrorReason(response);
    const retryAfter = Number(response.headers?.get?.("retry-after"));
    throw Object.assign(aiError(geminiCodeFor(response.status, reason)), {
      status: response.status,
      ...(Number.isFinite(retryAfter) && retryAfter > 0 ? { retryAfterMs: Math.min(retryAfter * 1000, MAX_WAIT_MS) } : {}),
    });
  }
  let payload;
  try { payload = await response.json(); } catch { throw aiError("AI_INVALID_RESPONSE"); }
  const candidate = payload?.candidates?.[0];
  // A blocked or truncated answer is not an analysis (truncated JSON would not parse anyway).
  if (!candidate || payload?.promptFeedback?.blockReason || ["SAFETY", "RECITATION", "MAX_TOKENS", "PROHIBITED_CONTENT"].includes(candidate.finishReason)) {
    throw aiError("AI_INVALID_RESPONSE");
  }
  const text = (candidate.content?.parts || []).map((part) => (part?.thought ? "" : part?.text || "")).join("").trim();
  if (!text) throw aiError("AI_INVALID_RESPONSE");
  return text;
};

const geminiChat = async (options) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await geminiChatOnce(options);
    } catch (error) {
      if (!RETRYABLE.has(error.code) || attempt >= MAX_ATTEMPTS) throw error;
      const wait = Math.min(error.retryAfterMs ?? retryDelayMs() * 2 ** (attempt - 1), MAX_WAIT_MS);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
};

/** Returns the model's text answer. Same options as groqChat. */
export const aiChat = async (options) => {
  const provider = cvReviewerProvider();
  if (provider === "gemini") {
    try { return await geminiChat(options); }
    catch (error) { throw Object.assign(error, { provider }); }
  }
  if (provider === "groq") {
    try {
      return await groqChat(options);
    } catch (error) {
      // Re-issue with the provider-neutral message for the same code.
      throw Object.assign(aiError(error.code), { status: error.status, provider });
    }
  }
  throw aiError("AI_NOT_CONFIGURED");
};

/** Read-only key check (lists models; no tokens used and no CV sent). */
export const verifyAiConnection = async ({ fetchImpl = globalThis.fetch } = {}) => {
  const provider = cvReviewerProvider();
  if (provider === "groq") return { provider, ...(await verifyGroqConnection({ fetchImpl })) };
  if (provider !== "gemini") throw aiError("AI_NOT_CONFIGURED");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let response;
  try {
    response = await fetchImpl(`${GEMINI_URL}?pageSize=1000`, { headers: { "x-goog-api-key": geminiKey() }, signal: controller.signal });
  } catch {
    throw aiError("AI_UNAVAILABLE");
  } finally { clearTimeout(timer); }
  if (!response.ok) throw aiError(geminiCodeFor(response.status, await geminiErrorReason(response)));
  const payload = await response.json().catch(() => ({}));
  const models = Array.isArray(payload?.models) ? payload.models.map((model) => String(model?.name || "").replace(/^models\//, "")).filter(Boolean) : [];
  return { provider, model: aiModel(), modelAvailable: models.length ? models.includes(aiModel()) : null };
};
