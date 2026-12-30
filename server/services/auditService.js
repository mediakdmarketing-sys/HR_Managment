/**
 * Audit log service — writes immutable log entries to `employeeAuditLog` Firestore collection.
 * Called whenever sensitive personnel data is accessed or modified.
 */
import { firestore } from "../config/firebase.js";

const WRITE_TIMEOUT_MS = 3000;

// Firestore rejects a whole record over one `undefined` field (for example an approval with no
// comment), so those are removed rather than losing the entry.
export const auditSafe = (value) => JSON.parse(JSON.stringify(value));

/**
 * Writes one entry, with one retry. It never throws: an audit problem must not block the
 * business operation, but the entry itself is then kept in the server log.
 */
export const writeAuditEntry = async (collectionName, entry) => {
  const record = auditSafe({ ...entry, timestamp: new Date().toISOString() });
  let failure;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let timer;
    try {
      await Promise.race([
        firestore.collection(collectionName).add(record),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timed out")), WRITE_TIMEOUT_MS); }),
      ]);
      return true;
    } catch (error) {
      failure = error;
    } finally {
      clearTimeout(timer);
    }
  }
  console.error(`[AUDIT ERROR] ${failure?.message || "write failed"} entry=${JSON.stringify(record)}`);
  return false;
};

/**
 * @param {{ action: string, employeeId: string, performedBy: string, details?: object }} opts
 * Details hold ids and decisions only — never identity numbers, account numbers or passwords.
 */
export const logAudit = async ({ action, employeeId, performedBy, details = {} }) => {
  await writeAuditEntry("employeeAuditLog", {
    action,
    employeeId: employeeId || "unknown",
    performedBy: performedBy || "Unknown",
    details,
  });
};
