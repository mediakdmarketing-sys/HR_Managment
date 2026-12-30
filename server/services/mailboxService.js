/**
 * Reading and writing mail from the configured mailboxes.
 *
 * - The main recruitment mailbox is shared by HR (its applications are also filed by the intake).
 *   Every other mailbox is open only to the HR users listed on its account.
 * - Mail is fetched from the server when it is asked for and is not copied into the database.
 *   The inbox is opened read-only, so nothing is marked, moved or deleted.
 * - Messages are returned as plain text; no HTML from a sender reaches the browser. Attachments
 *   are only ever downloaded.
 * - A reply is sent from the mailbox that holds the message.
 * - Passwords stay on the server and are removed from any error text.
 * - A message holding a password-reset or private upload link is not opened here: the mailbox that
 *   sends those keeps copies, and reading them would let one user act as another.
 */
import { ImapFlow } from "imapflow";
import MailComposer from "nodemailer/lib/mail-composer/index.js";
import { simpleParser } from "mailparser";
import { writeAuditEntry } from "./auditService.js";
import { sendRecruitmentMail } from "./mailService.js";
import { getMainSmtpConfig, getRecruitmentMailConfig } from "./recruitmentEmailService.js";
import { loadedSenderAccounts, MAIN_ACCOUNT_ID } from "./senderAccounts.js";
import { imapTlsOptions, isSingleEmailAddress, scrubSecrets } from "../utils/mailSecurity.js";
import { assertMailTargetAllowed } from "../utils/mailTarget.js";

export const PAGE_SIZE = 25;
const MAX_MESSAGE_BYTES = 25 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const MAX_TEXT = 100_000;
const MAX_BODY = 50_000;
const MAX_SUBJECT = 200;
const MESSAGE_ID = /^<[^<>\s]{1,900}>$/;
// Links that let whoever holds them act as someone else.
const PRIVATE_LINK = /oobCode=|\/reset-password\?|\/__\/auth\/action|report-upload#t=/i;

const fail = (statusCode, message, code = "MAILBOX_ERROR") => Object.assign(new Error(message), { statusCode, code });
const noMailbox = () => fail(404, "Mailbox not found.", "MAILBOX_NOT_FOUND");
const noMessage = () => fail(404, "That message is no longer in this mailbox.", "MESSAGE_NOT_FOUND");
const oneLine = (value) => String(value || "").replace(/[\r\n\u0000]+/g, " ").trim();
const lower = (value) => String(value || "").trim().toLowerCase();

const mainMailbox = () => {
  const imap = getRecruitmentMailConfig();
  const smtp = getMainSmtpConfig();
  return {
    id: MAIN_ACCOUNT_ID,
    label: "Main recruitment mailbox",
    address: imap.user || smtp.user,
    main: true,
    imap: imap.host && imap.user && imap.password ? { host: imap.host, port: imap.port, secure: imap.secure, user: imap.user, password: imap.password } : null,
    smtp: smtp.enabled !== false && smtp.host && smtp.user && smtp.password ? { host: smtp.host, port: smtp.port, secure: smtp.secure, user: smtp.user, password: smtp.password } : null,
  };
};

// A password, or for a Microsoft 365 account a way to get an access token; null when neither.
const secretOf = (account) => {
  if (account.password) return { password: account.password };
  return account.getAccessToken ? { getAccessToken: account.getAccessToken } : null;
};

// A name that is really an address ("HR@10xlandscaping") reads badly in the mailbox switcher; when the account
// has a company or sender name, that is shown instead (QA U-5). Any other name is left as typed.
export const friendlyMailboxLabel = (account) => {
  const label = String(account.label || "").trim();
  const looksLikeAddress = /^[^@\s]+@[^@\s]*$/.test(label);
  return looksLikeAddress ? (String(account.companyName || account.senderName || "").trim() || label) : label;
};

const otherMailbox = (account) => ({
  id: account.id,
  label: friendlyMailboxLabel(account),
  address: account.user,
  main: false,
  imap: account.imapHost && secretOf(account) ? { host: account.imapHost, port: account.imapPort, secure: account.imapSecure !== false, user: account.user, ...secretOf(account) } : null,
  // Switching outgoing email off in the settings stops every account.
  smtp: getMainSmtpConfig().enabled !== false && secretOf(account) ? { host: account.host, port: account.port, secure: account.secure !== false, user: account.user, ...secretOf(account) } : null,
});

const mayOpen = (account, user) => Array.isArray(account.userIds) && account.userIds.includes(user.id);
const mailboxesOf = (user) => [mainMailbox(), ...loadedSenderAccounts().filter((account) => mayOpen(account, user)).map(otherMailbox)];

export const allowedMailboxIdsForUser = (user) => mailboxesOf(user).map((mailbox) => mailbox.id);
export const canOpenMailbox = (id, user) => allowedMailboxIdsForUser(user).includes(id);

export const listMailboxes = (user) => mailboxesOf(user).map(({ id, label, address, main, imap, smtp }) => ({
  id, label, address, main, canReceive: Boolean(imap), canSend: Boolean(smtp),
}));

// A mailbox the user may not open is answered exactly like one that does not exist.
const mailboxFor = (id, user) => mailboxesOf(user).find((mailbox) => mailbox.id === id) || (() => { throw noMailbox(); })();

const incomingOf = (mailbox) => {
  if (!mailbox.imap) throw fail(409, "Incoming mail is not set up for this mailbox. Add its IMAP server and password in Email Settings.", "MAILBOX_NOT_CONNECTED");
  return mailbox.imap;
};
const outgoingOf = (mailbox) => {
  if (!mailbox.smtp) throw fail(409, "Sending is not set up for this mailbox, or outgoing email is switched off.", "MAILBOX_NOT_CONNECTED");
  return mailbox.smtp;
};

/** Signs in, runs `work` and always disconnects. */
export const withImap = async (imap, work) => {
  await assertMailTargetAllowed({ host: imap.host, port: imap.port, kind: "imap" });
  const accessToken = imap.getAccessToken ? await imap.getAccessToken() : null;
  const client = new ImapFlow({
    host: imap.host,
    port: Number(imap.port),
    ...imapTlsOptions(imap),
    auth: accessToken ? { user: imap.user, accessToken } : { user: imap.user, pass: imap.password },
    logger: false,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 45000,
  });
  // Late socket errors are emitted as events; without a listener they would stop the process.
  client.on?.("error", () => {});
  let connected = false;
  try {
    await client.connect();
    connected = true;
    return await work(client);
  } catch (error) {
    if (error.statusCode) throw error;
    console.error("[Mailbox] incoming mail failed:", scrubSecrets(error?.message || "unknown", [{ user: imap.user, password: accessToken || imap.password }]));
    if (error.authenticationFailed) throw fail(502, "The mail server did not accept the login for this mailbox. Check its app password in Email Settings.", "MAILBOX_AUTH_FAILED");
    throw fail(502, "The mail server could not be reached or stopped responding. Try again.", "MAILBOX_UNREACHABLE");
  } finally {
    if (connected) await client.logout().catch(() => {});
    else client.close?.();
  }
};

export const checkIncoming = (imap) => withImap(imap, async (client) => { await client.mailboxOpen("INBOX", { readOnly: true }); });

const sentPathOf = async (client) => (await client.list()).find((box) => box.specialUse === "\\Sent")?.path || null;
const openFolder = async (client, folder) => {
  if (folder !== "sent") return client.mailboxOpen("INBOX", { readOnly: true });
  const path = await sentPathOf(client);
  if (!path) throw fail(404, "This mailbox has no Sent folder.");
  return client.mailboxOpen(path, { readOnly: true });
};

const person = (entry) => ({ name: oneLine(entry?.name).slice(0, 120), address: oneLine(entry?.address).slice(0, 254) });
const summary = (message, folder) => ({
  uid: message.uid,
  folder,
  subject: oneLine(message.envelope?.subject).slice(0, 300),
  from: person(message.envelope?.from?.[0]),
  to: (message.envelope?.to || []).slice(0, 10).map(person),
  date: new Date(message.envelope?.date || message.internalDate || 0).toISOString(),
  seen: Boolean(message.flags?.has?.("\\Seen")),
});
const newestFirst = (a, b) => b.date.localeCompare(a.date);
const SUMMARY = { uid: true, envelope: true, flags: true, internalDate: true };
const fetchAll = async (client, range, options) => {
  const found = [];
  for await (const message of client.fetch(range, SUMMARY, options)) found.push(message);
  return found;
};

export const listMessages = async (id, user, { page = 1, search = "", folder = "inbox" } = {}) => {
  const mailbox = mailboxFor(id, user);
  const current = Math.min(Math.max(Math.trunc(Number(page)) || 1, 1), 400);
  const text = oneLine(search).slice(0, 100);
  return withImap(incomingOf(mailbox), async (client) => {
    const opened = await openFolder(client, folder);
    let total = opened.exists || 0;
    let messages = [];
    if (text) {
      const uids = (await client.search({ or: [{ subject: text }, { from: text }, { to: text }] }, { uid: true })) || [];
      total = uids.length;
      const end = total - (current - 1) * PAGE_SIZE;
      if (end > 0) messages = await fetchAll(client, uids.slice(Math.max(0, end - PAGE_SIZE), end).join(","), { uid: true });
    } else {
      const end = total - (current - 1) * PAGE_SIZE;
      if (end > 0) messages = await fetchAll(client, `${Math.max(1, end - PAGE_SIZE + 1)}:${end}`);
    }
    return { mailboxId: mailbox.id, page: current, pageSize: PAGE_SIZE, total, messages: messages.map((message) => summary(message, folder)).sort(newestFirst) };
  });
};

const uidOf = (value) => {
  const uid = Number(value);
  if (!Number.isInteger(uid) || uid < 1) throw noMessage();
  return String(uid);
};

// The whole message from the open folder, refused when it is too large to handle here.
const readSource = async (client, uid) => {
  const meta = await client.fetchOne(uid, { size: true }, { uid: true });
  if (!meta) throw noMessage();
  if (meta.size > MAX_MESSAGE_BYTES) throw fail(413, "This message is too large to open here. Open it in the mailbox itself.");
  const message = await client.fetchOne(uid, { source: true }, { uid: true });
  if (!message?.source) throw noMessage();
  const parsed = await simpleParser(message.source, { skipImageLinks: true });
  const parts = [parsed.text, parsed.html, ...(parsed.attachments || [])
    .filter((attachment) => /^(message\/|text\/)/i.test(attachment.contentType || ""))
    .map((attachment) => attachment.content.toString("utf8"))];
  if (parts.some((part) => PRIVATE_LINK.test(String(part || "")))) {
    throw fail(403, "This message holds a private sign-in or upload link, so it can only be opened in the mailbox itself.", "MESSAGE_PROTECTED");
  }
  return parsed;
};

const fileNameOf = (attachment, index) =>
  oneLine(attachment.filename).replace(/[\\/:*?"<>|]/g, "_").slice(-120) || `attachment-${index + 1}`;
const addresses = (field) => (field?.value || []).slice(0, 20).map(person);
const baseSubject = (subject) => oneLine(subject).replace(/^((re|fw|fwd)\s*:\s*)+/i, "").slice(0, 200);

// The other messages with this person under the same subject, in the inbox and the Sent folder.
const conversationFor = async (client, mailbox, message) => {
  const subject = baseSubject(message.subject);
  const mine = lower(mailbox.address);
  const sender = lower(message.from?.value?.[0]?.address);
  const other = sender === mine ? lower(message.to?.value?.[0]?.address) : sender;
  if (!subject || !other) return [];
  const found = [];
  const look = async (folder, query) => {
    await openFolder(client, folder);
    const uids = (await client.search(query, { uid: true })) || [];
    if (uids.length) found.push(...(await fetchAll(client, uids.slice(-20).join(","), { uid: true })).map((item) => summary(item, folder)));
  };
  try {
    await look("inbox", { from: other, subject });
    await look("sent", { to: other, subject });
  } catch {
    // The message itself is still shown if the server cannot search or has no Sent folder.
  }
  return found.sort((a, b) => a.date.localeCompare(b.date));
};

const record = (action, user, details) =>
  writeAuditEntry("adminAuditLog", { action, performedBy: user.name || user.email || user.id, actorUid: user.uid || user.id, details });

// A message the mailbox sent is followed up to whom it was sent; otherwise back to the sender.
const replyAddressOf = (mailbox, message) => {
  const fromSelf = lower(message.from?.value?.[0]?.address) === lower(mailbox.address);
  const target = fromSelf ? message.to?.value?.[0] : (message.replyTo?.value?.[0] || message.from?.value?.[0]);
  const address = String(target?.address || "").trim();
  return isSingleEmailAddress(address) ? address : "";
};

export const readMessage = async (id, user, uid, { folder = "inbox" } = {}) => {
  const mailbox = mailboxFor(id, user);
  const wanted = uidOf(uid);
  const result = await withImap(incomingOf(mailbox), async (client) => {
    await openFolder(client, folder);
    const parsed = await readSource(client, wanted);
    return {
      mailboxId: mailbox.id,
      uid: Number(wanted),
      folder,
      subject: oneLine(parsed.subject).slice(0, 300),
      from: addresses(parsed.from)[0] || { name: "", address: "" },
      // Where a reply would go (the sender can ask for another address), shown before sending.
      replyAddress: replyAddressOf(mailbox, parsed),
      to: addresses(parsed.to),
      cc: addresses(parsed.cc),
      date: parsed.date ? parsed.date.toISOString() : null,
      // mailparser turns an HTML-only message into text; the HTML itself is never sent on.
      text: String(parsed.text || "").slice(0, MAX_TEXT),
      attachments: (parsed.attachments || []).map((attachment, index) => ({
        index, fileName: fileNameOf(attachment, index), contentType: oneLine(attachment.contentType).slice(0, 100), size: attachment.size || attachment.content?.length || 0,
      })),
      conversation: await conversationFor(client, mailbox, parsed),
    };
  });
  await record("MAILBOX_MESSAGE_OPENED", user, { mailboxId: mailbox.id, folder, uid: result.uid });
  return result;
};

export const readAttachment = async (id, user, uid, index, { folder = "inbox" } = {}) => {
  const mailbox = mailboxFor(id, user);
  const wanted = uidOf(uid);
  const file = await withImap(incomingOf(mailbox), async (client) => {
    await openFolder(client, folder);
    const parsed = await readSource(client, wanted);
    const position = Number(index);
    const attachment = Number.isInteger(position) ? parsed.attachments?.[position] : null;
    if (!attachment) throw fail(404, "That attachment was not found.");
    if (attachment.content.length > MAX_ATTACHMENT_BYTES) throw fail(413, "This attachment is too large to download here.");
    return { bytes: attachment.content, fileName: fileNameOf(attachment, position) };
  });
  await record("MAILBOX_ATTACHMENT_DOWNLOADED", user, { mailboxId: mailbox.id, folder, uid: Number(wanted), fileName: file.fileName });
  return file;
};

const textOf = (value) => {
  const text = String(value ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) throw fail(400, "Write a message first.");
  if (text.length > MAX_BODY) throw fail(400, `The message can be up to ${MAX_BODY} characters.`);
  return text;
};

// Gmail files what it sends by itself; other servers need the copy put into Sent.
const keepCopy = async (mailbox, message) => {
  if (!mailbox.imap || /(^|\.)(gmail|googlemail)\.com$/i.test(mailbox.smtp.host)) return true;
  try {
    const raw = await new MailComposer({ from: mailbox.smtp.user, ...message }).compile().build();
    await withImap(mailbox.imap, async (client) => {
      const path = await sentPathOf(client);
      if (path) await client.append(path, raw, ["\\Seen"]);
    });
    return true;
  } catch {
    return false;
  }
};

const deliver = async (mailbox, user, message, action, details) => {
  const smtp = outgoingOf(mailbox);
  await assertMailTargetAllowed({ host: smtp.host, port: smtp.port, kind: "smtp" });
  let sent;
  try {
    sent = await sendRecruitmentMail({ ...message, smtp });
  } catch (error) {
    if (error.code === "OUTBOUND_BLOCKED") throw fail(409, error.failure.reason, "OUTBOUND_BLOCKED");
    throw fail(502, `The email was not sent: ${error.failure?.reason || "the mail server refused it"}.`, "MAILBOX_SEND_FAILED");
  }
  const copied = await keepCopy(mailbox, { ...message, messageId: sent.messageId || undefined });
  await record(action, user, { mailboxId: mailbox.id, to: message.to, ...details });
  return { from: mailbox.address, to: message.to, savedToSent: copied };
};

export const sendNewMessage = async (id, user, { to, subject, text } = {}) => {
  const mailbox = mailboxFor(id, user);
  const recipient = String(to || "").trim();
  if (!isSingleEmailAddress(recipient)) throw fail(400, "Enter one recipient email address.");
  const title = oneLine(subject);
  if (!title || title.length > MAX_SUBJECT) throw fail(400, `Give the email a subject of up to ${MAX_SUBJECT} characters.`);
  return deliver(mailbox, user, { to: recipient, subject: title, text: textOf(text) }, "MAILBOX_EMAIL_SENT", {});
};

export const replyToMessage = async (id, user, uid, { text, folder = "inbox" } = {}) => {
  const mailbox = mailboxFor(id, user);
  const wanted = uidOf(uid);
  const body = textOf(text);
  outgoingOf(mailbox);
  const original = await withImap(incomingOf(mailbox), async (client) => {
    await openFolder(client, folder);
    return readSource(client, wanted);
  });
  const recipient = replyAddressOf(mailbox, original);
  if (!recipient) throw fail(400, "This message has no address that can be replied to.");
  const subject = oneLine(original.subject).slice(0, MAX_SUBJECT) || "(no subject)";
  const messageId = MESSAGE_ID.test(original.messageId || "") ? original.messageId : null;
  const references = [...[original.references || []].flat(), messageId].filter((item) => MESSAGE_ID.test(item || "")).slice(-20);
  return deliver(mailbox, user, {
    to: recipient,
    subject: /^re\s*:/i.test(subject) ? subject : `Re: ${subject}`,
    text: body,
    ...(messageId ? { inReplyTo: messageId } : {}),
    ...(references.length ? { references } : {}),
  }, "MAILBOX_REPLY_SENT", { uid: Number(wanted) });
};
