// Creates or updates the two company HR Admin accounts. Without --apply it only says what it would do.
//
//   node scripts/setupCompanyAdmins.mjs                                  (dry run)
//   node scripts/setupCompanyAdmins.mjs --apply --allow-live-firebase    (makes the changes)
//
// A new account gets its own random temporary password, which must be changed at first sign-in. The
// passwords are written only to %USERPROFILE%\HRMS-private\hr-admin-credentials.txt, never to the
// screen. An existing sign-in keeps its password. Nothing is ever deleted.
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { employeeEmailIndexId, normalizeEmployeeEmail } from "../utils/employeeDirectory.js";

const ADMINS = [
  { email: "hr@kdmarketinggroup.com", name: "HR Admin (KD Marketing Group)", id: "HRADMIN1" },
  { email: "hr@kdmarketing.org", name: "HR Admin (KD Marketing)", id: "HRADMIN2" },
];
const apply = process.argv.includes("--apply");
if (apply && !process.argv.includes("--allow-live-firebase")) {
  console.error("This writes to the live project. Add --allow-live-firebase to confirm.");
  process.exit(2);
}

const { firestore, firebaseAuth } = await import("../config/firebase.js");
const loginUrl = process.env.APP_URL || `https://${process.env.FIREBASE_PROJECT_ID}.web.app/login`;
const webKey = /VITE_FIREBASE_API_KEY\s*=\s*"?([^"\r\n]+)/.exec(readFileSync(new URL("../../client/.env", import.meta.url), "utf8"))?.[1];
const folder = path.join(homedir(), "HRMS-private");
const file = path.join(folder, "hr-admin-credentials.txt");
const employees = firestore.collection("employees");
let failed = false;

for (const admin of ADMINS) {
  const email = normalizeEmployeeEmail(admin.email);
  const account = await firebaseAuth.getUserByEmail(email).catch((error) => (error.code === "auth/user-not-found" ? null : Promise.reject(error)));
  const matches = (await employees.get()).docs.filter((doc) => normalizeEmployeeEmail(doc.data().email) === email);
  if (matches.length > 1) {
    console.log(`${email}: ${matches.length} employee records share this email. Not changed; resolve the duplicates first.`);
    failed = true;
    continue;
  }
  const record = matches[0];
  const reference = record ? record.ref : employees.doc(admin.id);
  if (!record && (await reference.get()).exists) {
    console.log(`${email}: record ID ${admin.id} is already used by someone else. Not changed.`);
    failed = true;
    continue;
  }
  console.log(`${email}: sign-in ${account ? "exists (password kept)" : "will be created"}; employee record ${record ? `${record.id} (role ${record.data().role}, ${record.data().status}) will be set to HR, Active, full access` : `${admin.id} will be created as HR, Active, full access`}.`);
  if (!apply) continue;

  let password = "";
  let user = account;
  if (!user) {
    password = `${randomBytes(15).toString("base64url")}!a7Q`;
    // Written before the account exists, so a password can never be lost.
    mkdirSync(folder, { recursive: true });
    appendFileSync(file, `Email: ${email}\nTemporary password: ${password}\nLogin URL: ${loginUrl}\nRole: HR (full Admin access)\nAt first sign-in you are asked to choose your own password (12 characters or more, with a letter and a number).\n\n`);
    user = await firebaseAuth.createUser({ email, password, displayName: admin.name });
  }
  const now = new Date().toISOString();
  const changes = { role: "HR", status: "Active", uid: user.uid, ...(password ? { mustChangePassword: true, passwordIssuedAt: now } : {}) };
  if (record) {
    const { FieldValue } = await import("firebase-admin/firestore");
    await reference.update({ ...changes, permissions: FieldValue.delete() });
  } else {
    await reference.set({ name: admin.name, email, department: "Human Resources", countryCode: "LK", createdAt: now, ...changes });
    await firestore.collection("employeeEmailIndexes").doc(employeeEmailIndexId(email)).set({ employeeId: reference.id });
  }
  await firestore.collection("employeeAuditLog").doc().set({ employeeId: reference.id, action: "hr_admin_configured", actor: "setupCompanyAdmins script", at: now, previousRole: record?.data().role || "" });

  if (password) {
    const reply = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${webKey}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: false }),
    });
    console.log(`${email}: sign-in check ${reply.ok ? "passed" : `FAILED (HTTP ${reply.status})`}.`);
    failed ||= !reply.ok;
  }
}
console.log(apply ? `Temporary passwords (new accounts only): ${file}` : "Dry run: nothing was changed.");
process.exit(failed ? 1 : 0);
