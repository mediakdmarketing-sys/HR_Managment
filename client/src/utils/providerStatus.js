// Labels for provider status (see server/services/providerStatusService.js).
export const PROVIDER_LABELS = { email: "Email", whatsapp: "WhatsApp", ai: "AI CV analysis" };
// Where each channel is in GET /communication/status.
export const PROVIDER_KEYS = { email: "email", whatsapp: "whatsapp", ai: "ai" };
// Server states -> what HR sees. "Configured" means the settings are present but no
// connection check has succeeded yet; only a real check makes it "Connected".
export const STATE_LABELS = { "Not configured": "Not configured", "Configured, not verified": "Configured", Connected: "Connected", "Connection failed": "Failed" };
export const PROVIDER_TONES = { Connected: "green", "Connection failed": "red", "Configured, not verified": "amber", "Not configured": "slate" };
export const stateLabel = (state) => STATE_LABELS[state] || "Configured";

// One-line summary: never "Connected" unless a connection check succeeded.
// While the status loads it says so, and if loading failed it says that: never a bare "…" (QA U-8).
export const providerSummary = (channel, provider, { failed = false } = {}) => {
  const label = PROVIDER_LABELS[channel];
  if (!provider) return failed ? `${label}: status unavailable` : `${label}: checking…`;
  const scope = channel === "whatsapp" ? " (interview reminders only)" : "";
  if (!provider.configured) {
    const missing = provider.missing?.length ? ` — needs ${provider.missing.join(", ")}` : "";
    return `${label}: Not configured${scope}${missing}`;
  }
  // Settings present is not the same as a login that worked (QA R4-5): say so.
  const notVerified = provider.state === "Configured, not verified" ? " (not verified)" : "";
  return `${label}: ${stateLabel(provider.state)}${notVerified}${scope}`;
};
