// Starts emulators + QA harness + the app on http://localhost:5199 (copy of client/scripts/run-isolated.mjs
// that runs qa-harness.mjs instead of the stock sandbox). Stop with Ctrl+C / task stop.
import { spawn, spawnSync } from "node:child_process";
const root = "C:/Users/pavit/OneDrive/ドキュメント/PROJECTS/HR_Managment-main";
const clientDir = `${root}/client`;
const serverDir = `${root}/server`;
const harness = "C:/Users/pavit/AppData/Local/Temp/claude/s/856359695564/scratchpad/qa-harness.mjs";
const children = [];
const stopAll = () => children.forEach((c) => { if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"], { stdio: "ignore" }); else c.kill(); });
process.on("exit", stopAll);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(0));
const start = (args, options) => { const c = spawn(process.execPath, args, { stdio: "inherit", ...options }); children.push(c); c.on("exit", (code) => process.exit(code ?? 1)); return c; };
start(["--import", "./test/support/isolate.mjs", harness], { cwd: serverDir });
start(["node_modules/vite/bin/vite.js", "--host", "localhost", "--port", "5199", "--strictPort"], {
  cwd: clientDir,
  env: { ...process.env, VITE_API_URL: "http://localhost:5055/api", VITE_FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
    VITE_FIREBASE_API_KEY: "fake-api-key", VITE_FIREBASE_PROJECT_ID: "demo-hrms-test", VITE_FIREBASE_AUTH_DOMAIN: "demo-hrms-test.firebaseapp.com",
    VITE_FIREBASE_STORAGE_BUCKET: "demo-hrms-test.appspot.com", VITE_FIREBASE_MESSAGING_SENDER_ID: "1", VITE_FIREBASE_APP_ID: "1:1:web:1" },
});
