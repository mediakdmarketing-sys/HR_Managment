// The whole app's server against the local Firebase emulators for the full QA audit: the real
// index.js with every route, plus fictional accounts for each role the application knows about.
// Nothing outside this computer can be reached (test isolation preload: no .env file, no email,
// WhatsApp or AI call). A tiny second server on port 5056 wipes and re-creates the accounts so
// each browser test file starts clean. Started by client/scripts/run-qa-audit.mjs.
import "./emulatorEnv.js";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

if (!process.env.HRMS_ISOLATED_TEST) throw new Error("Start this through client/scripts/run-qa-audit.mjs.");
Object.assign(process.env, {
  PORT: process.env.QA_API_PORT || "5055",
  CLIENT_URL: `http://localhost:${process.env.QA_APP_PORT || "5199"}`,
  APP_URL: "",
  RECRUITMENT_CREDENTIALS_KEY: randomBytes(32).toString("base64"),
  IDENTITY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
});

export const PASSWORD = "QA-pass-12345";
const { firestore, firebaseAuth } = await import("../../config/firebase.js");
const { employeeEmailIndexId } = await import("../../utils/employeeDirectory.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

// Every role the application knows about. Only active HR accounts may sign in to the HR system;
// "Finance" appears in the payroll route's authorization list and is tested as a non-HR role.
const PEOPLE = [
  { id: "HR1", name: "Hana Admin", email: "hana@example.test", role: "HR", department: "Admin" },
  { id: "HR2", name: "Hugo Limited", email: "hugo@example.test", role: "HR", department: "Admin", permissions: ["reports"] },
  { id: "HR3", name: "Hilda Employees", email: "hilda@example.test", role: "HR", department: "Admin", permissions: ["employees", "reports"] },
  { id: "HR9", name: "Ian Inactive", email: "ian@example.test", role: "HR", department: "Admin", status: "Inactive" },
  { id: "FIN1", name: "Fiona Finance", email: "fiona@example.test", role: "Finance", department: "Admin" },
  { id: "EMP001", name: "Quin Clean", email: "quin@example.test", role: "Employee", department: "Web Development" },
  { id: "EMP002", name: "Nila Fictional", email: "nila@example.test", role: "Employee", department: "SEO" },
];

const reset = async () => {
  await fetch(`http://${hosts.firestore}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`http://${hosts.auth}/emulator/v1/projects/${EMULATOR_PROJECT}/accounts`, { method: "DELETE" });
  for (const person of PEOPLE) {
    const { id, ...data } = person;
    const user = await firebaseAuth.createUser({ email: data.email, password: PASSWORD });
    await firestore.collection("employees").doc(id).set({
      status: "Active", countryCode: "LK", countryOfEmployment: "Sri Lanka", ...data, uid: user.uid,
      joiningDate: "2026-01-05", assignedTeamLead: "Not assigned",
    });
    await firestore.collection("employeeEmailIndexes").doc(employeeEmailIndexId(data.email)).set({ employeeId: id });
  }
};
await reset();

http.createServer(async (req, res) => {
  res.setHeader("access-control-allow-origin", "*");
  if (req.url === "/reset" && req.method === "POST") {
    try { await reset(); res.end("{\"ok\":true}"); } catch (error) { res.statusCode = 500; res.end(String(error.message)); }
  } else { res.statusCode = 404; res.end(); }
}).listen(Number(process.env.QA_RESET_PORT) || 5056, "127.0.0.1");

await import("../../index.js");
console.log("QA_SANDBOX_READY");
