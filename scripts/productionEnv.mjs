// Checks the production settings file (server/.env.<projectId>) before it is staged for deploy.
// Only variable NAMES and yes/no results are ever reported, never a value.

// Names Firebase reserves for Cloud Functions: a file that contains them cannot be deployed.
const RESERVED_PREFIX = /^(FIREBASE_|GOOGLE_|X_GOOGLE_|EXT_|GCLOUD_|GCP_)/;
const RESERVED_NAMES = new Set(["PORT", "K_SERVICE", "K_REVISION", "K_CONFIGURATION", "FUNCTION_TARGET", "FUNCTION_SIGNATURE_TYPE", "FUNCTION_NAME", "FUNCTION_REGION", "FUNCTIONS_EMULATOR"]);
// Present in the local development file but unused (or unwanted) in production.
const UNUSED = new Set(["JWT_SECRET", "DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD", "DOTENV_CONFIG_PATH", "RECRUITMENT_TEST_BATCH_ID"]);

export const parseEnvFile = (text) => {
  const values = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (match) values.set(match[1], match[2].trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1"));
  }
  return values;
};

const isValidCredentialKey = (value) =>
  /^[0-9a-f]{64}$/i.test(value) || (/^[A-Za-z0-9+/]+={0,2}$/.test(value) && Buffer.from(value, "base64").length === 32);

// Links that are emailed are built on APP_URL, so it must be exactly the app's public address.
const checkAddresses = (values, warnings) => {
  const address = String(values.get("APP_URL") || "").trim();
  if (!address) return;
  let url = null;
  try { url = new URL(address); } catch { /* reported below */ }
  if (!url || url.protocol !== "https:") warnings.push("APP_URL is not an https address, so it is ignored for emailed links.");
  else if (url.pathname !== "/" || url.search || url.hash) warnings.push("APP_URL should be the address alone, without a path, query or #.");
  else if (/^(localhost|127\.|\[::1\])/i.test(url.hostname)) warnings.push("APP_URL points at this computer; recipients could not open the links.");
};

// The system mailbox sends password-reset and private upload links.
const checkSystemEmail = (values, warnings) => {
  const set = ["SMTP_HOST", "SMTP_USER", "SMTP_PASS"].filter((name) => values.get(name));
  if (!set.length) warnings.push("SMTP_HOST, SMTP_USER and SMTP_PASS are empty: the app sends no password-reset or upload-link email of its own.");
  else if (set.length < 3) warnings.push(`System email is half set up: ${["SMTP_HOST", "SMTP_USER", "SMTP_PASS"].filter((name) => !set.includes(name)).join(", ")} missing.`);
  const port = String(values.get("SMTP_PORT") || "").trim();
  if (port && !["25", "465", "587", "2525"].includes(port)) warnings.push("SMTP_PORT is not a mail port (465 or 587 are usual).");
  const host = String(values.get("SMTP_HOST") || "").trim();
  if (host && /[\s/\\@:]/.test(host)) warnings.push("SMTP_HOST should be a server name only, such as smtp.example.com.");
};

const checkOptionalFeatures = (values, errors, warnings) => {
  const identity = values.get("IDENTITY_ENCRYPTION_KEY");
  if (!identity) warnings.push("IDENTITY_ENCRYPTION_KEY is empty: identity numbers cannot be saved.");
  else if (!isValidCredentialKey(identity)) errors.push("IDENTITY_ENCRYPTION_KEY is not 32 bytes as 64 hex characters or base64.");
  else if (identity === values.get("RECRUITMENT_CREDENTIALS_KEY")) errors.push("IDENTITY_ENCRYPTION_KEY must not be the same as RECRUITMENT_CREDENTIALS_KEY.");
  if (String(values.get("REQUIRE_MFA") || "").toLowerCase() === "true") {
    warnings.push("REQUIRE_MFA=true: HR users without two-step verification are refused. Turn on TOTP in Identity Platform and enrol everyone first.");
  }
  const microsoft = ["MS_OAUTH_CLIENT_ID", "MS_OAUTH_CLIENT_SECRET", "MS_OAUTH_TENANT"].filter((name) => values.get(name));
  if (microsoft.length && microsoft.length < 3) warnings.push("Microsoft 365 sign-in needs MS_OAUTH_CLIENT_ID, MS_OAUTH_CLIENT_SECRET and MS_OAUTH_TENANT together.");
  if (/^(common|organizations|consumers)$/i.test(values.get("MS_OAUTH_TENANT") || "")) warnings.push("MS_OAUTH_TENANT must be your organisation's tenant, not a shared endpoint.");
  const limit = values.get("MAIL_ACCOUNT_LIMIT");
  if (limit && !(Number.isInteger(Number(limit)) && Number(limit) >= 3 && Number(limit) <= 20)) warnings.push("MAIL_ACCOUNT_LIMIT must be 3 to 20; 3 is used instead.");
  if (values.get("CLAMAV_HOST")) warnings.push("CLAMAV_HOST is set: uploads are refused whenever the scanner cannot be reached.");
};

export const checkProductionEnv = (text, { hrDataConfirmed = false } = {}) => {
  const values = parseEnvFile(text);
  const errors = [];
  const warnings = [];
  for (const name of values.keys()) {
    if (RESERVED_PREFIX.test(name) || RESERVED_NAMES.has(name)) errors.push(`${name} is reserved by Firebase and cannot be set here (remove the line).`);
    else if (UNUSED.has(name)) warnings.push(`${name} is not used in production; remove it.`);
  }
  const filled = (name) => Boolean(values.get(name));
  if (String(values.get("OPENROUTER_ALLOW_HR_DATA") || "").toLowerCase() === "true" && !hrDataConfirmed) {
    errors.push("OPENROUTER_ALLOW_HR_DATA=true would send HR records to OpenRouter. It must stay false unless management has approved it (set HRMS_CONFIRM_HR_DATA=yes to override).");
  }
  if (String(values.get("CHAT_PROVIDER") || "").toLowerCase() === "gemini") warnings.push("CHAT_PROVIDER=gemini: the chat would use Gemini for portal help only; HR records are never sent to it.");
  if (!filled("RECRUITMENT_CREDENTIALS_KEY")) warnings.push("RECRUITMENT_CREDENTIALS_KEY is empty: the saved mailbox passwords cannot be decrypted. It must be the same value as in the development file.");
  else if (!isValidCredentialKey(values.get("RECRUITMENT_CREDENTIALS_KEY"))) errors.push("RECRUITMENT_CREDENTIALS_KEY is not 32 bytes as 64 hex characters or base64.");
  if (!filled("STORAGE_BUCKET")) warnings.push("STORAGE_BUCKET is empty: the storage bucket will be taken from the project (usually correct).");
  for (const [key, secret] of [["GHL_TOKEN", "GHL_LOCATION_ID"], ["GHL_LOCATION_ID", "GHL_TOKEN"]]) {
    if (filled(key) && !filled(secret)) warnings.push(`${key} is set but ${secret} is not: SMS stays "Not configured".`);
  }
  if (![values.get("APP_URL"), ...String(values.get("CLIENT_URL") || "").split(",")].some((url) => String(url || "").trim().startsWith("https://"))) {
    warnings.push("Neither APP_URL nor CLIENT_URL is an https address: password reset emails cannot be sent.");
  }
  checkAddresses(values, warnings);
  checkSystemEmail(values, warnings);
  checkOptionalFeatures(values, errors, warnings);
  return { names: [...values.keys()], errors, warnings };
};
