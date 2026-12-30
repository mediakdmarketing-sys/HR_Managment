// Microsoft 365 sign-in (OAuth 2.0 authorization code with PKCE) for additional mailboxes.
// Microsoft no longer accepts a password for IMAP, so such a mailbox is connected once by
// signing in to it, and the mail servers are then given short-lived access tokens.
//
// Off unless MS_OAUTH_CLIENT_ID, MS_OAUTH_CLIENT_SECRET and MS_OAUTH_TENANT are set.
//
// - The sign-in is finished by the HR user who started it, signed in to the app: the page
//   Microsoft returns to posts the code back, so no unauthenticated endpoint accepts it.
// - Each attempt works once and for ten minutes.
// - The account that signed in must be the mailbox's own address.
// - Refresh tokens are stored encrypted with RECRUITMENT_CREDENTIALS_KEY; no token is ever
//   returned by the API or logged.
//
// Collections: mailOAuthStates, mailOAuthTokens (server only; client access is denied).
import { createHash, randomBytes } from "node:crypto";
import { appLinkBase } from "../config/origins.js";
import { decryptSecret, encryptSecret, loadCredentialKey } from "../utils/credentialCrypto.js";

export const MICROSOFT_SERVERS = Object.freeze({
  host: "smtp.office365.com", port: 587, secure: false, imapHost: "outlook.office365.com", imapPort: 993, imapSecure: true,
});
export const CALLBACK_PATH = "/oauth/microsoft";

const SCOPES = "offline_access openid email profile https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send";
const STATE_MS = 10 * 60 * 1000;
const STATE = /^[A-Za-z0-9_-]{43}$/;
// One organisation only: the shared "common" endpoints would accept any Microsoft account.
const TENANT = /^(?!(common|organizations|consumers)$)[A-Za-z0-9.-]{1,100}$/i;

export const microsoftOAuthConfig = (env = process.env) => {
  const clientId = String(env.MS_OAUTH_CLIENT_ID || "").trim();
  const clientSecret = String(env.MS_OAUTH_CLIENT_SECRET || "").trim();
  const tenant = String(env.MS_OAUTH_TENANT || "").trim();
  return { clientId, clientSecret, tenant, configured: Boolean(clientId && clientSecret && TENANT.test(tenant)) };
};

const fail = (statusCode, message, code, temporary = false) => Object.assign(new Error(message), {
  statusCode, code, failure: { category: temporary ? "connection" : "auth", reason: message, temporary },
});
const reconnect = () => fail(502, "The Microsoft 365 sign-in for this mailbox no longer works. Connect it again in Email Settings.", "OAUTH_RECONNECT_REQUIRED");

const requireConfig = () => {
  const config = microsoftOAuthConfig();
  if (!config.configured) throw fail(409, "Microsoft 365 sign-in is not set up on this server.", "OAUTH_NOT_CONFIGURED");
  return config;
};

// Loaded only when used: the modules that merely send email must not open the database.
const database = async () => (await import("../config/firebase.js")).firestore;
const stateContext = (id) => `recruitment-mail:oauth-state:${id}:verifier`;
const tokenContext = (accountId) => `recruitment-mail:sender:${accountId}:oauth`;
const sha256 = (value, encoding = "hex") => createHash("sha256").update(value).digest(encoding);
const endpoint = (tenant, name) => `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/${name}`;
const sameAddress = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

// Access tokens live about an hour; each running instance keeps its own.
const cache = new Map();

const tokenRequest = async (config, parameters) => {
  let response;
  try {
    response = await fetch(endpoint(config.tenant, "token"), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...parameters }),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw fail(502, "Microsoft's sign-in service could not be reached. Try again.", "OAUTH_UNREACHABLE", true);
  }
  const body = await response.json().catch(() => ({}));
  if (response.ok && body.access_token) return body;
  // The error code only; the description can quote the request.
  console.error(`[Microsoft OAuth] token request refused: ${/^[a-z_]{1,60}$/.test(body.error) ? body.error : response.status}`);
  if (response.status >= 500) throw fail(502, "Microsoft's sign-in service is not answering. Try again.", "OAUTH_UNREACHABLE", true);
  throw reconnect();
};

const remember = (accountId, address, body) => cache.set(accountId, {
  address: address.toLowerCase(), token: body.access_token, expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
});

export const forgetMicrosoftToken = async (accountId) => {
  cache.delete(accountId);
  await (await database()).collection("mailOAuthTokens").doc(accountId).delete();
};

// A usable access token for the account, renewed with the stored refresh token when needed.
export const microsoftAccessToken = async (accountId, address) => {
  const config = requireConfig();
  const cached = cache.get(accountId);
  if (cached && cached.address === address.toLowerCase() && cached.expiresAt - 60_000 > Date.now()) return cached.token;
  const reference = (await database()).collection("mailOAuthTokens").doc(accountId);
  const snapshot = await reference.get();
  const stored = snapshot.exists ? snapshot.data() : null;
  if (!stored || !sameAddress(stored.address, address)) throw reconnect();
  let refreshToken;
  try {
    refreshToken = decryptSecret(stored.refreshToken, loadCredentialKey(), tokenContext(accountId));
  } catch {
    throw reconnect();
  }
  const body = await tokenRequest(config, { grant_type: "refresh_token", refresh_token: refreshToken, scope: SCOPES });
  if (body.refresh_token) {
    await reference.update({ refreshToken: encryptSecret(body.refresh_token, loadCredentialKey(), tokenContext(accountId)) });
  }
  remember(accountId, address, body);
  return body.access_token;
};

// The Microsoft sign-in address for one attempt to connect one mailbox.
export const beginMicrosoftSignIn = async ({ accountId, address, userId, origin }) => {
  const config = requireConfig();
  const base = appLinkBase(origin);
  if (!base) throw fail(409, "The app's web address (APP_URL) is not configured on the server.", "APP_URL_NOT_CONFIGURED");
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const redirectUri = `${base}${CALLBACK_PATH}`;
  const id = sha256(state);
  await (await database()).collection("mailOAuthStates").doc(id).set({
    accountId, address, userId, redirectUri,
    verifier: encryptSecret(verifier, loadCredentialKey(), stateContext(id)),
    expiresAt: new Date(Date.now() + STATE_MS).toISOString(),
  });
  const query = new URLSearchParams({
    client_id: config.clientId, response_type: "code", redirect_uri: redirectUri, response_mode: "query", scope: SCOPES,
    state, code_challenge: sha256(verifier, "base64url"), code_challenge_method: "S256", login_hint: address, prompt: "select_account",
  });
  return `${endpoint(config.tenant, "authorize")}?${query}`;
};

// The claims of an ID token received directly from the token endpoint over TLS.
const claimsOf = (idToken) => {
  try {
    return JSON.parse(Buffer.from(String(idToken).split(".")[1], "base64url").toString("utf8"));
  } catch {
    return {};
  }
};

// Exchanges the code and stores the refresh token. Returns which mailbox was connected.
export const finishMicrosoftSignIn = async ({ state, code, userId }) => {
  const config = requireConfig();
  const invalid = () => fail(400, "This sign-in attempt has expired or was already used. Start it again from Email Settings.", "OAUTH_STATE_INVALID");
  if (!STATE.test(String(state || "")) || typeof code !== "string" || !code || code.length > 4096) throw invalid();
  const db = await database();
  const id = sha256(state);
  const reference = db.collection("mailOAuthStates").doc(id);
  const attempt = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists || snapshot.data().userId !== userId) return null;
    transaction.delete(reference);
    return snapshot.data();
  });
  if (!attempt || !(Date.parse(attempt.expiresAt) > Date.now())) throw invalid();

  const body = await tokenRequest(config, {
    grant_type: "authorization_code", code, redirect_uri: attempt.redirectUri, scope: SCOPES,
    code_verifier: decryptSecret(attempt.verifier, loadCredentialKey(), stateContext(id)),
  });
  const claims = claimsOf(body.id_token);
  if (![claims.preferred_username, claims.email].some((value) => sameAddress(value, attempt.address))) {
    throw fail(400, `Sign in as ${attempt.address}. A different Microsoft account was used, so nothing was connected.`, "OAUTH_WRONG_ACCOUNT");
  }
  if (!body.refresh_token) throw fail(502, "Microsoft did not allow lasting access. Check the app's permissions and try again.", "OAUTH_NO_REFRESH");
  await db.collection("mailOAuthTokens").doc(attempt.accountId).set({
    address: attempt.address,
    refreshToken: encryptSecret(body.refresh_token, loadCredentialKey(), tokenContext(attempt.accountId)),
    connectedAt: new Date().toISOString(),
    connectedBy: userId,
  });
  remember(attempt.accountId, attempt.address, body);
  return { accountId: attempt.accountId, address: attempt.address };
};
