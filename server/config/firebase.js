import "dotenv/config";
import admin from "firebase-admin";

const projectId = process.env.FIREBASE_PROJECT_ID;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const privateKey = process.env.FIREBASE_PRIVATE_KEY
  ?.trim()
  .replace(/^"(.*)"$/, "$1")
  .replace(/\\n/g, "\n");

const hasPlaceholderCredentials =
  !projectId ||
  !clientEmail ||
  !privateKey ||
  clientEmail.includes("xxxxx") ||
  privateKey.includes("REPLACE_ME") ||
  privateKey.includes("YOUR_KEY");

// Cloud Functions / Cloud Run supply credentials and project settings themselves (the runtime's
// service account), so no key file or key variables are needed (or wanted) there.
const inCloud = Boolean(
  process.env.K_SERVICE || process.env.FUNCTION_TARGET || process.env.FUNCTIONS_WORKER_RUNTIME ||
  process.env.FUNCTIONS_CONTROL_API || process.env.FUNCTIONS_EMULATOR || process.env.FIREBASE_CONFIG,
);
const cloudBucket = (() => {
  try { return JSON.parse(process.env.FIREBASE_CONFIG || "{}").storageBucket; } catch { return undefined; }
})();

if (hasPlaceholderCredentials && !process.env.GOOGLE_APPLICATION_CREDENTIALS && !inCloud) {
  throw new Error(
    "Firebase Admin credentials are missing or still placeholders. " +
      "Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY " +
      "from Firebase Console > Project settings > Service accounts.",
  );
}

const app =
  admin.apps.length > 0
    ? admin.app()
    : admin.initializeApp({
        credential: process.env.GOOGLE_APPLICATION_CREDENTIALS
          ? admin.credential.applicationDefault()
          : privateKey
          ? admin.credential.cert({
              projectId,
              clientEmail,
              privateKey,
            })
          : admin.credential.applicationDefault(),
        // STORAGE_BUCKET is for hosts that reserve the FIREBASE_ prefix (Cloud Functions).
        storageBucket: process.env.STORAGE_BUCKET || process.env.FIREBASE_STORAGE_BUCKET || cloudBucket,
      });

export const firestore = admin.firestore(app);
export const firebaseAuth = admin.auth(app);
// Resolved on first use, so loading this file never fails just because no bucket is set yet.
let bucketCache;
export const storageBucket = new Proxy({}, {
  get: (_target, property) => {
    bucketCache ??= admin.storage(app).bucket();
    const value = bucketCache[property];
    return typeof value === "function" ? value.bind(bucketCache) : value;
  },
});
export { admin };
