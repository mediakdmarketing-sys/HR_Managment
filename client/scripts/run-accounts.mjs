// The app on the local emulators with the kept test accounts (server/test/emulator/companySandbox.js),
// on http://localhost:5199. The emulator data is kept in %USERPROFILE%\HRMS-local-emulator\data.
// Press Ctrl+C once and wait, so the data is saved.
//
//   npm run dev:accounts
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Outside the project: the emulators cannot use a path with non-English characters.
const data = path.join(homedir(), "HRMS-local-emulator", "data");
mkdirSync(path.dirname(data), { recursive: true });
const quoted = (value) => `"${value}"`;
const command = process.argv[2] || "node scripts/run-isolated.mjs";
const result = spawnSync([
  "firebase emulators:exec --only auth,firestore,storage --project demo-hrms-test",
  "--config ../server/test/emulator/firebase.json",
  existsSync(path.join(data, "firebase-export-metadata.json")) ? `--import=${quoted(data)}` : "",
  `--export-on-exit=${quoted(data)}`,
  quoted(command),
].filter(Boolean).join(" "), { cwd: clientDir, stdio: "inherit", shell: true, env: { ...process.env, HRMS_SANDBOX_SCRIPT: "test/emulator/companySandbox.js" } });
process.exit(result.status ?? 1);
