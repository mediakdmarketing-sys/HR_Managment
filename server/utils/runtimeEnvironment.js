// Which machine is this, and may it reach real people?
//
// A "live" runtime is the hosted server: Render, Cloud Functions / Cloud Run, or anything that
// sets NODE_ENV=production. Everything else is development, where by default:
//   - no email or WhatsApp message leaves the machine, and
//   - no background automation (mailbox polling, campaign/reminder sweeps, status sync) runs.
// Either can be switched on deliberately with ALLOW_REAL_MESSAGES=true or
// ENABLE_BACKGROUND_JOBS=true (see .env.example).

const flag = (env, name) => String(env[name] || "").trim().toLowerCase() === "true";

/** True on the hosted server. The Firebase Functions emulator is not live. */
export const isLiveRuntime = (env = process.env) =>
  Boolean((env.NODE_ENV === "production" || env.K_SERVICE || env.FUNCTION_TARGET || flag(env, "RENDER")) && !env.FUNCTIONS_EMULATOR);

export const realMessagingAllowed = (env = process.env) => isLiveRuntime(env) || flag(env, "ALLOW_REAL_MESSAGES");

export const backgroundJobsAllowed = (env = process.env) => isLiveRuntime(env) || flag(env, "ENABLE_BACKGROUND_JOBS");

// Hosts that cannot deliver to a real person: this computer, and the names reserved for testing
// (RFC 2606 / 6761). A fake or local test mail server is therefore usable without any switch.
const LOCAL_TEST_HOST = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?|(.+\.)?(localhost|test|example|invalid)|(.+\.)?example\.(com|net|org))$/i;

export const isLocalTestHost = (host) => LOCAL_TEST_HOST.test(String(host || "").trim().replace(/\.$/, ""));

export const BLOCKED_REASON = "Sending is switched off on this development machine. Set ALLOW_REAL_MESSAGES=true only to use a real provider on purpose.";

/** Throws unless this machine may send mail through this SMTP host. */
export const assertEmailAllowed = (host, env = process.env) => {
  if (realMessagingAllowed(env) || isLocalTestHost(host)) return;
  throw Object.assign(new Error(BLOCKED_REASON), {
    code: "OUTBOUND_BLOCKED",
    failure: { category: "blocked", reason: BLOCKED_REASON, smtpCode: null, temporary: false },
  });
};

/**
 * The real network transport for WhatsApp sends. Providers use it only when no transport
 * was injected, so tests with a fake one are unaffected and development cannot send by accident.
 */
export const messagingFetch = (env = process.env) => {
  if (!realMessagingAllowed(env)) throw Object.assign(new Error(BLOCKED_REASON), { code: "MESSAGING_BLOCKED" });
  return globalThis.fetch;
};

// ---- Local development must not touch the live Firebase project by accident ----
//
// A local server that is not hosted and is not pointed at the Firebase emulators would read and
// write the real HR data. It therefore refuses to start unless that is chosen on purpose:
//   npm run dev:isolated   (in client/)  -> emulators and fictional people, safe for testing
//   npm run dev:live                     -> real data, deliberate (the --allow-live-firebase flag)
export const LIVE_FIREBASE_FLAG = "--allow-live-firebase";

/** "hosted" | "emulator" | "live-opted-in" | "blocked" — what a server started here would talk to. */
export const firebaseTarget = (env = process.env, argv = process.argv) => {
  const hosted = isLiveRuntime(env) || env.FUNCTIONS_EMULATOR || env.FUNCTIONS_WORKER_RUNTIME || env.FUNCTION_TARGET || env.K_SERVICE;
  if (hosted) return "hosted";
  if (env.FIRESTORE_EMULATOR_HOST) return "emulator";
  if (argv.includes(LIVE_FIREBASE_FLAG) || flag(env, "ALLOW_LIVE_FIREBASE_LOCALLY")) return "live-opted-in";
  return "blocked";
};

export const LIVE_FIREBASE_BLOCKED_MESSAGE =
  "This server was started on a development machine without the Firebase emulators, so it would read and write the LIVE HR data. " +
  "For testing run `npm run dev:isolated` in client/ (emulators, fictional people). " +
  "To work on the real data on purpose run `npm run dev:live` here.";

/** Throws unless this process may talk to the live Firebase project. */
export const assertFirebaseTargetAllowed = (env = process.env, argv = process.argv) => {
  const target = firebaseTarget(env, argv);
  if (target === "blocked") throw Object.assign(new Error(LIVE_FIREBASE_BLOCKED_MESSAGE), { code: "LIVE_FIREBASE_BLOCKED" });
  return target;
};

/**
 * A plain-words reason when the server cannot start because its Firebase service-account key is
 * missing or unreadable (the usual cause of "the login page cannot reach the server" on a
 * development machine), else null. Never includes the key's contents.
 */
export const startupFailureHint = (error, env = process.env) => {
  const keyFile = String(env.GOOGLE_APPLICATION_CREDENTIALS || "").trim();
  const text = `${error?.message || ""} ${error?.path || ""}`;
  if (!keyFile || !(error?.code === "ENOENT" || /does not exist|not a file/i.test(text)) || !text.includes(keyFile.replace(/\\/g, "/").split("/").pop())) return null;
  return `The server cannot start: the Firebase service-account key file named by GOOGLE_APPLICATION_CREDENTIALS does not exist (${keyFile}). `
    + "Without it the server cannot reach Firebase, so nobody can sign in from a locally running app. "
    + "Restore the key file to that path, or point GOOGLE_APPLICATION_CREDENTIALS at a valid one. Do not paste the key into the project.";
};
