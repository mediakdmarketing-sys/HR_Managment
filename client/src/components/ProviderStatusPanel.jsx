import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { PlugZap } from "lucide-react";
import { getCommunicationStatus, verifyCommunicationProvider } from "../api/recruitmentApi";
import Button from "./ui/Button";
import StatusBadge from "./ui/StatusBadge";
import { PROVIDER_KEYS, PROVIDER_LABELS, PROVIDER_TONES, providerSummary, stateLabel } from "../utils/providerStatus";
import { formatDateTime } from "../utils/userTime.js";
import LoadError from "./ui/LoadError";
import { Loading } from "./ui/Loader";

const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const when = (value) => (value ? formatDateTime(value, { dateStyle: "medium", timeStyle: "short" }) : "");
const LABELS = PROVIDER_LABELS;
const KEY = PROVIDER_KEYS;
const TONES = PROVIDER_TONES;

/**
 * Accurate provider status: "configured" means the settings are present; "connected" only
 * after a read-only connection check succeeded (nothing is sent). Shows missing setting names,
 * the last check and setup steps. `compact` shows one badge per channel with details on demand.
 */
const ProviderStatusPanel = ({ channels = ["email", "whatsapp"], compact = false, onStatus }) => {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(!compact);
  const onEmailSettings = useLocation().pathname === "/settings/email";

  useEffect(() => {
    let current = true;
    getCommunicationStatus()
      .then((response) => { if (current) { setStatus(response.data.data); onStatus?.(response.data.data); } })
      .catch((loadError) => { if (current) setError(errorOf(loadError, "Provider status could not be loaded.")); });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once, and again on "Try again"
  }, [attempt]);

  const verify = async (channel) => {
    setBusy(channel);
    try {
      await verifyCommunicationProvider(channel);
      const response = await getCommunicationStatus();
      setStatus(response.data.data);
      onStatus?.(response.data.data);
    } catch (verifyError) {
      setError(errorOf(verifyError, "The connection check could not be run."));
    } finally { setBusy(""); }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="Provider status">
      <div className="flex flex-wrap items-center gap-2 text-xs" aria-label="Channel status">
        {channels.map((channel) => {
          const provider = status?.[KEY[channel]];
          return <StatusBadge key={channel} tone={provider ? TONES[provider.state] || "slate" : "slate"}>{providerSummary(channel, provider, { failed: Boolean(error) })}</StatusBadge>;
        })}
        {compact && <button type="button" onClick={() => setOpen((value) => !value)} className="ml-auto text-xs font-semibold text-teal-700 hover:underline" aria-expanded={open}>{open ? "Hide provider details" : "Provider details & setup"}</button>}
      </div>
      {error && <LoadError className="mt-2" message={error} onRetry={() => { setError(""); setAttempt((count) => count + 1); }} />}
      {!status && !error && <Loading label="Checking providers…" />}
      {open && status && (
        <div className="mt-3 grid gap-3 lg:grid-cols-2" data-testid="provider-details">
          {channels.map((channel) => {
            const provider = status[KEY[channel]];
            if (!provider) return null;
            return (
              <div key={channel} className="rounded-xl border border-slate-200 p-3 text-xs text-slate-700" data-testid={`provider-${channel}`}>
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-800">{LABELS[channel]} · {provider.provider}</p>
                  <StatusBadge tone={TONES[provider.state] || "slate"}>{stateLabel(provider.state)}</StatusBadge>
                </div>
                {channel === "whatsapp" && <p className="mb-1 text-slate-600">{provider.use}. Bulk Send does not send WhatsApp messages.</p>}
                {channel === "email" && provider.fromAddress && <p className="mb-1 text-slate-600">Mailbox: {provider.fromAddress}</p>}
                {channel === "email" && provider.realSendingAllowed === false && <p className="mb-1 text-amber-800" data-testid="email-dev-safety">Sending is switched off on this development machine: nothing is actually sent.</p>}
                {channel === "email" && provider.smtp && <p className="mb-1 text-slate-600" data-testid="email-smtp">Sending (SMTP): {stateLabel(provider.smtp.state)}</p>}
                {channel === "email" && provider.imap && (
                  <p className="mb-1 text-slate-600" data-testid="email-imap">
                    Receiving (IMAP): {stateLabel(provider.imap.state)}{provider.imap.lastSuccessfulSyncAt ? ` · last successful sync ${when(provider.imap.lastSuccessfulSyncAt)}` : ""}
                    {provider.imap.errorsLast24h ? ` · ${provider.imap.errorsLast24h} sync error${provider.imap.errorsLast24h === 1 ? "" : "s"} in the last 24 hours` : ""}
                    {provider.imap.note ? ` · ${provider.imap.note}` : ""}
                    {provider.imap.lastError ? ` · ${provider.imap.lastError}` : ""}
                  </p>
                )}
                {provider.missing?.length > 0 && <p className="mb-1 text-amber-800">Not set up yet. Your system administrator needs to finish this connection.</p>}
                {(provider.missing?.length > 0 || (channel === "whatsapp" && provider.configured && provider.webhookMissing?.length > 0)) && (
                  <details className="mb-1">
                    <summary className="cursor-pointer font-semibold text-slate-600">Details for the system administrator</summary>
                    {provider.missing?.length > 0 && <p className="mt-1 break-words text-slate-600">Missing: {provider.missing.join(", ")}</p>}
                    {channel === "whatsapp" && provider.configured && provider.webhookMissing?.length > 0 && <p className="mt-1 break-words text-slate-600">Delivery status webhook not set up (missing {provider.webhookMissing.join(", ")}).</p>}
                  </details>
                )}
                {channel === "email" && provider.configured && <p className="mb-1 text-slate-500">“Sent” means the provider accepted the message; delivery is not confirmed.</p>}
                {provider.lastCheck && <p className={`mb-1 ${provider.lastCheck.ok ? "text-emerald-700" : "text-red-700"}`}>Last check {when(provider.lastCheck.at)}: {provider.lastCheck.message}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="secondary" icon={PlugZap} onClick={() => verify(channel)} loading={busy === channel} disabled={!provider.configured || Boolean(busy)}>Test connection</Button>
                  {channel === "email" && !onEmailSettings && <Link to="/settings/email" className="font-semibold text-teal-700 hover:underline">Email Settings</Link>}
                </div>
                {provider.setup?.length > 0 && provider.state !== "Connected" && (
                  <details className="mt-2">
                    <summary className="cursor-pointer font-semibold text-slate-600">Setup requirements</summary>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-slate-600">{provider.setup.map((step) => <li key={step}>{step}</li>)}</ul>
                  </details>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default ProviderStatusPanel;
