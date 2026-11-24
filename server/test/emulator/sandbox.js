// The whole app's server against the local Firebase emulators, with fictional records: a place
// to try things that is not connected to the live project. Started by
// `npm run dev:isolated` in client/ (which also starts the emulators and the app).
//
// The test isolation preload is used, so no .env file is read, nothing outside this computer can
// be reached (no email, WhatsApp or AI call can leave) and the encryption keys are new each
// run. The data disappears when it stops.
import "./emulatorEnv.js";
import { randomBytes } from "node:crypto";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

if (!process.env.HRMS_ISOLATED_TEST) throw new Error("Start this with `npm run dev:isolated` in client/.");
Object.assign(process.env, {
  PORT: "5055",
  CLIENT_URL: "http://localhost:5199",
  APP_URL: "",
  RECRUITMENT_CREDENTIALS_KEY: randomBytes(32).toString("base64"),
  IDENTITY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
});

export const SIGN_IN = { email: "hana@example.test", password: "Sandbox-pass-12345" };

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { employeeEmailIndexId } = await import("../../utils/employeeDirectory.js");
await assertEmulatorOnly({ firestore, firebaseAuth });
await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
await fetch(`http://${hosts.auth}/emulator/v1/projects/${EMULATOR_PROJECT}/accounts`, { method: "DELETE" });

for (const person of [
  { id: "HR1", name: "Hana Admin", email: SIGN_IN.email, role: "HR", department: "Admin" },
  { id: "HR2", name: "Hugo Second", email: "hugo@example.test", role: "HR", department: "Admin" },
  { id: "EMP001", name: "Quin Clean", email: "quin@example.test", role: "Employee", department: "Web Development" },
]) {
  const { id, ...data } = person;
  const user = await firebaseAuth.createUser({ email: data.email, password: SIGN_IN.password });
  await firestore.collection("employees").doc(id).set({ ...data, status: "Active", uid: user.uid, countryCode: "LK" });
  await firestore.collection("employeeEmailIndexes").doc(employeeEmailIndexId(data.email)).set({ employeeId: id });
}

// Fictional salary data for trying the Salary page: the candidate figures are taken from the
// signed Offer Letter by HR and are NOT confirmed. The saved contract states a single amount, so the
// November term (30,000) shows a difference from the contract (40,000) and needs HR's confirmation.
await firestore.collection("employmentContracts").doc("sandbox-contract-1").set({
  partyType: "employee", partyId: "EMP001", version: 1, createdAt: "2026-11-05T00:00:00.000Z", updatedAt: "2026-11-05T00:00:00.000Z",
  contract: { fullName: "Quin Clean", contractType: "Full-time", startDate: "2026-11-05", endDate: "", salaryAmount: "40,000.00", currency: "LKR", workDays: "Mon-Sat", workHours: "8:00 AM - 6:00 PM", terms: "" },
});
const letter = { type: "offerLetter", documentName: "Sandbox Offer Letter (fictional)", documentDate: "2026-11-05", signedOn: "2026-12-15", note: "" };
for (const [month, amount] of [["2026-11", 30000], ["2026-12", 40000]]) {
  await firestore.collection("salaryTerms").doc(`EMP001_${month}`).set({
    employeeId: "EMP001", effectiveFromMonth: month, amount, currency: "LKR", inclusiveOfAllowances: true, source: letter, status: "candidate", version: 1,
    createdAt: "2026-12-17T00:00:00.000Z", createdBy: "Sandbox", updatedAt: "2026-12-17T00:00:00.000Z", updatedBy: "Sandbox", earlierVersions: [],
  });
}

await import("../../index.js");
console.log(`SANDBOX_READY - sign in as ${SIGN_IN.email} with password ${SIGN_IN.password} (emulator only)`);
