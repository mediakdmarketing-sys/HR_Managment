// READ-ONLY. Lists the employee records and sign-in accounts of the configured project with how many
// records each employee has, so an account clean-up can be decided. It writes nothing.
//   node scripts/inventoryAccounts.mjs
import "dotenv/config";

const { firestore, firebaseAuth } = await import("../config/firebase.js");
const employees = (await firestore.collection("employees").get()).docs.map((doc) => ({ ...doc.data(), id: doc.id }));
const users = [];
let pageToken;
do {
  const page = await firebaseAuth.listUsers(1000, pageToken);
  users.push(...page.users);
  pageToken = page.pageToken;
} while (pageToken);

const links = {};
for (const collection of await firestore.listCollections()) {
  if (collection.id === "employees") continue;
  for (const doc of (await collection.get()).docs) {
    const data = doc.data();
    for (const id of new Set([data.employeeId, data.partyId, data.recipientEmployeeId].filter(Boolean))) {
      links[id] ||= {};
      links[id][collection.id] = (links[id][collection.id] || 0) + 1;
    }
  }
}

console.log(`Project: ${process.env.FIREBASE_PROJECT_ID}. Employee records: ${employees.length}. Sign-in accounts: ${users.length}.`);
for (const item of employees.sort((a, b) => a.id.localeCompare(b.id))) {
  const account = users.find((user) => user.uid === item.uid) || users.find((user) => user.email?.toLowerCase() === String(item.email || "").toLowerCase());
  console.log([item.id, item.name, item.email, item.role, item.status, account ? (account.disabled ? "sign-in disabled" : "has sign-in") : "no sign-in",
    Array.isArray(item.permissions) ? `limited: ${item.permissions.join("/")}` : "", JSON.stringify(links[item.id] || {})].join(" | "));
}
for (const user of users.filter((user) => !employees.some((item) => item.uid === user.uid || String(item.email || "").toLowerCase() === user.email?.toLowerCase()))) {
  console.log(`SIGN-IN WITHOUT EMPLOYEE | ${user.email} | ${user.disabled ? "disabled" : "enabled"}`);
}
process.exit(0);
