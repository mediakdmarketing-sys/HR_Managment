// What the last real or checked use of a provider (email, whatsapp, ai) showed. Kept in memory and
// reset when the server restarts. A real use counts too: if every AI analysis fails with "provider
// busy", the status must not keep saying the AI is fine (QA B-9).
const results = new Map(); // channel -> { ok, at, message }

export const recordProviderResult = (channel, { ok, message }) => {
  results.set(channel, { ok: Boolean(ok), at: new Date().toISOString(), message: String(message || "").slice(0, 300) });
};
export const getProviderResult = (channel) => results.get(channel) || null;
export const clearProviderResults = () => results.clear();
