// Runs the frontend unit tests (client/test/*.test.js) with node:test.
//
// Browser tests belong to Playwright (client/tests/, `npm test`). A Playwright file that ends
// up in client/test/ (for example a local live end-to-end test) cannot run under node:test, so
// it is skipped here and named in the output rather than reported as a failing unit test.
import { readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const testDir = path.join(root, "test");
const usesPlaywright = (file) => /from\s+["']@playwright\/test["']/.test(readFileSync(file, "utf8"));

const files = readdirSync(testDir).filter((name) => name.endsWith(".test.js")).sort();
const unit = [];
for (const name of files) {
  const file = path.join(testDir, name);
  if (usesPlaywright(file)) console.log(`Skipping test/${name}: it is a Playwright browser test, not a unit test.`);
  else unit.push(path.join("test", name));
}
if (!unit.length) {
  console.error("No unit tests found in client/test.");
  process.exit(1);
}
const result = spawnSync(process.execPath, ["--test", ...unit], { cwd: root, stdio: "inherit" });
process.exit(result.status ?? 1);
