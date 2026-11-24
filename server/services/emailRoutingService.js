// Background synchronisation of every configured mailbox into the Central Inbox.
//
// Each mailbox (the main one and every account with an incoming server) is checked on its own:
// its own IMAP connection and login, its own lock, and its own checkpoint (UIDVALIDITY and the
// last UID handled) in `mailboxSyncState/{mailboxId}`. One mailbox failing never stops another.
// Nothing here depends on which account the Settings page has switched on, on a signed-in user,
// or on a browser being open: the scheduled job and the manual "Check mailbox" button both call
// syncMailboxOnce / syncAllMailboxes.
//
// A mailbox is shown as "Synced" only when its last check connected, logged in, opened INBOX and
// handled every new message without an error.
import { createHash, randomUUID } from "node:crypto";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { recruitmentFirestore } from "./recruitmentFirebaseService.js";
import {
  mailboxConfigForSync,
  mailboxConfigsForSync,
  processEmail,
} from "./recruitmentEmailService.js";
import { loadedSenderAccounts } from "./senderAccounts.js";
import { describeImapSecurity, imapTlsOptions, scrubSecrets } from "../utils/mailSecurity.js";
import { assertMailTargetAllowed } from "../utils/mailTarget.js";
import { writeAuditEntry } from "./auditService.js";

const LOCK_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// When a mailbox is checked for the first time, messages from this many days back are imported
// into the Central Inbox as earlier mail. They start nothing (no application, no reply).
export const HISTORY_IMPORT_DAYS = 14;
// Bump when the meaning of the stored checkpoint changes, so an older one is re-checked once.
const SYNC_VERSION = 2;
const STATE_COLLECTION = "mailboxSyncState";

const iso = (ms = Date.now()) => new Date(ms).toISOString();
const stateRef = (mailboxId) => recruitmentFirestore.rawCollection(STATE_COLLECTION).doc(mailboxId);
const readState = async (mailboxId) => {
  const snapshot = await stateRef(mailboxId).get();
  return snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null;
};
const writeState = (mailboxId, data) =>
  stateRef(mailboxId).set({ mailboxId, ...data, updatedAt: iso() }, { merge: true });

// ---------------------------------------------------------------------------------------
// What went wrong, in words HR can act on. Never includes a password or the server's own text
// beyond a short, scrubbed excerpt for errors that are not recognised.
// ---------------------------------------------------------------------------------------
const FIRESTORE_CODES = new Set(["permission-denied", "unavailable", "deadline-exceeded", "resource-exhausted", "aborted", "internal", "unauthenticated", "failed-precondition", "cancelled", "data-loss"]);
const isStorageError = (error) => {
  const code = error?.code;
  if (typeof code === "number" && code >= 1 && code <= 16) return true;
  if (typeof code === "string" && (FIRESTORE_CODES.has(code) || /^(firestore|storage)\//.test(code))) return true;
  return /\b(firestore|firebase|gRPC|DEADLINE_EXCEEDED)\b/i.test(String(error?.message || ""));
};

// Where in a check things stopped, in words (shown to HR and saved with the error).
const STAGE_TEXT = {
  connecting: "while connecting",
  greeting: "while waiting for the server's welcome message",
  login: "while signing in",
  folder: "while opening the INBOX folder",
  listing: "while listing the messages",
  reading: "while reading a message",
  saving: "while saving a message",
};

export const describeSyncError = (error, { host = "", port = null, secure = true, stage = "", attempts = 1, user = "", credentials = [] } = {}) => {
  const code = String(error?.code || "");
  const server = String(error?.serverResponseCode || "").toUpperCase();
  const text = [error?.message, error?.responseText, error?.response].filter((part) => typeof part === "string").join(" ");
  const endpoint = host ? `${host}${port ? `:${port}` : ""}` : "";
  const server_ = endpoint ? ` (${endpoint}${port ? `, ${secure ? "SSL/TLS" : "STARTTLS"}` : ""})` : "";
  const when = STAGE_TEXT[stage] ? ` ${STAGE_TEXT[stage]}` : "";
  const tries = attempts > 1 ? ` It was tried ${attempts} times.` : "";
  const smtpName = /^smtp[.-]/i.test(String(host)) ? " The name starts with “smtp.” — that is an outgoing server; incoming mail uses the IMAP server." : "";
  const out = (outCode, message, { connection = "failed", auth = "unknown" } = {}) => ({ code: outCode, message, connection, auth });

  if (error?.authenticationFailed || /AUTHENTICATIONFAILED|AUTHORIZATIONFAILED/.test(server)
    || /invalid credentials|authentication failed|login failed|invalid login|\[AUTH/i.test(text)) {
    return out("AUTH_FAILED", `The mail server rejected the login for ${user || "this mailbox"}. Check that the full email address is the username and that the mailbox password is correct. A working outgoing (SMTP) check does not prove the incoming (IMAP) login.`, { connection: "ok", auth: "failed" });
  }
  if (/NOPERM|PRIVACYREQUIRED|CONTACTADMIN/.test(server) || /not permitted|permission denied|access denied|imap access is disabled/i.test(text)) {
    return out("PERMISSION_DENIED", `The mail server accepted the login but refused access to this mailbox${server_}. Check that IMAP access is turned on for it.`, { connection: "ok", auth: "ok" });
  }
  if (/NONEXISTENT/.test(server) || /mailbox (does not|doesn't) exist|no such mailbox|unknown mailbox|folder.*not found/i.test(text)) {
    return out("FOLDER_NOT_FOUND", "The INBOX folder could not be opened on this mailbox. Check the mailbox on the mail server.", { connection: "ok", auth: "ok" });
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return out("HOST_NOT_FOUND", `The incoming mail server name${server_} was not found. Check the IMAP server name.${smtpName}`);
  }
  if (code === "ECONNREFUSED") {
    return out("CONNECTION_REFUSED", `The incoming mail server${server_} refused the connection. Check the IMAP server name and port (993 with SSL/TLS).${smtpName}`);
  }
  if (/^ERR_SSL|^ERR_TLS|^CERT_|^DEPTH_ZERO|^UNABLE_TO_(VERIFY|GET)|SELF_SIGNED|HOSTNAME_MISMATCH/i.test(code)
    || /wrong version number|certificate|ssl routines|tls handshake|self.signed/i.test(text)) {
    return out("TLS_ERROR", `A secure (SSL/TLS) connection to the incoming mail server${server_} could not be set up. Check the port (993 uses SSL/TLS) and the server name.${smtpName}`);
  }
  if (code === "GREETING_TIMEOUT" || /greeting from server/i.test(text)) {
    return out("TIMEOUT", `The incoming mail server${server_} accepted the connection but did not answer in time (no welcome message). Check that the port matches the SSL/TLS setting: 993 needs SSL/TLS, 143 uses STARTTLS.${tries}${smtpName}`, { connection: "failed" });
  }
  if (/^(ETIMEDOUT|ETIMEOUT|ESOCKETTIMEDOUT|CONNECT_TIMEOUT)$/.test(code) || /time(d)? ?out|required time/i.test(text)) {
    const connecting = !stage || stage === "connecting" || stage === "greeting";
    const advice = connecting
      ? "Nothing came back from that address and port. Check the server name and port; a firewall or a blocked port gives this result."
      : "The connection was open, then the server went quiet.";
    return out("TIMEOUT", `The incoming mail server${server_} did not answer in time${when}. ${advice} It will be tried again at the next check.${tries}${smtpName}`, { connection: "failed" });
  }
  if (/^(ECONNRESET|EPIPE|EConnectionClosed|NoConnection|ENETUNREACH|EHOSTUNREACH)$/.test(code) || /connection (closed|reset|lost)|socket (closed|hang up)/i.test(text)) {
    return out("CONNECTION_LOST", `The connection to the incoming mail server${server_} was lost${when}. It will be tried again at the next check.${tries}${smtpName}`);
  }
  if (isStorageError(error)) {
    return out("STORAGE_ERROR", "A message was fetched but could not be saved to the HRMS database. It will be retried on the next check.", { connection: "ok", auth: "ok" });
  }
  const detail = scrubSecrets(error?.responseText || error?.message || "unknown error", credentials).replace(/\s+/g, " ").slice(0, 160);
  return out("IMAP_ERROR", `The mail server reported an error: ${detail}.`, { connection: "ok", auth: "unknown" });
};

const messageProblem = (error) => (isStorageError(error)
  ? { code: "STORAGE_ERROR", message: "A message was fetched but could not be saved to the HRMS database. It will be retried on the next check." }
  : { code: "PROCESSING_FAILED", message: "A message could not be processed. It will be retried on the next check." });

// ---------------------------------------------------------------------------------------
// Locking: one check per mailbox at a time, even across several server instances.
// ---------------------------------------------------------------------------------------
const acquireLock = async (mailboxId) => {
  const token = randomUUID();
  const now = Date.now();
  let acquired = false;
  await recruitmentFirestore.rawTransaction(async (transaction) => {
    const ref = stateRef(mailboxId);
    const snapshot = await transaction.get(ref);
    const state = snapshot.exists ? snapshot.data() : {};
    if (Date.parse(state.lockUntil || "") > now) return;
    transaction.set(ref, { mailboxId, lockToken: token, lockUntil: iso(now + LOCK_MS), updatedAt: iso(now) }, { merge: true });
    acquired = true;
  });
  return acquired ? token : null;
};

// Extends our own lock during a long check so a second check cannot start in the middle of it.
const renewLock = async (mailboxId, token) => {
  await recruitmentFirestore.rawTransaction(async (transaction) => {
    const ref = stateRef(mailboxId);
    const snapshot = await transaction.get(ref);
    const state = snapshot.exists ? snapshot.data() : {};
    if (state.lockToken !== token) return;
    transaction.set(ref, { lockUntil: iso(Date.now() + LOCK_MS), updatedAt: iso() }, { merge: true });
  });
};

const releaseLock = async (mailboxId, token) => {
  await recruitmentFirestore.rawTransaction(async (transaction) => {
    const ref = stateRef(mailboxId);
    const snapshot = await transaction.get(ref);
    const state = snapshot.exists ? snapshot.data() : {};
    if (state.lockToken !== token) return;
    transaction.set(ref, { lockToken: null, lockUntil: null, updatedAt: iso() }, { merge: true });
  });
};

// ---------------------------------------------------------------------------------------
// IMAP
// ---------------------------------------------------------------------------------------
// Logins to one mail server are spaced out: three mailboxes on the same host that all start in
// the same instant look like a burst to the server, which may then leave some unanswered.
const gates = new Map();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const throughGate = (host, task) => {
  const key = String(host || "").toLowerCase();
  const run = (gates.get(key) || Promise.resolve()).then(task);
  gates.set(key, run.then(() => wait(timeouts.loginGap), () => wait(timeouts.loginGap)));
  return run;
};

// Failures that say nothing certain about the server and often pass on a second try.
const RETRY_CODES = new Set(["CONNECT_TIMEOUT", "ETIMEDOUT", "ECONNRESET", "EPIPE", "EAI_AGAIN", "NoConnection"]);
export const CONNECT_ATTEMPTS = 2;
// How long each step may stay silent. Exported so tests can use short values.
export const timeouts = { connection: 15000, greeting: 15000, socket: 45000, retryPause: 1500, loginGap: 750, lockRenew: LOCK_MS / 5 };

const openImap = async (config, progress = {}) => {
  await assertMailTargetAllowed({ host: config.host, port: config.port, kind: "imap" });
  const accessToken = config.getAccessToken ? await config.getAccessToken() : null;
  const credentials = [{ user: config.user, password: accessToken || config.password }];
  for (let attempt = 1; ; attempt += 1) {
    progress.attempts = attempt;
    progress.stage = "connecting";
    const client = new ImapFlow({
      host: config.host,
      port: Number(config.port),
      ...imapTlsOptions(config),
      auth: accessToken ? { user: config.user, accessToken } : { user: config.user, pass: config.password },
      logger: false,
      connectionTimeout: timeouts.connection,
      greetingTimeout: timeouts.greeting,
      socketTimeout: timeouts.socket,
    });
    client.on?.("error", (error) => {
      console.error(`[Email Sync] ${config.mailboxId} IMAP error:`, scrubSecrets(error?.message || "unknown", credentials));
    });
    try {
      await throughGate(config.host, () => client.connect());
      return client;
    } catch (error) {
      try { client.close?.(); } catch { /* already closed */ }
      // The greeting stage is reported separately from the TCP/TLS connect stage.
      if (error?.code === "GREETING_TIMEOUT") progress.stage = "greeting";
      if (attempt >= CONNECT_ATTEMPTS || !RETRY_CODES.has(String(error?.code || ""))) throw error;
      await wait(timeouts.retryPause);
    }
  }
};

const sortedUids = (found) => (Array.isArray(found) ? found : []).map(Number).filter(Number.isInteger).sort((a, b) => a - b);
const allUids = async (client) => sortedUids(await client.search({ since: new Date(0) }, { uid: true }));
const uidsSince = async (client, since) => sortedUids(await client.search({ since }, { uid: true }));

// A message without a Message-ID gets a stable identity from its content, so a renumbered
// folder (new UIDVALIDITY) does not make it look new.
const fallbackMessageId = (source, mailboxId) =>
  `<no-message-id-${createHash("sha256").update(source).digest("hex").slice(0, 40)}@${mailboxId}.mailbox.invalid>`;

const auditSync = (mailboxId, result) =>
  writeAuditEntry("adminAuditLog", {
    action: "MAILBOX_SYNC",
    performedBy: "HRMS background",
    details: {
      mailboxId,
      success: Boolean(result.success),
      detectedCount: result.detectedCount || 0,
      processedCount: result.processedCount || 0,
      skippedCount: result.skippedCount || 0,
      errorCount: result.errorCount || 0,
      errorCode: result.errorCode || null,
      imported: Boolean(result.history),
    },
  }).catch(() => {});

const skippedResult = (mailboxId, reason) => ({
  mailboxId, skipped: true, reason, processedCount: 0, skippedCount: 0, errorCount: 0, detectedCount: 0,
});

// Records a check that could not complete and returns its result.
const recordFailure = async (mailboxId, previous, info, extra = {}, endpoint = null) => {
  const now = iso();
  await writeState(mailboxId, {
    ...(endpoint ? { endpoint } : {}),
    lastErrorStage: info.stage || null,
    lastErrorAttempts: info.attempts || 1,
    lastSyncCompletedAt: now,
    lastAttemptOk: false,
    lastError: info.message,
    lastErrorCode: info.code,
    lastErrorAt: now,
    connectionStatus: info.connection,
    authStatus: info.auth,
    failureCount: (Number(previous?.failureCount) || 0) + 1,
    lastDetectedCount: extra.detectedCount || 0,
    lastProcessedCount: extra.processedCount || 0,
    lastSkippedCount: extra.skippedCount || 0,
    lastErrorCount: extra.errorCount || 1,
    syncVersion: SYNC_VERSION,
  }).catch(() => {});
  const result = {
    mailboxId, success: false, processedCount: 0, skippedCount: 0, detectedCount: 0, errorCount: 1, ...extra,
    error: info.message, errorCode: info.code,
  };
  await auditSync(mailboxId, result);
  return result;
};

export const syncMailboxOnce = async (mailboxId, suppliedConfig = null) => {
  const config = suppliedConfig || mailboxConfigForSync(mailboxId);
  if (!config || config.enabled === false) return skippedResult(mailboxId, "disabled");
  if (!config.host || !config.user) return skippedResult(mailboxId, "not-configured");

  const token = await acquireLock(mailboxId);
  if (!token) return skippedResult(mailboxId, "locked");

  const credentials = [{ user: config.user, password: config.password }];
  // Which server, port and security this check uses, and how far it got. No secrets.
  const endpoint = { host: config.host, port: Number(config.port) || null, security: describeImapSecurity(config) };
  const progress = { stage: "connecting", attempts: 1 };
  let lockRenewedAt = Date.now();
  let previous = null;
  let client;
  let lock;
  try {
    previous = await readState(mailboxId);
    const startedAt = iso();
    await writeState(mailboxId, { lastAttemptAt: startedAt, lastSyncStartedAt: startedAt, mailboxAddress: config.user, endpoint });

    if (!config.password && !config.getAccessToken) {
      return await recordFailure(mailboxId, previous, {
        code: "PASSWORD_UNREADABLE",
        message: "The saved password for this mailbox cannot be read (the server's encryption key may have changed, or no password was saved). Enter the password again in Email Settings.",
        connection: "unknown",
        auth: "unknown",
      });
    }

    client = await openImap(config, progress);
    await writeState(mailboxId, { connectionStatus: "ok", authStatus: "ok" });
    progress.stage = "folder";
    lock = await client.getMailboxLock("INBOX");
    progress.stage = "listing";
    const uidValidity = Number(client.mailbox?.uidValidity) || null;
    const validityChanged = Boolean(previous?.uidValidity && uidValidity && previous.uidValidity !== uidValidity);
    const uids = await allUids(client);
    const currentMax = uids.at(-1) || 0;

    // Decide where to start. A first check, a renumbered folder, or a checkpoint from before
    // this version imports earlier mail as history instead of acting on it.
    const firstRun = !(previous && (previous.baselineAt || previous.uidValidity));
    const legacyCheckpoint = !firstRun && !validityChanged && (Number(previous.syncVersion) || 0) < SYNC_VERSION;
    let lastUid = Number(previous?.lastUid) || 0;
    let historyMaxUid = Number(previous?.historyMaxUid) || 0;
    let historySince = previous?.historySince || null;
    const defaultSince = iso(Date.now() - HISTORY_IMPORT_DAYS * DAY_MS);
    let replay = null;
    if (firstRun) replay = { maxUid: currentMax, since: defaultSince };
    else if (validityChanged) {
      replay = { maxUid: currentMax, since: previous.lastSuccessfulSyncAt ? iso(Date.parse(previous.lastSuccessfulSyncAt) - DAY_MS) : defaultSince };
    } else if (legacyCheckpoint) replay = { maxUid: Number(previous.lastUid) || 0, since: defaultSince };
    if (replay) {
      lastUid = 0;
      historyMaxUid = replay.maxUid;
      historySince = replay.since;
      await writeState(mailboxId, {
        uidValidity,
        lastUid: 0,
        historyMaxUid,
        historySince,
        baselineAt: previous?.baselineAt || iso(),
        ...(validityChanged ? { uidValidityChangedAt: iso() } : {}),
      });
    }

    const pending = uids.filter((uid) => uid > lastUid);
    const recentSet = historyMaxUid > lastUid ? new Set(await uidsSince(client, new Date(historySince))) : null;
    const eligible = pending.filter((uid) => uid > historyMaxUid || recentSet?.has(uid));
    let processedCount = 0;
    let skippedCount = 0;
    let errorCount = 0;
    let firstFailed = 0;
    let firstProblem = null;
    for (const uid of pending) {
      const history = uid <= historyMaxUid;
      if (history && !recentSet?.has(uid)) continue; // older than the import window: not an error
      try {
        if (Date.now() - lockRenewedAt >= timeouts.lockRenew) {
          lockRenewedAt = Date.now();
          await renewLock(mailboxId, token).catch(() => {});
        }
        progress.stage = "reading";
        const message = await client.fetchOne(uid, { source: true }, { uid: true });
        progress.stage = "saving";
        if (!message?.source) throw Object.assign(new Error("message could not be read"), { code: "NO_SOURCE" });
        const parsed = await simpleParser(message.source);
        const messageId = parsed.messageId || fallbackMessageId(message.source, mailboxId);
        const result = await processEmail(parsed, messageId, { mailboxUser: config.user, mailboxId, storeAll: true, history });
        if (result.error) throw Object.assign(new Error(result.error), { code: result.errorCode });
        if (result.skipped) skippedCount += 1;
        else processedCount += 1;
      } catch (error) {
        // A dropped connection ends this check; the next one carries on from the checkpoint.
        if (!client.usable) throw error;
        errorCount += 1;
        firstFailed ||= uid;
        firstProblem ||= messageProblem(error);
        console.error(`[Email Sync] ${mailboxId} UID ${uid} failed: ${firstProblem.code}`);
      }
    }

    // The checkpoint stops before the first message that failed, so it is tried again.
    lastUid = firstFailed ? firstFailed - 1 : Math.max(lastUid, pending.at(-1) || 0);
    const historyDone = lastUid >= historyMaxUid;
    const now = iso();
    const ok = errorCount === 0;
    await writeState(mailboxId, {
      uidValidity,
      lastUid,
      historyMaxUid: historyDone ? 0 : historyMaxUid,
      historySince: historyDone ? null : historySince,
      lastSyncCompletedAt: now,
      lastAttemptOk: ok,
      lastSuccessfulSyncAt: ok ? now : previous?.lastSuccessfulSyncAt || null,
      lastError: ok ? null : `${firstProblem.message}${errorCount > 1 ? ` (${errorCount} messages affected)` : ""}`,
      lastErrorCode: ok ? null : firstProblem.code,
      lastErrorStage: ok ? null : progress.stage,
      endpoint,
      ...(ok ? {} : { lastErrorAt: now }),
      connectionStatus: "ok",
      authStatus: "ok",
      failureCount: ok ? 0 : (Number(previous?.failureCount) || 0) + 1,
      lastDetectedCount: eligible.length,
      lastProcessedCount: processedCount,
      lastSkippedCount: skippedCount,
      lastErrorCount: errorCount,
      syncVersion: SYNC_VERSION,
    });
    const result = {
      mailboxId,
      success: ok,
      history: Boolean(replay),
      detectedCount: eligible.length,
      processedCount,
      skippedCount,
      errorCount,
      error: ok ? null : firstProblem.message,
      errorCode: ok ? null : firstProblem.code,
      lastUid,
    };
    await auditSync(mailboxId, result);
    return result;
  } catch (error) {
    const info = describeSyncError(error, {
      host: config.host, port: endpoint.port, secure: endpoint.security === "SSL/TLS",
      stage: progress.stage, attempts: progress.attempts, user: config.user, credentials,
    });
    return recordFailure(mailboxId, previous, { ...info, stage: progress.stage, attempts: progress.attempts }, {}, endpoint);
  } finally {
    try { lock?.release?.(); } catch { /* the client is closed below */ }
    try {
      if (client?.usable) await client.logout();
      else client?.close?.();
    } catch { /* cleanup is best effort */ }
    await releaseLock(mailboxId, token).catch(() => {});
  }
};

const sum = (results, field) => results.reduce((total, result) => total + (result[field] || 0), 0);

// Checks every configured mailbox (or only those in `only`) independently of one another.
export const syncAllMailboxes = async ({ only = null } = {}) => {
  const configs = mailboxConfigsForSync().filter(Boolean).filter((config) => !only || only.includes(config.mailboxId));
  const results = await Promise.allSettled(configs.map((config) => syncMailboxOnce(config.mailboxId, config)));
  const mailboxes = results.map((result, index) => {
    if (result.status === "fulfilled") return result.value;
    return {
      mailboxId: configs[index].mailboxId,
      success: false,
      processedCount: 0,
      skippedCount: 0,
      detectedCount: 0,
      errorCount: 1,
      error: "The mailbox check stopped unexpectedly. It will be tried again.",
      errorCode: "UNEXPECTED",
    };
  });
  return {
    success: mailboxes.every((result) => result.success !== false),
    detectedCount: sum(mailboxes, "detectedCount"),
    processedCount: sum(mailboxes, "processedCount"),
    skippedCount: sum(mailboxes, "skippedCount"),
    errorCount: sum(mailboxes, "errorCount"),
    mailboxes,
  };
};

// ---------------------------------------------------------------------------------------
// Status shown to HR. Derived from what the last check actually did.
// ---------------------------------------------------------------------------------------
const NOT_SET_UP = "Incoming (IMAP) mail is not set up for this mailbox.";

const statusFor = (config, state) => {
  if (config.enabled === false) return { status: "Disabled", reason: "Incoming mail is switched off for this mailbox." };
  if (!config.host || !config.user) return { status: "Disabled", reason: NOT_SET_UP };
  if (state?.lockUntil && Date.parse(state.lockUntil) > Date.now()) return { status: "Syncing", reason: null };
  if (state?.lastAttemptOk === false || (state?.lastAttemptOk === undefined && state?.lastError)) return { status: "Error", reason: state.lastError || null };
  if (state?.lastSuccessfulSyncAt && state.lastAttemptOk === true && (Number(state.syncVersion) || 0) >= SYNC_VERSION) return { status: "Synced", reason: null };
  if (state?.lastSuccessfulSyncAt || state?.connectionStatus === "ok") return { status: "Connected", reason: "Connected, but the latest mail has not been fully checked yet." };
  return { status: "Not synced", reason: "This mailbox has not been checked yet." };
};

export const getMailboxSyncStatuses = async ({ only = null } = {}) => {
  const wanted = (id) => !only || only.includes(id);
  const configs = mailboxConfigsForSync().filter(Boolean).filter((config) => wanted(config.mailboxId));
  const checked = await Promise.all(configs.map(async (config) => {
    const state = await readState(config.mailboxId);
    return {
      mailboxId: config.mailboxId,
      label: config.label || config.mailboxId,
      address: config.user || "",
      enabled: config.enabled !== false && Boolean(config.host && config.user),
      ...statusFor(config, state),
      connectionStatus: state?.connectionStatus || "unknown",
      authStatus: state?.authStatus || "unknown",
      lastAttemptAt: state?.lastAttemptAt || null,
      lastSyncStartedAt: state?.lastSyncStartedAt || null,
      lastSyncCompletedAt: state?.lastSyncCompletedAt || null,
      lastSuccessfulSyncAt: state?.lastSuccessfulSyncAt || null,
      // Non-secret: lets HR compare mailboxes (same server? port? SSL/TLS?) without any password.
      server: { host: config.host || "", port: Number(config.port) || null, security: describeImapSecurity(config) },
      lastErrorStage: state?.lastAttemptOk === false ? state?.lastErrorStage || null : null,
      lastError: state?.lastAttemptOk === false || state?.lastAttemptOk === undefined ? state?.lastError || null : null,
      lastErrorCode: state?.lastAttemptOk === false ? state?.lastErrorCode || null : null,
      failureCount: Number(state?.failureCount) || 0,
      detectedCount: Number(state?.lastDetectedCount) || 0,
      processedCount: Number(state?.lastProcessedCount) || 0,
      skippedCount: Number(state?.lastSkippedCount) || 0,
      errorCount: Number(state?.lastErrorCount) || 0,
      lastUid: Number(state?.lastUid) || 0,
      uidValidity: Number(state?.uidValidity) || null,
      locked: Boolean(state?.lockUntil && Date.parse(state.lockUntil) > Date.now()),
    };
  }));
  // Accounts that only send mail have nothing to check; they are listed so nothing is hidden.
  const sendOnly = loadedSenderAccounts()
    .filter((account) => !account.imapHost && wanted(account.id))
    .map((account) => ({
      mailboxId: account.id,
      label: account.label || account.id,
      address: account.user || "",
      enabled: false,
      server: null,
      status: "Disabled",
      reason: NOT_SET_UP,
      connectionStatus: "unknown",
      authStatus: "unknown",
      lastAttemptAt: null,
      lastSyncStartedAt: null,
      lastSyncCompletedAt: null,
      lastSuccessfulSyncAt: null,
      lastError: null,
      lastErrorCode: null,
      failureCount: 0,
      detectedCount: 0,
      processedCount: 0,
      skippedCount: 0,
      errorCount: 0,
      lastUid: 0,
      uidValidity: null,
      locked: false,
    }));
  return [...checked, ...sendOnly];
};
