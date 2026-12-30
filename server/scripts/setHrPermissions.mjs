// Limits (or restores) what one HR user may do. Dry run unless --apply is given.
//   node scripts/setHrPermissions.mjs --employee EMP001 --permissions payroll,employees
//   node scripts/setHrPermissions.mjs --employee EMP001 --full      (remove the limit)
// It refuses to leave the system with no HR user who can manage accounts.
import "dotenv/config";
import { pathToFileURL } from "node:url";
import { HR_PERMISSIONS, hasPermission } from "../utils/permissions.js";
import { isActiveHrRecord } from "../utils/employeeDirectory.js";

export const setHrPermissions = async ({ firestore, FieldValue, employeeId, permissions, apply = false }) => {
  const unknown = (permissions || []).filter((name) => !HR_PERMISSIONS[name]);
  if (unknown.length) throw new Error(`Unknown permission(s): ${unknown.join(", ")}. Choose from: ${Object.keys(HR_PERMISSIONS).join(", ")}`);
  const employees = firestore.collection("employees");
  const target = await employees.doc(employeeId).get();
  if (!target.exists || target.data().role !== "HR") throw new Error("That employee is not an HR user.");
  const others = (await employees.where("role", "==", "HR").get()).docs
    .filter((document) => document.id !== employeeId && isActiveHrRecord(document.data()));
  const keepsAccounts = permissions === null || permissions.includes("accounts");
  if (!keepsAccounts && !others.some((document) => hasPermission(document.data(), "accounts"))) {
    throw new Error("No other active HR user can manage accounts; this change would lock everyone out of it.");
  }
  if (apply) await target.ref.update({ permissions: permissions === null ? FieldValue.delete() : permissions });
  return { employeeId, permissions: permissions ?? "full access", written: apply };
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const value = (flag) => { const index = process.argv.indexOf(flag); return index > 0 ? process.argv[index + 1] : null; };
  const employeeId = value("--employee");
  const list = value("--permissions");
  const full = process.argv.includes("--full");
  if (!employeeId || (!full && !list)) {
    console.error("Usage: --employee <id> (--permissions a,b | --full) [--apply]");
    process.exit(2);
  }
  const { firestore } = await import("../config/firebase.js");
  const { FieldValue } = await import("firebase-admin/firestore");
  const permissions = full ? null : list.split(",").map((name) => name.trim()).filter(Boolean);
  console.log(await setHrPermissions({ firestore, FieldValue, employeeId, permissions, apply: process.argv.includes("--apply") }));
  process.exit(0);
}
