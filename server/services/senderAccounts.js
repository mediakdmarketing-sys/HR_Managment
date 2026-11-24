// The mailboxes of this system: the main recruitment mailbox (the saved settings) and further
// accounts, by default two (MAIL_ACCOUNT_LIMIT raises it). One of them is the account automatic
// recruitment email is sent from. An account may also name an incoming (IMAP) server, and lists
// the HR users who may read and write from it (mailboxService.js). Password-reset email is not
// affected.
//
// Additional accounts are kept in one server-managed settings record. Their passwords are
// encrypted with RECRUITMENT_CREDENTIALS_KEY and are never returned by the API or logged.
import { randomUUID } from "node:crypto";
import { recruitmentFirestore } from "./recruitmentFirebaseService.js";
import { verifyRecruitmentSmtp } from "./mailService.js";
import {
  assertCredentialKeyCurrent,
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  loadCredentialKey,
} from "../utils/credentialCrypto.js";
import { isSingleEmailAddress, passwordForSavedSettings } from "../utils/mailSecurity.js";
import { assertMailTargetAllowed } from "../utils/mailTarget.js";
import {
  beginMicrosoftSignIn, finishMicrosoftSignIn, forgetMicrosoftToken, MICROSOFT_SERVERS, microsoftAccessToken, microsoftOAuthConfig,
} from "./microsoftOAuth.js";

export const SENDER_SETTINGS_KEY = "email_sender_accounts";
export const MAIN_ACCOUNT_ID = "main";
const MAX_LABEL = 60;
const MAX_SENDER_NAME = 80;
const MAX_COMPANY_NAME = 120;
const MAX_USERS = 50;
// Mailboxes in total, the main one included: 3 unless MAIL_ACCOUNT_LIMIT says otherwise (3 to 20).
export const maxExtraAccounts = (env = process.env) => {
  const limit = Number(env.MAIL_ACCOUNT_LIMIT);
  return (Number.isInteger(limit) && limit >= 3 && limit <= 20 ? limit : 3) - 1;
};

const contextFor = (id) => `recruitment-mail:sender:${id}:password`;
const fail = (statusCode, message, code = "SENDER_ACCOUNT_INVALID") =>
  Object.assign(new Error(message), { code, statusCode });
const sameAddress = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

// Decrypted copy used for sending. Refreshed whenever the saved mail settings are loaded.
let cached = { activeId: MAIN_ACCOUNT_ID, accounts: [] };

const readPassword = (account) => {
  if (!isEncryptedSecret(account.password)) return "";
  try {
    return decryptSecret(account.password, loadCredentialKey(), contextFor(account.id));
  } catch {
    console.error(`[Email Config] The password of sending account ${account.id} could not be decrypted; check RECRUITMENT_CREDENTIALS_KEY or enter it again.`);
    return "";
  }
};

// What the mail code connects with: the decrypted password, or for a Microsoft 365 account a
// way to get an access token (and only ever Microsoft's own mail servers).
const usable = (account) => (account.auth === "microsoft"
  ? {
    ...account, ...MICROSOFT_SERVERS, password: "",
    getAccessToken: account.oauthConnected ? () => microsoftAccessToken(account.id, account.user) : null,
  }
  : { ...account, password: readPassword(account) });

export const applySenderSettings = (record) => {
  const value = record?.value || {};
  cached = {
    activeId: value.activeId || MAIN_ACCOUNT_ID,
    accounts: (Array.isArray(value.accounts) ? value.accounts : []).map(usable),
  };
};

// The additional account recruitment email is sent from, or null for the main mailbox. An
// active account whose password cannot be read is still returned (with an empty password), so
// email stops instead of quietly going out from a different address.
export const activeSenderAccount = () =>
  (cached.activeId === MAIN_ACCOUNT_ID ? null : cached.accounts.find((account) => account.id === cached.activeId) || null);

// A sender selected by an explicit mailbox ID. Unlike the active account, this never changes
// when the Settings switch is changed.
// Company name and From name configured for a mailbox (blank when none, or for the main mailbox).
export const brandingForMailbox = (id) => {
  const account = id && id !== MAIN_ACCOUNT_ID ? cached.accounts.find((item) => item.id === id) : null;
  return { senderName: account?.senderName || "", companyName: account?.companyName || "" };
};

export const senderAccountById = (id) => {
  if (id === MAIN_ACCOUNT_ID) return null;
  const account = cached.accounts.find((item) => item.id === id);
  if (!account) throw fail(404, "That sending account no longer exists.", "SENDER_ACCOUNT_INVALID");
  return account;
};

// Every additional account with its decrypted password, as last loaded.
export const loadedSenderAccounts = () => cached.accounts;

// For scrubbing error text.
export const senderCredentials = () => cached.accounts.map(({ user, password }) => ({ user, password }));

const readRecord = async () => {
  const settings = await recruitmentFirestore.list("recruitmentSettings", {});
  return settings.find((setting) => setting.key === SENDER_SETTINGS_KEY) || null;
};

const storedValue = (record) => ({
  activeId: record?.value?.activeId || MAIN_ACCOUNT_ID,
  accounts: Array.isArray(record?.value?.accounts) ? record.value.accounts : [],
});

const writeValue = async (record, value) => {
  if (record) await recruitmentFirestore.update("recruitmentSettings", record.id, { value });
  else await recruitmentFirestore.create("recruitmentSettings", { key: SENDER_SETTINGS_KEY, value });
  applySenderSettings({ value });
};

// Who changed what, for the administrator log. Addresses and labels only, never passwords.
// Loaded only when something is recorded: the audit service opens the database as it loads,
// which the modules that merely send email must not do.
const recordChange = async (action, performedBy, details) => {
  const { writeAuditEntry } = await import("./auditService.js");
  await writeAuditEntry("adminAuditLog", { action, performedBy: performedBy || "Unknown", details });
};

const publicAccount = (account, activeId) => ({
  id: account.id,
  label: account.label,
  host: account.host,
  port: account.port,
  secure: account.secure,
  user: account.user,
  imapHost: account.imapHost || "",
  imapPort: account.imapPort || null,
  imapSecure: account.imapSecure !== false,
  userIds: account.userIds || [],
  senderName: account.senderName || "",
  companyName: account.companyName || "",
  hasPassword: Boolean(account.hasPassword),
  passwordReadable: Boolean(account.passwordReadable),
  active: account.id === activeId,
  main: account.id === MAIN_ACCOUNT_ID,
  auth: account.auth === "microsoft" ? "microsoft" : "password",
  connected: account.auth === "microsoft" ? Boolean(account.oauthConnected) : undefined,
});

const mainEntry = (main) => ({
  ...main,
  id: MAIN_ACCOUNT_ID,
  label: "Main recruitment mailbox",
  hasPassword: Boolean(main.password),
  passwordReadable: Boolean(main.password),
});

// `main` is the main mailbox's outgoing configuration (getMainSmtpConfig).
export const listSenderAccounts = async ({ main }) => {
  const record = await readRecord();
  applySenderSettings(record);
  const { activeId } = storedValue(record);
  const extras = cached.accounts.map((account) => ({
    ...account,
    hasPassword: account.auth !== "microsoft",
    passwordReadable: Boolean(account.password),
  }));
  return {
    activeId,
    maxAccounts: maxExtraAccounts() + 1,
    accounts: [mainEntry(main), ...extras].map((account) => publicAccount(account, activeId)),
    microsoftAvailable: microsoftOAuthConfig().configured,
  };
};

// Plain text only: these end up in a mail header and in the body of messages to candidates.
const cleanBrandText = (value, max, label) => {
  const text = String(value ?? "").trim();
  if (/[\r\n<>"\\]/.test(text) || [...text].some((char) => char.charCodeAt(0) < 32)) {
    throw fail(400, `${label} cannot contain quotes, angle brackets, backslashes or line breaks.`);
  }
  if (text.length > max) throw fail(400, `${label} can be at most ${max} characters.`);
  return text;
};

const validateDetails = (input = {}) => {
  const label = String(input.label ?? "").trim();
  if (!label || label.length > MAX_LABEL) throw fail(400, `Give the account a name of up to ${MAX_LABEL} characters.`);
  const user = String(input.user ?? "").trim();
  if (!isSingleEmailAddress(user)) throw fail(400, "Enter the account's email address.");
  const host = String(input.host ?? "").trim();
  if (!host || host.length > 253 || /[\s/\\@]/.test(host)) throw fail(400, "Enter the outgoing mail (SMTP) server name, for example smtp.gmail.com.");
  const port = Number(input.port || 465);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail(400, "Enter a valid SMTP port, for example 465 or 587.");
  const secure = input.secure === undefined ? port === 465 : input.secure === true || input.secure === "true";
  // Optional branding for mail sent from this account (QA R4-3): the name people see in the From
  // line, and the company the standard messages are signed with. Blank means the system default.
  const senderName = cleanBrandText(input.senderName, MAX_SENDER_NAME, "The sender name");
  const companyName = cleanBrandText(input.companyName, MAX_COMPANY_NAME, "The company name");
  return { label, user, host, port, secure, senderName, companyName };
};

// The incoming (IMAP) server is optional: without one the account only sends.
const validateIncoming = (input = {}, existing = null) => {
  if (input.imapHost === undefined && existing) {
    return { imapHost: existing.imapHost || "", imapPort: existing.imapPort || null, imapSecure: existing.imapSecure !== false };
  }
  const imapHost = String(input.imapHost ?? "").trim();
  if (!imapHost) return { imapHost: "", imapPort: null, imapSecure: true };
  if (imapHost.length > 253 || /[\s/\\@]/.test(imapHost)) throw fail(400, "Enter the incoming mail (IMAP) server name, for example imap.gmail.com.");
  const imapPort = Number(input.imapPort || 993);
  if (!Number.isInteger(imapPort) || imapPort < 1 || imapPort > 65535) throw fail(400, "Enter a valid IMAP port, for example 993 or 143.");
  const imapSecure = input.imapSecure === undefined ? imapPort === 993 : input.imapSecure === true || input.imapSecure === "true";
  return { imapHost, imapPort, imapSecure };
};

// The HR users who may open the mailbox. The route checks that each one is an active HR user.
const validateUsers = (input = {}, existing = null) => {
  if (input.userIds === undefined) return existing?.userIds || [];
  const ids = input.userIds;
  if (!Array.isArray(ids) || ids.length > MAX_USERS || ids.some((id) => typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id))) {
    throw fail(400, "Choose who may use this mailbox from the list.");
  }
  return [...new Set(ids)];
};

const incomingChanged = (before, after) => Boolean(after.imapHost) && (
  String(before.imapHost || "").toLowerCase() !== after.imapHost.toLowerCase()
  || Number(before.imapPort) !== after.imapPort
  || (before.imapSecure !== false) !== after.imapSecure);

const loginFailure = (error) =>
  fail(502, `The mail server did not accept this account: ${error.failure?.reason || "the connection check failed"}.`, "SENDER_ACCOUNT_LOGIN_FAILED");

const checkLogin = async (smtp) => {
  await assertMailTargetAllowed({ host: smtp.host, port: smtp.port, kind: "smtp" });
  try {
    await verifyRecruitmentSmtp(smtp);
  } catch (error) {
    if (error.code === "CONFIG_REQUIRED" && smtp.auth === "microsoft") throw fail(400, "Connect this mailbox to Microsoft 365 first.");
    if (error.code === "CONFIG_REQUIRED") throw fail(400, "This account has no usable password. Edit it and enter the password again.");
    throw loginFailure(error);
  }
};

// Adds an account, or changes one. The saved password is kept only while the server, port,
// security mode and address are all unchanged.
// mayAssignUsers: whether this HR user may change who can open the mailbox (mailbox_admin).
export const saveSenderAccount = async (input = {}, { id = null, main, performedBy, mayAssignUsers = true } = {}) => {
  assertCredentialKeyCurrent();
  const record = await readRecord();
  const value = storedValue(record);
  const existing = id ? value.accounts.find((account) => account.id === id) : null;
  if (id && !existing) throw fail(404, "That sending account no longer exists.");
  const auth = String(input.auth ?? existing?.auth ?? "password") === "microsoft" ? "microsoft" : "password";
  const microsoft = auth === "microsoft";
  if (microsoft && existing?.auth !== "microsoft" && !microsoftOAuthConfig().configured) {
    throw fail(400, "Microsoft 365 sign-in is not set up on this server.");
  }
  // A Microsoft 365 mailbox always uses Microsoft's servers, whatever was sent.
  const details = validateDetails(microsoft ? { ...input, ...MICROSOFT_SERVERS } : input);
  if (!existing && value.accounts.length >= maxExtraAccounts()) {
    throw fail(400, `You can add up to ${maxExtraAccounts()} accounts besides the main mailbox. Remove one first.`);
  }
  const incoming = validateIncoming(microsoft ? MICROSOFT_SERVERS : input, existing);
  const userIds = validateUsers(input, existing);
  const before = existing?.userIds || [];
  if (!mayAssignUsers && (userIds.length !== before.length || userIds.some((item) => !before.includes(item)))) {
    throw fail(403, "Only a mailbox administrator can change who may open a mailbox.", "PERMISSION_REQUIRED");
  }
  // A saved password is never pointed at a new incoming server without being entered again.
  if (!microsoft && existing && incomingChanged(existing, incoming) && !String(input.password || "").trim()) {
    throw fail(400, "Enter the app password again when adding or changing the incoming server.", "MAIL_CREDENTIALS_REQUIRED");
  }
  if (sameAddress(details.user, main?.user) || value.accounts.some((account) => account.id !== id && sameAddress(account.user, details.user))) {
    throw fail(400, "That email address is already in the list.");
  }

  const accountId = existing?.id || randomUUID();
  const connected = microsoft && existing?.auth === "microsoft" && Boolean(existing.oauthConnected) && sameAddress(existing.user, details.user);
  let password = "";
  if (!microsoft) {
    const saved = existing && existing.auth !== "microsoft" ? { ...existing, password: readPassword(existing) } : {};
    password = passwordForSavedSettings({
      requested: { ...details, password: input.password }, saved, defaultPort: 465, label: "SMTP",
    });
    if (!password) throw fail(400, "Enter the app password for this account.", "MAIL_CREDENTIALS_REQUIRED");
  }
  const secrets = microsoft
    ? { auth, oauthConnected: connected }
    : { password: encryptSecret(password, loadCredentialKey(), contextFor(accountId)) };

  const smtp = microsoft ? usable({ id: accountId, ...details, auth, oauthConnected: connected }) : { ...details, password };
  // Changing the account email is being sent from: prove the new details work first.
  if (value.activeId === accountId) await checkLogin(smtp);
  else await assertMailTargetAllowed({ host: smtp.host, port: smtp.port, kind: "smtp" });
  if (incoming.imapHost) await assertMailTargetAllowed({ host: incoming.imapHost, port: incoming.imapPort, kind: "imap" });

  const account = { id: accountId, ...details, ...incoming, userIds, ...secrets };
  const accounts = existing
    ? value.accounts.map((item) => (item.id === accountId ? account : item))
    : [...value.accounts, account];
  await writeValue(record, { ...value, accounts });
  if (existing?.auth === "microsoft" && !connected) await forgetMicrosoftToken(accountId);
  await recordChange(existing ? "RECRUITMENT_SENDER_UPDATED" : "RECRUITMENT_SENDER_ADDED", performedBy, {
    accountId, label: details.label, address: details.user, host: details.host, imapHost: incoming.imapHost, userIds, previousUserIds: before,
  });
  return accountId;
};

export const removeSenderAccount = async (id, { performedBy } = {}) => {
  const record = await readRecord();
  const value = storedValue(record);
  const existing = value.accounts.find((account) => account.id === id);
  if (!existing) throw fail(404, "That sending account no longer exists.");
  if (value.activeId === id) throw fail(409, "Email is being sent from this account. Switch to another account before removing it.");
  await writeValue(record, { ...value, accounts: value.accounts.filter((account) => account.id !== id) });
  if (existing.auth === "microsoft") await forgetMicrosoftToken(id);
  await recordChange("RECRUITMENT_SENDER_REMOVED", performedBy, { accountId: id, label: existing.label, address: existing.user });
};

const smtpFor = (id, value, main) => {
  if (id === MAIN_ACCOUNT_ID) return main;
  const account = value.accounts.find((item) => item.id === id);
  if (!account) throw fail(404, "That sending account no longer exists.");
  return usable(account);
};

// Signs in to the account and disconnects. Nothing is sent.
export const testSenderAccount = async (id, { main, checkIncoming } = {}) => {
  const smtp = smtpFor(id, storedValue(await readRecord()), main);
  await checkLogin(smtp);
  const incoming = id !== MAIN_ACCOUNT_ID && smtp.imapHost && checkIncoming ? smtp : null;
  // Sending and receiving are separate results (QA R4-5): an incoming server that cannot be reached does not
  // hide the fact that sending works.
  if (incoming) {
    try {
      await checkIncoming({
        host: incoming.imapHost, port: incoming.imapPort, secure: incoming.imapSecure !== false, user: incoming.user,
        password: incoming.password, getAccessToken: incoming.getAccessToken,
      });
    } catch (error) {
      const reason = String(error?.message || "the incoming server did not accept the connection").replace(/\.$/, "");
      return {
        outgoing: { ok: true, host: smtp.host }, incoming: { ok: false, host: incoming.imapHost, message: reason },
        message: `Sending works: signed in to ${smtp.host} as ${smtp.user}. Incoming mail (${incoming.imapHost}) could not be checked: ${reason}. No email was sent.`,
      };
    }
  }
  return {
    outgoing: { ok: true, host: smtp.host }, incoming: incoming ? { ok: true, host: incoming.imapHost } : null,
    message: `Signed in to ${smtp.host}${incoming ? ` and ${incoming.imapHost}` : ""} as ${smtp.user}. No email was sent.`,
  };
};

// Microsoft 365: the address to sign in at, then what happens when Microsoft sends HR back.
export const startMicrosoftSignIn = async (id, { userId, origin }) => {
  assertCredentialKeyCurrent();
  const account = storedValue(await readRecord()).accounts.find((item) => item.id === id);
  if (!account || account.auth !== "microsoft") throw fail(404, "That Microsoft 365 account no longer exists.");
  return beginMicrosoftSignIn({ accountId: id, address: account.user, userId, origin });
};

export const completeMicrosoftSignIn = async ({ state, code }, { userId, performedBy }) => {
  assertCredentialKeyCurrent();
  const { accountId, address } = await finishMicrosoftSignIn({ state, code, userId });
  const record = await readRecord();
  const value = storedValue(record);
  const account = value.accounts.find((item) => item.id === accountId);
  if (!account || account.auth !== "microsoft" || !sameAddress(account.user, address)) {
    await forgetMicrosoftToken(accountId);
    throw fail(409, "That mailbox was changed while you were signing in. Start again from Email Settings.");
  }
  await writeValue(record, { ...value, accounts: value.accounts.map((item) => (item.id === accountId ? { ...item, oauthConnected: true } : item)) });
  await recordChange("RECRUITMENT_SENDER_MICROSOFT_CONNECTED", performedBy, { accountId, address });
  return address;
};

// Makes an account the one recruitment email is sent from, after proving that it can sign in.
export const activateSenderAccount = async (id, { main, performedBy } = {}) => {
  const record = await readRecord();
  const value = storedValue(record);
  const smtp = smtpFor(id, value, main);
  await checkLogin(smtp);
  await writeValue(record, { ...value, activeId: id });
  await recordChange("RECRUITMENT_SENDER_ACTIVATED", performedBy, { accountId: id, address: smtp.user });
};
