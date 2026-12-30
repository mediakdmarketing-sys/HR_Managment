import { useState } from "react";
import { formatMailDateTime, syncStatusTone } from "../utils/mailbox";

const when = (value) => formatMailDateTime(value) || "never";

// One line per mailbox with the status word the server worked out from the last check
// (Synced, Syncing, Connected, Error, Disabled or Not synced). A mailbox is only "Synced" when its
// last check finished without any error. Selecting a status shows the details behind it.
const MailboxSyncStatus = ({ statuses = [], labelOf = (id) => id }) => {
  const [openId, setOpenId] = useState(null);
  if (!statuses.length) return null;
  const open = statuses.find((status) => status.mailboxId === openId) || null;
  return (
    <div className="border-b border-slate-200 px-3 py-2 text-xs text-slate-600" aria-label="Mailbox sync status">
      <div className="flex flex-wrap gap-2">
        {statuses.map((status) => (
          <button
            key={status.mailboxId}
            type="button"
            aria-expanded={openId === status.mailboxId}
            aria-controls={`mailbox-status-${status.mailboxId}`}
            onClick={() => setOpenId(openId === status.mailboxId ? null : status.mailboxId)}
            title={status.address || undefined}
            className={`rounded-lg px-2 py-1 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 ${syncStatusTone(status.status)}`}
          >
            {labelOf(status.mailboxId)}: <span className="font-semibold">{status.status}</span>
          </button>
        ))}
      </div>
      {open && (
        <dl id={`mailbox-status-${open.mailboxId}`} className="mt-2 grid gap-x-4 gap-y-1 rounded-lg bg-slate-50 p-2 sm:grid-cols-2" data-testid="mailbox-status-details">
          <div><dt className="inline font-semibold">Mailbox: </dt><dd className="inline">{open.address || "not set"}</dd></div>
          {open.server?.host && (
            <div><dt className="inline font-semibold">Incoming server: </dt><dd className="inline" data-testid="mailbox-status-server">{open.server.host}{open.server.port ? `:${open.server.port}` : ""}{open.server.security ? ` (${open.server.security})` : ""}</dd></div>
          )}
          <div><dt className="inline font-semibold">Connection: </dt><dd className="inline">{open.connectionStatus === "ok" ? "connected" : open.connectionStatus === "failed" ? "failed" : "not checked"}</dd></div>
          <div><dt className="inline font-semibold">Login: </dt><dd className="inline">{open.authStatus === "ok" ? "accepted" : open.authStatus === "failed" ? "rejected" : "not checked"}</dd></div>
          <div><dt className="inline font-semibold">Last successful check: </dt><dd className="inline">{when(open.lastSuccessfulSyncAt)}</dd></div>
          <div><dt className="inline font-semibold">Last attempt: </dt><dd className="inline">{when(open.lastAttemptAt)}</dd></div>
          <div><dt className="inline font-semibold">New messages found: </dt><dd className="inline">{open.detectedCount}</dd></div>
          <div><dt className="inline font-semibold">Saved: </dt><dd className="inline">{open.processedCount}</dd></div>
          <div><dt className="inline font-semibold">Failed checks in a row: </dt><dd className="inline">{open.failureCount}</dd></div>
          {(open.lastError || open.reason) && (
            <div className="sm:col-span-2"><dt className="inline font-semibold">{open.lastError ? "Latest error: " : "Note: "}</dt><dd className="inline break-words">{open.lastError || open.reason}</dd></div>
          )}
        </dl>
      )}
    </div>
  );
};

export default MailboxSyncStatus;
