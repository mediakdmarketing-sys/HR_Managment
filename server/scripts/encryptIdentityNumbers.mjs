// Encrypts identity numbers that were saved in plain text, and moves numbers saved with the
// mail-password key to IDENTITY_ENCRYPTION_KEY.
//   node scripts/encryptIdentityNumbers.mjs           dry run: counts only, nothing is written
//   node scripts/encryptIdentityNumbers.mjs --apply   writes the encrypted values
//   node scripts/encryptIdentityNumbers.mjs --revert --apply   writes plain text again (only when
//                                                     rolling back to the older server code)
// Run it only after (1) a backup, (2) the same key is set on the live server, and (3) the live
// server already runs the code that can decrypt (older code would show the ciphertext).
// No identity number is ever printed.
import "dotenv/config";
import { pathToFileURL } from "node:url";

export const encryptIdentityNumbers = async ({ firestore, apply = false }) => {
  const { encryptIdentityNumber, decryptIdentityNumber, identityKey, isUnderIdentityKey } = await import("../utils/identityCrypto.js");
  identityKey(); // stop before reading anything when no key is set
  const snapshot = await firestore.collection("employeeIdentityDocs").get();
  const result = { total: snapshot.size, alreadyEncrypted: 0, empty: 0, toEncrypt: 0, encrypted: 0 };
  for (const document of snapshot.docs) {
    const { _fullNumber: number, employeeId } = document.data();
    if (!number) { result.empty += 1; continue; }
    if (isUnderIdentityKey(number, employeeId)) { result.alreadyEncrypted += 1; continue; }
    result.toEncrypt += 1;
    if (!apply) continue;
    const plain = String(decryptIdentityNumber(number, employeeId));
    const encrypted = encryptIdentityNumber(plain, employeeId);
    if (decryptIdentityNumber(encrypted, employeeId) !== plain) throw new Error("Verification failed; stopped.");
    await document.ref.update({ _fullNumber: encrypted });
    result.encrypted += 1;
  }
  return result;
};

// For rolling back to server code that cannot decrypt.
export const revertIdentityNumbers = async ({ firestore, apply = false }) => {
  const { decryptIdentityNumber, identityKey, isEncryptedIdentityNumber } = await import("../utils/identityCrypto.js");
  identityKey();
  const snapshot = await firestore.collection("employeeIdentityDocs").get();
  const result = { total: snapshot.size, toDecrypt: 0, decrypted: 0 };
  for (const document of snapshot.docs) {
    const { _fullNumber: number, employeeId } = document.data();
    if (!isEncryptedIdentityNumber(number)) continue;
    result.toDecrypt += 1;
    if (!apply) continue;
    await document.ref.update({ _fullNumber: decryptIdentityNumber(number, employeeId) });
    result.decrypted += 1;
  }
  return result;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const apply = process.argv.includes("--apply");
  const { firestore } = await import("../config/firebase.js");
  const run = process.argv.includes("--revert") ? revertIdentityNumbers : encryptIdentityNumbers;
  const result = await run({ firestore, apply });
  console.log(`${apply ? "APPLIED" : "DRY RUN (nothing written)"}: ${JSON.stringify(result)}`);
  process.exit(0);
}
