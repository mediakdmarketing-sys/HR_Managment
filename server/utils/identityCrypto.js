// Encryption at rest for identity numbers (Aadhaar, NIC, passport), AES-256-GCM.
// New numbers are encrypted only with IDENTITY_ENCRYPTION_KEY (32 random bytes as 64 hex
// characters or base64), a key used for nothing else and kept for as long as the data is. Each
// value is bound to its employee, so a ciphertext copied onto another record cannot be read.
// Numbers saved earlier stay readable: plain text, or encrypted with the mail-password key
// (RECRUITMENT_CREDENTIALS_KEY) by a build that used it when no identity key was set.
// scripts/encryptIdentityNumbers.mjs moves both to the identity key.
import { decryptSecret, encryptSecret, isEncryptedSecret, loadCredentialKey } from "./credentialCrypto.js";

const contextFor = (employeeId) => `identity:${employeeId}:number`;

const unavailable = (message) => Object.assign(new Error(message), { statusCode: 503, code: "IDENTITY_KEY_UNAVAILABLE" });

const keyFrom = (value) => {
  try {
    return loadCredentialKey(String(value || "").trim());
  } catch {
    return null;
  }
};

export const identityKey = (env = process.env) => {
  const own = String(env.IDENTITY_ENCRYPTION_KEY || "").trim();
  const key = keyFrom(own);
  if (!key) throw unavailable("Identity numbers cannot be protected: set IDENTITY_ENCRYPTION_KEY on the server.");
  if (own === String(env.RECRUITMENT_CREDENTIALS_KEY || "").trim()) {
    throw unavailable("Identity numbers cannot be protected: IDENTITY_ENCRYPTION_KEY must not be the mail-password key.");
  }
  return key;
};

export const encryptIdentityNumber = (number, employeeId) => encryptSecret(String(number), identityKey(), contextFor(employeeId));

const opened = (stored, key, employeeId) => {
  if (!key) return null;
  try {
    return decryptSecret(stored, key, contextFor(employeeId));
  } catch {
    return null;
  }
};

/** False for plain text and for a value only the older mail-password key can read. */
export const isUnderIdentityKey = (stored, employeeId) =>
  isEncryptedSecret(stored) && opened(stored, keyFrom(process.env.IDENTITY_ENCRYPTION_KEY), employeeId) !== null;

export const decryptIdentityNumber = (stored, employeeId) => {
  if (!isEncryptedSecret(stored)) return stored ?? "";
  const number = opened(stored, keyFrom(process.env.IDENTITY_ENCRYPTION_KEY), employeeId)
    ?? opened(stored, keyFrom(process.env.RECRUITMENT_CREDENTIALS_KEY), employeeId);
  if (number === null) throw unavailable("This identity number cannot be read: the server's encryption key does not match the one it was saved with.");
  return number;
};

export const isEncryptedIdentityNumber = isEncryptedSecret;
