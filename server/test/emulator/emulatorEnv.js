// Must be the FIRST import of every emulator test. It points the Firebase Admin SDK at the local
// Firebase Emulator Suite and refuses to run anywhere else. No real credentials are used: the
// real key variables are blanked before dotenv can load them from server/.env, and the project id
// is a "demo-" project, which the emulators never connect to the real Firebase services.
//
// Run with:  npm run test:emulator   (starts the emulators, runs the tests, stops the emulators)
import { readFileSync } from "node:fs";

export const EMULATOR_PROJECT = "demo-hrms-test";
export const hosts = {
  firestore: process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085",
  auth: process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099",
  storage: process.env.FIREBASE_STORAGE_EMULATOR_HOST || "127.0.0.1:9199",
};

Object.assign(process.env, {
  FIREBASE_PROJECT_ID: EMULATOR_PROJECT,
  GCLOUD_PROJECT: EMULATOR_PROJECT,
  GOOGLE_CLOUD_PROJECT: EMULATOR_PROJECT,
  // Blank (not deleted) so dotenv does not fill them in from server/.env.
  FIREBASE_CLIENT_EMAIL: "",
  FIREBASE_PRIVATE_KEY: "",
  FIRESTORE_EMULATOR_HOST: hosts.firestore,
  FIREBASE_AUTH_EMULATOR_HOST: hosts.auth,
  FIREBASE_STORAGE_EMULATOR_HOST: hosts.storage,
  FIREBASE_CONFIG: JSON.stringify({ projectId: EMULATOR_PROJECT, storageBucket: `${EMULATOR_PROJECT}.appspot.com` }),
  STORAGE_BUCKET: `${EMULATOR_PROJECT}.appspot.com`,
});
delete process.env.GOOGLE_APPLICATION_CREDENTIALS;

const local = (host) => /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host);
if (!Object.values(hosts).every(local)) {
  throw new Error("Emulator tests refuse to run: every emulator host must be on this computer.");
}

// The Firestore emulator starts with no rules. firebase.json cannot name the project's rules file
// here (the Java emulator cannot open a path containing non-English characters), so the real
// firestore.rules is loaded through the emulator's own API.
export const loadFirestoreRules = async () => {
  const content = readFileSync(process.env.HRMS_FIRESTORE_RULES_FILE || new URL("../../../firestore.rules", import.meta.url), "utf8");
  const reply = await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}:securityRules`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rules: { files: [{ name: "firestore.rules", content }] } }),
  });
  if (!reply.ok) throw new Error(`The Firestore rules could not be loaded into the emulator (HTTP ${reply.status}).`);
};

/** Throws unless the Admin SDK is really talking to the emulators with the demo project. */
export const assertEmulatorOnly = async ({ firestore, firebaseAuth }) => {
  if (firestore.databaseId === undefined && !process.env.FIRESTORE_EMULATOR_HOST) throw new Error("not the emulator");
  const settings = firestore._settings || {};
  if (settings.projectId && settings.projectId !== EMULATOR_PROJECT) throw new Error(`Unexpected Firestore project ${settings.projectId}`);
  if (settings.servicePath && !/127\.0\.0\.1|localhost/.test(settings.servicePath)) throw new Error(`Firestore is not the emulator: ${settings.servicePath}`);
  const reply = await fetch(`http://${hosts.auth}/`).catch(() => null);
  if (!reply?.ok) throw new Error("The Auth emulator is not running. Use: npm run test:emulator");
  const firestoreReply = await fetch(`http://${hosts.firestore}/`).catch(() => null);
  if (!firestoreReply?.ok) throw new Error("The Firestore emulator is not running. Use: npm run test:emulator");
  if (!firebaseAuth) throw new Error("No auth");
  await loadFirestoreRules();
};
