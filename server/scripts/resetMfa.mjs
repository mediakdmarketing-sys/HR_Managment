// Removes the second sign-in step from one account, for someone who lost their authenticator app.
// Confirm the person's identity first. Dry run unless --apply is given.
//   node scripts/resetMfa.mjs --email person@example.com [--apply]
import "dotenv/config";

const email = process.argv[process.argv.indexOf("--email") + 1];
if (!process.argv.includes("--email") || !email) {
  console.error("Say whose account: --email <address>");
  process.exit(1);
}
const { firebaseAuth } = await import("../config/firebase.js");
const user = await firebaseAuth.getUserByEmail(email);
const count = user.multiFactor?.enrolledFactors?.length || 0;
if (!process.argv.includes("--apply")) {
  console.log(`DRY RUN: ${count} second step(s) on this account. Nothing was changed.`);
  process.exit(0);
}
await firebaseAuth.updateUser(user.uid, { multiFactor: { enrolledFactors: null } });
await firebaseAuth.revokeRefreshTokens(user.uid);
console.log(`Removed ${count} second step(s) and signed the account out everywhere.`);
process.exit(0);
