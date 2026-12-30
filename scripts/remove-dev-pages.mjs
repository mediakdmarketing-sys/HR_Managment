// Developer-only pages that live in client/public are copied into the build; they must not be
// published. (The file itself stays in the project.)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { removeTree } from "./removeTree.mjs";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "client", "dist");
for (const name of ["test-api.html"]) {
  const file = path.join(dist, name);
  if (fs.existsSync(file)) { removeTree(file); console.log(`Removed ${name} from the build`); }
}
