// Empties client/dist before the production build, so no old bundle is published with the new one.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { removeTree } from "./removeTree.mjs";

removeTree(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "client", "dist"));
console.log("client/dist emptied");
