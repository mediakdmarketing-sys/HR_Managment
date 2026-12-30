// The app for trying things without the live project: a server on the Firebase emulators with
// fictional records (server/test/emulator/sandbox.js) and this app pointed at it, on
// http://localhost:5199. Press Ctrl+C to stop; the data is discarded.
//
//   npm run dev:isolated
//
// Your normal `npm run dev` is unchanged and still uses the live project.
// The web app starts only after the API answers: a login page that opens first cannot sign anyone in.
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverDir = path.resolve(clientDir, "../server");
const children = [];
const stopAll = () => children.forEach((child) => {
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill();
});
process.on("exit", stopAll);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(0));

const start = (args, options) => {
  const child = spawn(process.execPath, args, { stdio: "inherit", ...options });
  children.push(child);
  child.on("exit", (code) => process.exit(code ?? 1));
  return child;
};

const API = "http://localhost:5055/api";
const answers = () => fetch(`${API}/health`, { signal: AbortSignal.timeout(2000) }).then((reply) => reply.ok, () => false);
// An older copy still running would answer for the new one.
if (await answers()) {
  console.error("Port 5055 is already in use: another `npm run dev:isolated` is running. Stop it (Ctrl+C) first.");
  process.exit(1);
}

start(["--import", "./test/support/isolate.mjs", process.env.HRMS_SANDBOX_SCRIPT || "test/emulator/sandbox.js"], { cwd: serverDir });
console.log("Starting the API. The web app starts when it is ready; on a busy computer this can take several minutes.");
for (let seconds = 1; !(await answers()); seconds += 1) {
  if (seconds % 30 === 0) console.log(`Still starting the API (${seconds} seconds so far)...`);
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
console.log("API ready. Open http://localhost:5199 and sign in with the SANDBOX_READY account above (real accounts do not work here).");
// These take precedence over client/.env, so the app cannot reach the live project.
start(["node_modules/vite/bin/vite.js", "--host", "localhost", "--port", "5199", "--strictPort"], {
  cwd: clientDir,
  env: {
    ...process.env,
    VITE_API_URL: API,
    VITE_FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
    VITE_FIREBASE_API_KEY: "fake-api-key",
    VITE_FIREBASE_PROJECT_ID: "demo-hrms-test",
    VITE_FIREBASE_AUTH_DOMAIN: "demo-hrms-test.firebaseapp.com",
    VITE_FIREBASE_STORAGE_BUCKET: "demo-hrms-test.appspot.com",
    VITE_FIREBASE_MESSAGING_SENDER_ID: "1",
    VITE_FIREBASE_APP_ID: "1:1:web:1",
  },
});
