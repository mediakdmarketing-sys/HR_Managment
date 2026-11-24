import axios from "axios";

// Pages ask for the same list several times at once (each part of a page loads its own copy). While one
// identical GET is still on its way, later callers share its answer instead of sending another (QA B-6).
// Any write on the same client forgets what is in flight, so nothing read after a change can be older than it.
// The shared answer is the raw response text, and each caller parses its own copy.
export const shareSimultaneousGets = (client) => {
  const adapter = axios.getAdapter(client.defaults.adapter || axios.defaults.adapter);
  const inFlight = new Map();
  client.defaults.adapter = (config) => {
    const method = String(config.method || "get").toLowerCase();
    if (method !== "get") {
      inFlight.clear();
      return adapter(config).finally(() => inFlight.clear());
    }
    if (config.signal || config.onDownloadProgress || (config.responseType && config.responseType !== "json")) return adapter(config);
    const key = JSON.stringify([config.baseURL, config.url, config.params, String(config.headers?.get?.("Authorization") || "")]);
    if (!inFlight.has(key)) {
      const request = adapter(config).finally(() => { if (inFlight.get(key) === request) inFlight.delete(key); });
      inFlight.set(key, request);
    }
    return inFlight.get(key).then((response) => ({ ...response, config }));
  };
  return client;
};
