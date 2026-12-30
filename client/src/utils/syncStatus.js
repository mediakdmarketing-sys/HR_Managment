// Plain-language notes for the email sync status, so every screen says the same thing (QA B-1).
export const POLL_STALE_MS = 15 * 60 * 1000;

/** True when mailbox checking is on, but no check has finished lately (so the "Last sync" is old news). */
export const isPollingStale = (status, now = Date.now()) => {
  if (!status?.configured || !status?.enabled) return false;
  const last = Date.parse(status.lastSyncCompletedAt || "");
  return !Number.isFinite(last) || now - last > POLL_STALE_MS;
};

export const POLLING_STALE_NOTE = "No mailbox check has finished in the last 15 minutes, so the times above may be out of date. Background checking may not be running on this server. Sync Now checks straight away.";
