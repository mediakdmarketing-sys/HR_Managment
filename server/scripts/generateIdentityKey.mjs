// Writes a new identity-number key to a file. The key is never printed; only a short fingerprint
// is, so that two copies can be compared. An existing file is never overwritten.
//   node scripts/generateIdentityKey.mjs --out D:\\safe-place\\identity.key
// Keep one copy in the server's secret settings and one offline. If every copy is lost, the
// numbers encrypted with it cannot be recovered.
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const generateIdentityKey = (path) => {
  const key = randomBytes(32).toString("base64");
  writeFileSync(path, key, { flag: "wx", mode: 0o600 });
  return createHash("sha256").update(key).digest("hex").slice(0, 8);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = process.argv[process.argv.indexOf("--out") + 1];
  if (!process.argv.includes("--out") || !out) {
    console.error("Say where to write the key: --out <file outside the project and any synced folder>");
    process.exit(1);
  }
  console.log(`Key written to ${out}. Fingerprint: ${generateIdentityKey(out)}`);
}
