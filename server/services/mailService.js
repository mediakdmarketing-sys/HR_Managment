import nodemailer from "nodemailer";
import { resolveMailTestConfig, scrubSecrets, smtpTlsOptions } from "../utils/mailSecurity.js";
import { assertMailTargetAllowed } from "../utils/mailTarget.js";
import { assertEmailAllowed } from "../utils/runtimeEnvironment.js";

// Removes the environment SMTP credentials from error text before it is logged.
export const scrubSmtpError = (message) =>
  scrubSecrets(message, [{ user: process.env.SMTP_USER, password: process.env.SMTP_PASS }]);

// SMTP settings, e.g. Gmail: SMTP_HOST=smtp.gmail.com, SMTP_PORT=465, SMTP_USER=you@gmail.com,
// SMTP_PASS=<16-character app password>.
const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = process.env;
const FROM_NAME = process.env.MAIL_FROM_NAME || "KD Marketing Group HR";
// A mailbox may carry its own display name (QA R4-3); anything unsafe for a header falls back.
export const fromNameFor = (smtp) => {
  const own = String(smtp?.senderName || "").trim();
  return own && own.length <= 80 && !/[\r\n<>"\\]/.test(own) ? own : FROM_NAME;
};

// System mail (password reset, leave and salary links and codes, work report links, HR invitations)
// uses the SMTP_* environment variables when they are all set. Otherwise it uses the account HR
// saved in Settings -> Email, the one recruitment email is sent from.
const environmentReady = () => Boolean(SMTP_HOST && SMTP_USER && SMTP_PASS);

const loadFromSettings = async () => {
  // Imported when needed: recruitmentEmailService imports this module.
  const { loadSavedMailConfig, getRecruitmentSmtpConfig } = await import("./recruitmentEmailService.js");
  await loadSavedMailConfig();
  return getRecruitmentSmtpConfig();
};

let savedMailSource = loadFromSettings;
// For tests.
export const setSavedMailSource = (source) => { savedMailSource = source || loadFromSettings; };

// The saved account, or null when there is none to send from or outgoing email is switched off.
const savedAccount = async () => {
  const smtp = await savedMailSource();
  return smtp?.enabled && usableSmtp(smtp) ? smtp : null;
};

export const isMailConfigured = async () => {
  if (environmentReady()) return true;
  try {
    return Boolean(await savedAccount());
  } catch (error) {
    console.error("Saved email settings could not be read:", error.code || "error");
    return false;
  }
};

let transporter;
// TLS is mandatory for sending too: direct TLS on 465, otherwise STARTTLS is required
// rather than opportunistic, so credentials are never sent over a plaintext connection.
const getTransporter = () => {
  const port = Number(SMTP_PORT) || 465;
  transporter ||= nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    ...smtpTlsOptions({ secure: port === 465 }),
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });
  return transporter;
};

const deliver = async (message) => {
  if (environmentReady()) {
    assertEmailAllowed(SMTP_HOST);
    return getTransporter().sendMail({ from: `"${FROM_NAME}" <${process.env.MAIL_FROM || SMTP_USER}>`, ...message });
  }
  const smtp = await savedAccount();
  if (!smtp) throw Object.assign(new Error("SMTP email delivery is not configured"), { code: "CONFIG_REQUIRED" });
  assertEmailAllowed(smtp.host);
  const auth = await smtpAuth(smtp);
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: Number(smtp.port) || 465,
    ...smtpTlsOptions({ secure: smtp.secure }),
    auth,
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000, logger: false, debug: false,
  });
  try {
    return await transport.sendMail({ from: `"${fromNameFor(smtp)}" <${smtp.user}>`, ...message });
  } catch (error) {
    // Callers log the message, so the saved password is removed from it here.
    const detail = scrubSecrets(error?.message || "delivery failed", [{ user: smtp.user, password: auth.accessToken || auth.pass }]);
    throw Object.assign(new Error(`SMTP delivery failed: ${detail}`), { code: error?.code || "SMTP_DELIVERY_FAILED" });
  } finally {
    transport.close?.();
  }
};

const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);

export const sendPasswordResetMail = async ({ to, name, link }) => {
  return deliver({
    to,
    subject: "Reset your HR Portal password",
    text: `Hello ${name || ""},\n\nWe received a request to reset the password for your HR Portal account (${to}).\n\nSet a new password here (the link expires in 1 hour):\n${link}\n\nIf you didn't ask for this, you can ignore this email; your password stays the same.\n\n${FROM_NAME}`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;background:#f1f5f9;padding:32px 16px">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px;color:#1e293b">
    <h1 style="margin:0 0 16px;font-size:22px">Reset your password</h1>
    <p style="margin:0 0 12px;line-height:1.6">Hello ${escapeHtml(name || "")},</p>
    <p style="margin:0 0 24px;line-height:1.6">We received a request to reset the password for your HR Portal account (<strong>${escapeHtml(to)}</strong>).</p>
    <p style="margin:0 0 24px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:10px">Set a new password</a></p>
    <p style="margin:0 0 12px;font-size:13px;color:#64748b;line-height:1.6">The link expires in 1 hour and can be used once. If the button doesn't work, copy this address into your browser:<br><a href="${escapeHtml(link)}" style="color:#0f766e;word-break:break-all">${escapeHtml(link)}</a></p>
    <p style="margin:24px 0 0;font-size:13px;color:#64748b">If you didn't ask for this, you can ignore this email; your password stays the same.</p>
  </div>
  <p style="text-align:center;font-size:12px;color:#94a3b8;margin-top:16px">${escapeHtml(FROM_NAME)}</p>
</div>`,
  });
};

// The employee's private leave page, and the one-time code that opens it.
export const sendLeaveLinkMail = async ({ to, name, link }) => {
  return deliver({
    to,
    subject: "Your leave request link",
    text: `Hello ${name || ""},\n\nUse your private link to request leave and to see your requests:\n${link}\n\nA one-time code will be emailed to you each time you open it. Do not share this link.\n\n${FROM_NAME}`,
  });
};

export const sendLeaveCodeMail = async ({ to, name, code, minutes }) => {
  return deliver({
    to,
    subject: "Your leave page code",
    text: `Hello ${name || ""},\n\nYour code is ${code}. It works for ${minutes} minutes and once only.\n\nIf you did not ask for it, you can ignore this email.\n\n${FROM_NAME}`,
  });
};

// The employee's private link to check a month's salary statement, and the code that opens it.
export const sendSalaryConfirmationMail = async ({ to, name, period, link, days }) => {
  return deliver({
    to,
    subject: `Please check your salary statement for ${period}`,
    text: `Hello ${name || ""},\n\nYour attendance and salary statement for ${period} is ready to check. Open your private link, then confirm it or report an issue:\n${link}\n\nA one-time code will be emailed to you when you open it. The link works for ${days} days. Do not share it.\n\n${FROM_NAME}`,
  });
};

export const sendSalaryCodeMail = async ({ to, name, code, minutes }) => {
  return deliver({
    to,
    subject: "Your salary statement code",
    text: `Hello ${name || ""},\n\nYour code is ${code}. It works for ${minutes} minutes and once only.\n\nIf you did not ask for it, you can ignore this email.\n\n${FROM_NAME}`,
  });
};

// The employee's private link for sending in one month's work report.
export const sendReportLinkMail = async ({ to, name, link, period, expires }) => {
  return deliver({
    to,
    subject: `Your monthly work report for ${period}`,
    text: `Hello ${name || ""},\n\nPlease upload your work report for ${period} (PDF, up to 5 MB) using your private link:\n${link}\n\nThe link works until ${expires}. It is only for you; please do not forward it.\n\n${FROM_NAME}`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#1e293b;line-height:1.6">
  <p>Hello ${escapeHtml(name || "")},</p>
  <p>Please upload your work report for <strong>${escapeHtml(period)}</strong> (PDF, up to 5 MB) using your private link.</p>
  <p><a href="${escapeHtml(link)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:10px">Upload my report</a></p>
  <p style="font-size:13px;color:#64748b;word-break:break-all">${escapeHtml(link)}</p>
  <p style="font-size:13px;color:#64748b">The link works until ${escapeHtml(expires)}. It is only for you; please do not forward it.</p>
  <p>${escapeHtml(FROM_NAME)}</p>
</div>`,
  });
};

const GENERIC_FAILURE = "Email provider delivery failed";
const CONNECTION_CODES = new Set(["ECONNECTION", "ETIMEDOUT", "ESOCKET", "ECONNREFUSED", "ECONNRESET", "EDNS", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH"]);

/**
 * Why an SMTP send failed, as a fixed sentence chosen from the SMTP status codes only. The
 * server's free-text reply is never included (it can quote addresses or credentials).
 * Returns { category, reason, smtpCode, temporary }.
 */
export const describeSmtpFailure = (error) => {
  const responseCode = Number(error?.responseCode) || Number(String(error?.response || error?.message || "").match(/^\s*([245]\d\d)\b/)?.[1]) || null;
  const enhanced = String(error?.response || error?.message || "").match(/\b([245]\.\d{1,3}\.\d{1,3})\b/)?.[1] || null;
  const smtpCode = [responseCode, enhanced].filter(Boolean).join(" ") || null;
  const code = String(error?.code || "");
  const command = String(error?.command || "").toUpperCase();
  const suffix = smtpCode ? ` (SMTP ${smtpCode})` : code ? ` (${code})` : "";
  const result = (category, text, temporary = false) => ({ category, reason: `${text}${suffix}`, smtpCode, temporary });

  // 4xx replies are temporary even during login (e.g. Gmail "454 4.7.0 Too many login attempts").
  if (responseCode >= 400 && responseCode < 500) {
    return result("temporary", "The mail server temporarily refused the email (for example a sending limit). Try again later", true);
  }
  if (code === "EAUTH" || [530, 534, 535].includes(responseCode) || enhanced?.startsWith("5.7.8")) {
    return result("auth", "The mail server refused the login. Check the SMTP user and app password in Email Settings");
  }
  if (code === "ETLS" || /certificate|self.signed|TLS/i.test(code)) {
    return result("tls", "A secure connection to the mail server could not be made (TLS or certificate problem)");
  }
  if (CONNECTION_CODES.has(code)) {
    return result("connection", "The mail server could not be reached or stopped responding. Try again", true);
  }
  if (code === "EENVELOPE" || command.startsWith("RCPT") || ([550, 551, 553].includes(responseCode) && (!enhanced || enhanced.startsWith("5.1")))) {
    return result("recipient", "The recipient's mail server rejected the address; it may not exist or may be mistyped");
  }
  if (responseCode === 552 || responseCode === 554 || enhanced?.startsWith("5.7")) {
    return result("policy", "The mail server rejected the message (content or sending policy)");
  }
  return result("unknown", GENERIC_FAILURE);
};

// A password, or for a Microsoft 365 account a fresh access token.
const smtpAuth = async (smtp) => (smtp.getAccessToken
  ? { type: "OAuth2", user: smtp.user, accessToken: await smtp.getAccessToken() }
  : { user: smtp.user, pass: smtp.password });
const usableSmtp = (smtp) => Boolean(smtp?.host && smtp.user && (smtp.password || smtp.getAccessToken));

// Sends recruitment mail through the given SMTP account (normally the saved recruitment
// mailbox from getRecruitmentSmtpConfig). TLS is mandatory and certificates are verified;
// protocol logging stays off and any error is scrubbed of the credentials before it is
// rethrown. The From address is the authenticated mailbox, as most providers require.
// messageId / inReplyTo / references are optional threading headers; callers must pass
// only real <local@domain> Message-IDs.
// `bcc` (one address) is used by the bulk interview email: To is the company address and the
// single candidate is in BCC, so no candidate address appears in To or CC.
export const sendRecruitmentMail = async ({ to, bcc, subject, text, smtp, messageId, inReplyTo, references }) => {
  if (!usableSmtp(smtp)) {
    throw Object.assign(new Error("SMTP email delivery is not configured"), { code: "CONFIG_REQUIRED" });
  }
  assertEmailAllowed(smtp.host);
  const auth = await smtpAuth(smtp);
  const credentials = [{ user: smtp.user, password: auth.accessToken || auth.pass }];
  const mailTransport = nodemailer.createTransport({
    host: smtp.host,
    port: Number(smtp.port) || 465,
    ...smtpTlsOptions({ secure: smtp.secure }),
    auth,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
    logger: false,
    debug: false,
  });
  try {
    const info = await mailTransport.sendMail({
      from: `"${fromNameFor(smtp)}" <${smtp.user}>`,
      to,
      // Sent from an additional account: replies go to the recruitment inbox.
      ...(smtp.replyTo && smtp.replyTo !== smtp.user ? { replyTo: smtp.replyTo } : {}),
      ...(bcc ? { bcc } : {}),
      subject,
      text,
      ...(messageId ? { messageId } : {}),
      ...(inReplyTo ? { inReplyTo } : {}),
      ...(references?.length ? { references } : {}),
    });
    return { messageId: info?.messageId || messageId || null };
  } catch (error) {
    const detail = scrubSecrets(error?.message || "delivery failed", credentials);
    const failure = describeSmtpFailure(error);
    throw Object.assign(new Error(`SMTP delivery failed: ${detail}`), {
      code: error?.code || "SMTP_DELIVERY_FAILED",
      // Safe to store and show: a fixed sentence plus status codes, never the server's text.
      failure,
    });
  } finally {
    mailTransport.close?.();
  }
};

// Logs in to the given (saved recruitment) SMTP account and disconnects; sends nothing.
// Throws with a safe reason (describeSmtpFailure) when the login or connection fails.
export const verifyRecruitmentSmtp = async (smtp) => {
  if (!usableSmtp(smtp)) {
    throw Object.assign(new Error("SMTP email delivery is not configured"), { code: "CONFIG_REQUIRED" });
  }
  const auth = await smtpAuth(smtp);
  const mailTransport = nodemailer.createTransport({
    host: smtp.host,
    port: Number(smtp.port) || 465,
    ...smtpTlsOptions({ secure: smtp.secure }),
    auth,
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000, logger: false, debug: false,
  });
  try {
    await mailTransport.verify();
    return { host: smtp.host, port: Number(smtp.port) || 465, user: smtp.user };
  } catch (error) {
    throw Object.assign(new Error("SMTP connection check failed"), { code: error?.code || "SMTP_CHECK_FAILED", failure: describeSmtpFailure(error) });
  } finally {
    mailTransport.close?.();
  }
};

// Verifies SMTP login. Callers pass a configuration already resolved with
// resolveMailTestConfig; the environment password is likewise only used for the
// environment's own SMTP host and user. Protocol logging stays off (nodemailer's
// logger/debug output includes the AUTH exchange) and errors are scrubbed of credentials.
export const testSmtpConnection = async (customConfig = {}) => {
  const { host, port, secure, user, password } = resolveMailTestConfig({
    requested: customConfig,
    saved: {
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: Number(SMTP_PORT || 465) === 465,
      user: SMTP_USER,
      password: SMTP_PASS,
    },
    defaultPort: 465,
    label: "SMTP",
  });
  await assertMailTargetAllowed({ host, port, kind: "smtp" });
  const credentials = [{ user, password }];

  console.log(`[SMTP Test] Testing connection to ${host}:${port} (secure=${secure})`);

  const testTransporter = nodemailer.createTransport({
    host,
    port,
    ...smtpTlsOptions({ secure }),
    auth: { user, pass: password },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 10000,
    logger: false,
    debug: false,
  });

  try {
    await testTransporter.verify();
    console.log(`[SMTP Test] Verified SMTP connection to ${host}:${port}`);

    return {
      success: true,
      host,
      port,
      user,
      secure,
      message: `SMTP connection to ${host}:${port} verified successfully`,
    };
  } catch (error) {
    const detail = scrubSecrets(error.message || error.code || "Connection timeout", credentials);
    console.error(`[SMTP Test Error] ${host}:${port} code=${error.code || "unknown"} ${detail}`);
    throw new Error(`SMTP connection test failed (${host}:${port}): ${detail}`);
  } finally {
    testTransporter.close();
  }
};

// A new HR user sets their own password from this link; no password is ever sent.
export const sendHrInviteMail = async ({ to, name, link, loginLink }) => {
  return deliver({
    to,
    subject: "Your HR Portal access",
    text: `Hello ${name || ""},\n\nYou have been given HR access to the HR Portal (${to}).\n\nSet your password here (the link expires in 1 hour):\n${link}\n\nThen sign in at ${loginLink}\nIf the link has expired, choose "Forgot Password?" on that page.\n\n${FROM_NAME}`,
  });
};

export const sendHrAccessNoticeMail = async ({ to, name, title, message }) => {
  return deliver({
    to,
    subject: `HR Portal: ${title}`,
    text: `Hello ${name || ""},\n\n${message}\n\nIf you did not expect this, check Settings > Security & Permissions.\n\n${FROM_NAME}`,
  });
};
