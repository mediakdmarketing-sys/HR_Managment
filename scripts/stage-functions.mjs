// Copies the backend (server/) into .deploy/functions, the folder Firebase deploys as Cloud
// Functions. Why a copy: the local server/.env holds names Firebase reserves (FIREBASE_*,
// GOOGLE_APPLICATION_CREDENTIALS) and a key file path, so Firebase refuses to load it, and it must
// never be uploaded. The copy leaves out env files, key files, tests, scripts and backups.
// Production settings come from server/.env.<projectId> (kept out of Git), copied across below.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkProductionEnv } from "./productionEnv.mjs";
import { removeTree } from "./removeTree.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "server");
const target = path.join(root, ".deploy", "functions");
const projectId = JSON.parse(fs.readFileSync(path.join(root, ".firebaserc"), "utf8")).projects.default;

const skip = [/^node_modules$/, /^\.env/, /^\.git/, /^test$/, /^scripts$/, /^backups?$/, /^hrms-backups$/, /^check_.*.js$/, /^test-.*.js$/, /^mockEmployees.js$/, /^sql$/, /^debug_.*\.js$/, /\.md$/i, /^serviceAccount.*\.json$/i, /-firebase-adminsdk-.*\.json$/i, /^auth-users.*\.json$/i, /\.(log|csv|xlsx|pdf|zip|pem|p12|pfx|key)$/i];

removeTree(target);
fs.mkdirSync(target, { recursive: true });
// A plain recursive copy (fs.cpSync is unreliable on some Windows / OneDrive folders).
const copy = (from, to) => {
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip.some((pattern) => pattern.test(entry.name))) continue;
    const next = path.join(to, entry.name);
    if (entry.isDirectory()) { fs.mkdirSync(next, { recursive: true }); copy(path.join(from, entry.name), next); }
    else fs.copyFileSync(path.join(from, entry.name), next);
  }
};
copy(source, target);

const production = path.join(source, `.env.${projectId}`);
if (fs.existsSync(production)) {
  const { names, errors, warnings } = checkProductionEnv(fs.readFileSync(production, "utf8"), { hrDataConfirmed: process.env.HRMS_CONFIRM_HR_DATA === "yes" });
  console.log(`server/.env.${projectId}: ${names.length} setting(s): ${names.join(", ")}`);
  warnings.forEach((message) => console.warn("WARNING:", message));
  if (errors.length) {
    errors.forEach((message) => console.error("ERROR:", message));
    removeTree(target);
    console.error("Nothing was staged. Fix the file above and run the deploy again.");
    process.exit(1);
  }
  fs.copyFileSync(production, path.join(target, `.env.${projectId}`));
  console.log("Staged the production settings.");
} else {
  console.log(`No server/.env.${projectId}: deploying without production settings (add it before deploying).`);
}
console.log(`Staged ${target}`);
