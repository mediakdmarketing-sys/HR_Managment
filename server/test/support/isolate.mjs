// Loaded before every test process (see the "test" scripts in package.json). Tests must never use
// this machine's real settings or reach a real service, so:
//   - server/.env and server/.env.hrms-65efa are not loaded;
//   - a network connection to anywhere but this computer (or a name reserved for testing) fails.
import net from "node:net";

process.env.DOTENV_CONFIG_PATH ||= "test/support/no-env-file";
process.env.HRMS_ISOLATED_TEST = "true";
// A demonstration project with no key: Firebase can be loaded, and any call it makes goes to a
// closed local port. (The emulator tests replace these with the addresses of the emulators.)
process.env.FIREBASE_CONFIG ||= JSON.stringify({ projectId: "demo-hrms-test", storageBucket: "demo-hrms-test.appspot.com" });
process.env.GCLOUD_PROJECT ||= "demo-hrms-test";
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:1";
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= "127.0.0.1:1";
process.env.FIREBASE_STORAGE_EMULATOR_HOST ||= "127.0.0.1:1";

const LOCAL = /^(localhost|127(\.\d{1,3}){3}|::1|0\.0\.0\.0|::|(.+\.)?(localhost|test|invalid|example))$/i;
const connect = net.Socket.prototype.connect;

net.Socket.prototype.connect = function isolatedConnect(...args) {
  // connect(options[, cb]) | connect(port[, host][, cb]) | connect(path[, cb]); Node's own callers
  // pass the already-normalised [options, cb] array as one argument.
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;
  const host = typeof first === "object" && first ? (first.path ? "localhost" : first.host || "localhost")
    : typeof first === "number" ? (typeof second === "string" ? second : "localhost") : "localhost";
  if (LOCAL.test(String(host).replace(/^\[|\]$/g, ""))) return connect.apply(this, args);
  console.error(`[test isolation] blocked a connection to ${host}`);
  process.nextTick(() => this.destroy(Object.assign(new Error(`Tests may not connect to ${host}`), { code: "ENOTFOUND" })));
  return this;
};
