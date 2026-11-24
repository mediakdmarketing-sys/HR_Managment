// Firebase Authentication hardening for this project. Without --apply it only READS the current
// settings and shows what would change. Applying changes production sign-in: get approval first.
//   node scripts/configureAuthSecurity.mjs            show current and wanted settings
//   node scripts/configureAuthSecurity.mjs --apply    change them
// What it sets: a server-enforced password policy (existing passwords keep working), no public
// self-registration or self-deletion, and the unused Google provider switched off.
import "dotenv/config";

export const WANTED = {
  passwordPolicyConfig: {
    passwordPolicyEnforcementState: "ENFORCE",
    forceUpgradeOnSignin: false,
    passwordPolicyVersions: [{ customStrengthOptions: { minPasswordLength: 10, containsLowercaseCharacter: true, containsNumericCharacter: true } }],
  },
  client: { permissions: { disabledUserSignup: true, disabledUserDeletion: true } },
};
const MASK = "passwordPolicyConfig,client.permissions";

const apply = process.argv.includes("--apply");
const { admin } = await import("../config/firebase.js");
const app = admin.app();
const projectId = app.options.projectId || process.env.FIREBASE_PROJECT_ID;
const { access_token: token } = await app.options.credential.getAccessToken();
const base = `https://identitytoolkit.googleapis.com/admin/v2/projects/${projectId}`;
const call = async (url, options = {}) => {
  const response = await fetch(url, { ...options, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "x-goog-user-project": projectId } });
  if (!response.ok) throw new Error(`Identity Platform request failed with HTTP ${response.status}`);
  return response.json();
};

// Only on/off values are printed, never keys or addresses.
const summary = (config) => ({
  passwordPolicy: config.passwordPolicyConfig?.passwordPolicyEnforcementState || "not configured",
  selfRegistrationDisabled: Boolean(config.client?.permissions?.disabledUserSignup),
  selfDeletionDisabled: Boolean(config.client?.permissions?.disabledUserDeletion),
  multiFactor: config.mfa?.state || "DISABLED",
});
const google = async () => {
  const response = await fetch(`${base}/defaultSupportedIdpConfigs/google.com`, { headers: { Authorization: `Bearer ${token}`, "x-goog-user-project": projectId } });
  return response.ok ? Boolean((await response.json()).enabled) : false;
};

console.log(`Project ${projectId}`);
console.log("Current:", { ...summary(await call(`${base}/config`)), googleProviderEnabled: await google() });
console.log("Wanted: password policy enforced (10+ characters, lower-case letter and number), self-registration and self-deletion off, Google provider off.");
if (!apply) {
  console.log("DRY RUN: nothing was changed. Run again with --apply after approval.");
  process.exit(0);
}
await call(`${base}/config?updateMask=${MASK}`, { method: "PATCH", body: JSON.stringify(WANTED) });
if (await google()) await call(`${base}/defaultSupportedIdpConfigs/google.com?updateMask=enabled`, { method: "PATCH", body: JSON.stringify({ enabled: false }) });
console.log("Applied:", { ...summary(await call(`${base}/config`)), googleProviderEnabled: await google() });
process.exit(0);
