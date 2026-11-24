// Runs the full-application QA audit: the whole server (every route) on the Firebase emulators with
// fictional accounts for each role, this app on http://localhost:5199 signing in against the
// Authentication emulator, then the Playwright specs in tests-qa. The Firebase emulators must
// already be running (use `npm run test:qa` which starts them first). Nothing outside this
// computer can be reached.
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverDir = path.resolve(clientDir, "../server");
// Default ports; QA_APP_PORT, QA_API_PORT and QA_RESET_PORT move them (see tests-qa/support.js).
const APP_PORT = process.env.QA_APP_PORT || "5199";
const children = [];
const start = (command, args, options) => {
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
  children.push(child);
  return child;
};
const stopAll = () => children.forEach((child) => {
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill();
  } catch { /* already stopped */ }
});
process.on("exit", stopAll);
const waitFor = (child, pattern, label, ms = 300000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`${label} did not start in time`)), ms);
  const onData = (chunk) => { if (pattern.test(String(chunk))) { clearTimeout(timer); resolve(); } };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("exit", (code) => { clearTimeout(timer); reject(new Error(`${label} stopped early (exit ${code})`)); });
});

try {
  const api = start(process.execPath, ["--import", "./test/support/isolate.mjs", "test/emulator/qaSandbox.js"], { cwd: serverDir });
  api.stdout.on("data", (chunk) => { if (process.env.QA_VERBOSE) process.stdout.write(chunk); });
  await waitFor(api, /QA_SANDBOX_READY/, "test server");
  const vite = start(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "localhost", "--port", APP_PORT, "--strictPort"], {
    cwd: clientDir,
    env: {
      ...process.env,
      FORCE_COLOR: "0",
      VITE_API_URL: `http://localhost:${process.env.QA_API_PORT || "5055"}/api`,
      VITE_FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099",
      VITE_FIREBASE_API_KEY: "fake-api-key",
      VITE_FIREBASE_PROJECT_ID: "demo-hrms-test",
      VITE_FIREBASE_AUTH_DOMAIN: "demo-hrms-test.firebaseapp.com",
      VITE_FIREBASE_STORAGE_BUCKET: "demo-hrms-test.appspot.com",
      VITE_FIREBASE_MESSAGING_SENDER_ID: "1",
      VITE_FIREBASE_APP_ID: "1:1:web:1",
    },
  });
  await waitFor(vite, /Local|ready in/i, "app");
  const playwright = start(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "-c", "playwright.qa.config.js", ...process.argv.slice(2)], { cwd: clientDir, stdio: "inherit" });
  const code = await new Promise((resolve) => playwright.on("exit", resolve));
  stopAll();
  process.exit(code ?? 1);
} catch (error) {
  console.error(String(error.message || error));
  stopAll();
  process.exit(1);
}
