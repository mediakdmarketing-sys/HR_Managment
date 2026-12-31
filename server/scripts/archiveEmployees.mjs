// Archives every employee except the ones kept, using the app's own archive: nothing is deleted, the
// sign-in is switched off, and attendance, payroll, leave and audit history stay. Without --apply it
// only lists what it would do.
//
//   node scripts/archiveEmployees.mjs                                                            (preview)
//   node scripts/archiveEmployees.mjs --apply --allow-live-firebase --admin hr@kdmarketing.org   (archives)
//
// Applying asks for that HR Admin's own password (typed hidden, never stored), so only someone who can
// sign in as an HR Admin can run it. Both new HR Admins must already have chosen their passwords.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { askHidden } from "../utils/hiddenPrompt.js";

const KEEP_EMPLOYEES = ["EMP1000", "EMP1038"];
const ADMIN_EMAILS = ["hr@kdmarketinggroup.com", "hr@kdmarketing.org"];
// The records approved for archiving. A record added since is left alone and reported.
const APPROVED = ["EMP001", "EMP002", "EMP003", "EMP004", "EMP005", "EMP006", "EMP007", "EMP008", "EMP009", "EMP010", "EMP011", "EMP012", "EMP013", "EMP014", "EMP015", "EMP017", "EMP018", "EMP019", "EMP020", "EMP021", "EMP022", "EMP023", "EMP1036", "EMP1037", "EMP999"];

const option = (name) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : ""; };
const apply = process.argv.includes("--apply");
if (apply && !process.argv.includes("--allow-live-firebase")) {
  console.error("This writes to the live project. Add --allow-live-firebase to confirm.");
  process.exit(2);
}

const { firestore, firebaseAuth } = await import("../config/firebase.js");
const all = (await firestore.collection("employees").get()).docs.map((doc) => ({ ...doc.data(), id: doc.id }));
const email = (item) => String(item.email || "").toLowerCase();
const kept = all.filter((item) => KEEP_EMPLOYEES.includes(item.id) || ADMIN_EMAILS.includes(email(item)));
const targets = all.filter((item) => APPROVED.includes(item.id) && !kept.includes(item));
const unexpected = all.filter((item) => !kept.includes(item) && !APPROVED.includes(item.id));

const line = (item) => `  ${item.id} | ${item.name} | ${item.email} | ${item.role} | ${item.status}`;
console.log(`Project ${process.env.FIREBASE_PROJECT_ID}.\nKept (${kept.length}):\n${kept.map(line).join("\n")}`);
console.log(`To archive (${targets.filter((item) => item.status !== "Archived").length}; already archived: ${targets.filter((item) => item.status === "Archived").length}):\n${targets.map(line).join("\n")}`);
if (unexpected.length) console.log(`Not on the approved list, left alone (${unexpected.length}):\n${unexpected.map(line).join("\n")}`);
if (!apply) {
  console.log("Preview only: nothing was changed.");
  process.exit(0);
}

const admins = kept.filter((item) => ADMIN_EMAILS.includes(email(item)));
if (kept.filter((item) => KEEP_EMPLOYEES.includes(item.id)).length !== 2) throw new Error("Both employees to keep must exist. Nothing was changed.");
if (admins.length !== 2 || admins.some((item) => item.role !== "HR" || item.status !== "Active" || item.mustChangePassword === true)) {
  throw new Error("Both new HR Admins must exist, be active and have chosen their own passwords first. Nothing was changed.");
}
const admin = admins.find((item) => email(item) === option("--admin").toLowerCase());
if (!admin) throw new Error(`Give --admin ${ADMIN_EMAILS.join(" or ")}.`);

let password;
try {
  password = await askHidden(`Password for ${admin.email} (typed characters stay hidden; press Enter): `);
} catch (error) {
  console.log(`${error.message} Nothing was changed.`);
  process.exit(1);
}
const webKey = /VITE_FIREBASE_API_KEY\s*=\s*"?([^"\r\n]+)/.exec(readFileSync(new URL("../../client/.env", import.meta.url), "utf8"))?.[1];
const reply = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${webKey}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email(admin), password, returnSecureToken: true }),
});
if (!reply.ok) throw new Error("That password was not accepted. Nothing was changed.");
const proof = await firebaseAuth.verifyIdToken((await reply.json()).idToken, true);
if (proof.uid !== admin.uid) throw new Error("The sign-in does not belong to that HR Admin. Nothing was changed.");

const { archiveEmployee } = await import("../services/employeeDeletionService.js");
let failures = 0;
for (const item of targets.filter((entry) => entry.status !== "Archived")) {
  try {
    const result = await archiveEmployee(item.id, { ...proof, ...admin, id: admin.id, auth_time: proof.auth_time }, "Company account clean-up approved by the owner");
    console.log(`Archived ${item.id}${result.loginProblem ? " (SIGN-IN COULD NOT BE SWITCHED OFF)" : ""}`);
    if (result.loginProblem) failures += 1;
  } catch (error) {
    failures += 1;
    console.log(`NOT archived ${item.id}: ${error.message}`);
  }
}
const active = (await firestore.collection("employees").where("status", "==", "Active").get()).docs.map((doc) => doc.id);
console.log(`Active records now: ${active.join(", ")}`);
process.exit(failures ? 1 : 0);
