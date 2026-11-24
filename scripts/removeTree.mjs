// Deletes a file or folder and confirms it is gone. fs.rmSync is not used: on Windows paths with
// non-ASCII folder names it can return without deleting anything (seen on this project).
import fs from "node:fs";
import path from "node:path";

export const removeTree = (target) => {
  let stats;
  try { stats = fs.lstatSync(target); } catch (error) { if (error.code === "ENOENT") return; throw error; }
  if (stats.isDirectory()) {
    for (const entry of fs.readdirSync(target)) removeTree(path.join(target, entry));
    fs.rmdirSync(target);
  } else {
    fs.unlinkSync(target);
  }
  if (fs.existsSync(target)) throw new Error(`Could not delete ${target}`);
};
