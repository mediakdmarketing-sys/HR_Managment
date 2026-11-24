import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, History, RefreshCw, RotateCcw } from "lucide-react";
import { getCampaign, listCampaigns, listLegacySends, retryCampaign } from "../api/recruitmentApi";
import { CAMPAIGN_FILTERS, channelLabel, countsSummary } from "../utils/communication";
import Button from "./ui/Button";
import StatusBadge from "./ui/StatusBadge";
import Pagination from "./ui/Pagination";
import { usePagination } from "../utils/usePagination";
import { useSessionState } from "../utils/useSessionState";
import { Loading } from "./ui/Loader";
import { confirmAction } from "../utils/confirm";
import { formatDateTime } from "../utils/userTime.js";

const when = (value) => {
  const date = new Date(value || "");
  return Number.isFinite(date.getTime()) ? formatDateTime(date) : "—";
};
const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;

const DeliveryCell = ({ delivery }) => {
  if (!delivery) return <span className="text-xs text-slate-400">Not selected</span>;
  return (
    <span className="flex flex-col items-start gap-0.5">
      <StatusBadge status={delivery.status} />
      {delivery.reason && <span className="text-[11px] text-slate-500">{delivery.reason}</span>}
    </span>
  );
};

const CampaignDetail = ({ id, onBack }) => {
  const [state, setState] = useState({ campaign: null, error: "" });
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let current = true;
    getCampaign(id)
      .then((response) => { if (current) setState({ campaign: response.data.data, error: "" }); })
      .catch((error) => { if (current) setState({ campaign: null, error: errorOf(error, "The campaign could not be loaded.") }); });
    return () => { current = false; };
  }, [id, refresh]);

  const campaign = state.campaign;
  const recipientPages = usePagination(campaign?.recipients || [], { resetKey: id });
  const retryable = campaign?.recipients.some((recipient) =>
    [recipient.emailDelivery, recipient.messageDelivery].some((delivery) => delivery && ["Failed", "Not configured"].includes(delivery.status)));

  const retry = async () => {
    if (!campaign.dryRun && !(await confirmAction("Successful deliveries are never sent again.", { title: "Retry the failed deliveries of this campaign?", confirmLabel: "Retry" }))) return;
    setBusy(true); setNotice("");
    try {
      const response = await retryCampaign(id);
      const queued = response.data.data.queued;
      setNotice(queued ? `${queued} failed deliver${queued === 1 ? "y" : "ies"} queued for retry.` : "Nothing to retry: no failed deliveries can be retried now.");
      setTimeout(() => setRefresh((count) => count + 1), 1500);
    } catch (error) {
      setNotice(errorOf(error, "The retry could not be started."));
    } finally { setBusy(false); }
  };

  return (
    <section className="space-y-4" aria-label="Campaign details">
      <Button variant="ghost" icon={ArrowLeft} onClick={onBack}>Back to Bulk Send History</Button>
      {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      {!campaign && !state.error && <Loading variant="rows" label="Loading campaign…" />}
      {campaign && (
        <>
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">{campaign.name}</h2>
                <p className="text-xs text-slate-500">
                  {channelLabel(campaign.channel)} · created {when(campaign.createdAt)} by {campaign.createdByName || "HR"}
                  {campaign.dryRun && " · test run (Simulated)"}
                </p>
                {campaign.description && <p className="mt-1 text-sm text-slate-600">{campaign.description}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={campaign.status} />
                <Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => setRefresh((count) => count + 1)}>Refresh</Button>
                {retryable && <Button size="sm" icon={RotateCcw} onClick={retry} loading={busy}>Retry failed deliveries</Button>}
              </div>
            </div>
            <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-500">Recipients</dt><dd className="font-semibold text-slate-800">{campaign.totals?.eligible} eligible of {campaign.totals?.selected} selected · {campaign.totals?.excluded} excluded</dd></div>
              {campaign.channels?.email && <div className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-500">Email</dt><dd className="font-semibold text-slate-800">{countsSummary(campaign.counts?.email)}</dd></div>}
              {campaign.channels?.message && <div className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-500">SMS (discontinued)</dt><dd className="font-semibold text-slate-800">Earlier campaign; text messages are no longer sent</dd></div>}
              <div className="rounded-xl bg-slate-50 p-3"><dt className="text-xs text-slate-500">Retries</dt><dd className="font-semibold text-slate-800">{campaign.retries?.length || 0}</dd></div>
            </dl>
            {notice && <p className="mt-3 text-sm text-slate-700" role="status">{notice}</p>}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-800">Recipients</h3>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Candidate</th><th className="px-3 py-2">Email address</th>
                    <th className="px-3 py-2">Email status</th><th className="px-3 py-2">Attempts</th><th className="px-3 py-2">Last attempt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recipientPages.pageItems.map((recipient) => (
                    <tr key={recipient.candidateId} data-testid="campaign-recipient">
                      <td className="px-3 py-2 font-semibold text-slate-800">{recipient.name}</td>
                      <td className="px-3 py-2 text-xs text-slate-600">{recipient.email || "—"}</td>
                      <td className="px-3 py-2"><DeliveryCell delivery={recipient.emailDelivery} /></td>
                      <td className="px-3 py-2 text-xs text-slate-600">{recipient.emailDelivery?.attempts || 0}</td>
                      <td className="px-3 py-2 text-xs text-slate-600">{when(recipient.emailDelivery?.lastAttemptAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination pagination={recipientPages} noun="recipients" className="!px-0 !pb-0" />
          </div>
        </>
      )}
    </section>
  );
};

// Bulk Send History: campaigns and their recipient-level results; the earlier send log below.
const BulkSendHistory = () => {
  const [filter, setFilter] = useSessionState("campaigns.filter", "all");
  const [state, setState] = useState({ key: null, campaigns: [], error: "" });
  const [legacy, setLegacy] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const key = `${filter}:${refresh}`;

  useEffect(() => {
    let current = true;
    listCampaigns(filter)
      .then((response) => { if (current) setState({ key, campaigns: response.data.data || [], error: "" }); })
      .catch((error) => { if (current) setState({ key, campaigns: [], error: errorOf(error, "Campaigns could not be loaded.") }); });
    return () => { current = false; };
  }, [filter, key]);
  useEffect(() => {
    let current = true;
    listLegacySends().then((response) => { if (current) setLegacy(response.data.data || []); }).catch(() => {});
    return () => { current = false; };
  }, []);
  const back = useCallback(() => { setOpenId(null); setRefresh((count) => count + 1); }, []);
  const campaignPages = usePagination(state.campaigns, { resetKey: filter, storageKey: "campaigns" });
  const legacyPages = usePagination(legacy, { storageKey: "legacy-sends" });

  if (openId) return <CampaignDetail id={openId} onBack={back} />;
  const loading = state.key !== key;

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Campaigns">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-800"><History size={17} className="text-teal-700" /> Campaigns</h2>
          <div className="flex gap-2">
            <label><span className="sr-only">Filter campaigns</span>
              <select value={filter} onChange={(event) => setFilter(event.target.value)} className="rounded-xl border border-slate-200 px-2 py-1.5 text-sm">
                {CAMPAIGN_FILTERS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => setRefresh((count) => count + 1)} aria-label="Refresh campaigns">Refresh</Button>
          </div>
        </div>
        {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2">Campaign</th><th className="px-3 py-2">Created</th><th className="px-3 py-2">Channels</th>
                <th className="px-3 py-2">Recipients</th><th className="px-3 py-2">Email</th><th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {campaignPages.pageItems.map((campaign) => (
                <tr key={campaign.id} data-testid="campaign-row">
                  <td className="px-3 py-2">
                    <button type="button" onClick={() => setOpenId(campaign.id)} className="text-left font-semibold text-teal-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
                      {campaign.name}
                    </button>
                    <span className="block text-xs text-slate-500">by {campaign.createdByName || "HR"}{campaign.dryRun ? " · test run" : ""}</span>
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-600">{when(campaign.createdAt)}</td>
                  <td className="px-3 py-2 text-xs text-slate-600">{channelLabel(campaign.channel)}</td>
                  <td className="px-3 py-2 text-xs text-slate-600">{campaign.totals?.selected} selected · {campaign.totals?.eligible} eligible · {campaign.totals?.excluded} excluded</td>
                  <td className="px-3 py-2 text-xs text-slate-600">{campaign.channels?.email ? countsSummary(campaign.counts?.email) : "—"}</td>
                  <td className="px-3 py-2"><StatusBadge status={campaign.status} /></td>
                </tr>
              ))}
              {!loading && !state.campaigns.length && <tr><td colSpan={6} className="px-3 py-4 text-sm text-slate-500"><div className="table-state">No campaigns{filter === "all" ? " yet" : " match this filter"}.</div></td></tr>}
              {loading && <tr><td colSpan={7} className="px-3 py-4"><div className="table-state"><Loading label="Loading campaigns…" /></div></td></tr>}
            </tbody>
          </table>
        </div>
        <Pagination pagination={campaignPages} noun="campaigns" className="!px-0 !pb-0" />
      </section>

      {legacy.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Earlier send log">
          <h2 className="mb-1 text-base font-bold text-slate-800">Earlier send log</h2>
          <p className="mb-3 text-xs text-slate-500">Sends recorded before campaigns existed (read-only).</p>
          <ul className="divide-y divide-slate-100 text-sm">
            {legacyPages.pageItems.map((send) => (
              <li key={send.id} className="py-2">
                <p className="flex flex-wrap items-center gap-2"><strong className="text-slate-700">{send.channel}</strong> <StatusBadge status={send.status} /> <span className="text-xs text-slate-500">{when(send.createdAt)}</span> {send.subject && <span className="text-xs text-slate-600">· {send.subject}</span>}</p>
                <p className="mt-1 text-xs text-slate-500">{send.recipients.map((recipient) => `${recipient.recipient} (${recipient.status}${recipient.error ? `: ${recipient.error}` : ""})`).join(", ") || "No recipients recorded"}</p>
              </li>
            ))}
          </ul>
          <Pagination pagination={legacyPages} noun="earlier sends" className="!px-0 !pb-0" />
        </section>
      )}
    </div>
  );
};

export default BulkSendHistory;
