// The app's server against the local Firebase emulators with a small, fixed set of test accounts that
// are kept between runs. Started by `npm run dev:accounts` in client/. Nothing outside this computer
// can be reached, and nothing is ever deleted: an account is only created when it is missing.
//
// Passwords are generated on this computer and kept outside the project, in
// %USERPROFILE%\HRMS-local-emulator\accounts.json. They work only against the local emulator.
import "./emulatorEnv.js";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { assertEmulatorOnly } from "./emulatorEnv.js";

if (!process.env.HRMS_ISOLATED_TEST) throw new Error("Start this with `npm run dev:accounts` in client/.");

const ACCOUNTS = [
  { id: "HR-KAV", name: "Kavitha (local test account)", email: "kavitha@example.test", role: "HR", department: "Human Resources" },
  { id: "HR-ADM1", name: "HR Admin (KD Marketing Group)", email: "hr@kdmarketinggroup.com", role: "HR", department: "Human Resources" },
  { id: "HR-ADM2", name: "HR Admin (KD Marketing)", email: "hr@kdmarketing.org", role: "HR", department: "Human Resources" },
  { id: "EMP-PAV", name: "Pavithana (local test account)", email: "pavithana@example.test", role: "Employee", department: "Web Development" },
  { id: "EMP-VIT", name: "Vithurshanan (local test account)", email: "vithurshanan@example.test", role: "Employee", department: "Web Development" },
];

const folder = path.join(homedir(), "HRMS-local-emulator");
const file = path.join(folder, "accounts.json");
mkdirSync(folder, { recursive: true });
const saved = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { keys: {}, passwords: {} };
// Upper and lower case, digits and symbols, from the operating system's random source.
const password = () => `${randomBytes(15).toString("base64url")}!a7Q`;
for (const { email } of ACCOUNTS) saved.passwords[email] ||= password();
// The same keys each run, so anything encrypted in the kept data stays readable.
saved.keys.recruitment ||= randomBytes(32).toString("base64");
saved.keys.identity ||= randomBytes(32).toString("base64");
writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);

Object.assign(process.env, {
  PORT: "5055",
  CLIENT_URL: "http://localhost:5199",
  APP_URL: "http://localhost:5199",
  RECRUITMENT_CREDENTIALS_KEY: saved.keys.recruitment,
  IDENTITY_ENCRYPTION_KEY: saved.keys.identity,
});

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { employeeEmailIndexId } = await import("../../utils/employeeDirectory.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

for (const { id, ...data } of ACCOUNTS) {
  const user = await firebaseAuth.getUserByEmail(data.email)
    .catch((error) => (error.code === "auth/user-not-found" ? null : Promise.reject(error)))
    || await firebaseAuth.createUser({ email: data.email, password: saved.passwords[data.email] });
  const record = firestore.collection("employees").doc(id);
  if (!(await record.get()).exists) {
    await record.set({ ...data, status: "Active", uid: user.uid, countryCode: "LK" });
    await firestore.collection("employeeEmailIndexes").doc(employeeEmailIndexId(data.email)).set({ employeeId: id });
  }
}

await import("../../index.js");
console.log(`SANDBOX_READY - test accounts and passwords are in ${file} (emulator only)`);
