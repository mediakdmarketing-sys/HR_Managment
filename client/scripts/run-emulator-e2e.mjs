// Runs the emulator browser tests: starts the test server (real HRMS routes on the Firebase
// emulators) and this app configured to sign in against the Authentication emulator, runs
// Playwright, then stops both. The Firebase emulators must already be running; use
//   npm run test:e2e:emulator
// which starts them first (project "demo-hrms-test", no real Firebase project involved).
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverDir = path.resolve(clientDir, "../server");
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

const waitFor = (child, pattern, label, ms = 90000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`${label} did not start in time`)), ms);
  const onData = (chunk) => { if (pattern.test(String(chunk))) { clearTimeout(timer); resolve(); } };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("exit", (code) => { clearTimeout(timer); reject(new Error(`${label} stopped early (exit ${code})`)); });
});

try {
  // The test server only starts when every Firebase service is an emulator.
  const harness = start(process.execPath, ["test/emulator/harness.js"], { cwd: serverDir });
  await waitFor(harness, /HARNESS_READY/, "test server");

  const vite = start(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "localhost", "--port", "5199", "--strictPort"], {
    cwd: clientDir,
    env: {
      ...process.env,
      FORCE_COLOR: "0",
      VITE_API_URL: "http://localhost:5055/api",
      VITE_FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
      VITE_FIREBASE_API_KEY: "fake-api-key",
      VITE_FIREBASE_PROJECT_ID: "demo-hrms-test",
      VITE_FIREBASE_AUTH_DOMAIN: "demo-hrms-test.firebaseapp.com",
      VITE_FIREBASE_STORAGE_BUCKET: "demo-hrms-test.appspot.com",
      VITE_FIREBASE_MESSAGING_SENDER_ID: "1",
      VITE_FIREBASE_APP_ID: "1:1:web:1",
    },
  });
  await waitFor(vite, /Local|ready in/i, "app");

  const playwright = start(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "-c", "playwright.emulator.config.js", ...process.argv.slice(2)], { cwd: clientDir, stdio: "inherit" });
  const code = await new Promise((resolve) => playwright.on("exit", resolve));
  stopAll();
  process.exit(code ?? 1);
} catch (error) {
  console.error(String(error.message || error));
  stopAll();
  process.exit(1);
}
