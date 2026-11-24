// A leave link ends whenever the employee's status changes, so a link from before an archive or a
// deactivation can never come back to life after a restore.

// Reads the link inside the caller's transaction (Firestore wants every read before the first write)
// and returns the write to make once the status change is being saved.
export const leaveLinkRevoker = async (transaction, database, employeeId) => {
  const reference = database.collection("leavePortalLinks").doc(employeeId);
  const link = (await transaction.get(reference)).data();
  return ({ actor, reason }) => {
    if (!link || link.revokedAt) return;
    const at = new Date().toISOString();
    transaction.set(reference, { ...link, revokedAt: at });
    transaction.set(database.collection("leaveAuditLog").doc(), { action: "link_revoked", employeeId, actor, at, reason });
  };
};
