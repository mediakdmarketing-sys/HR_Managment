// The uploaded personnel document a salary or leave record was filled from. The record keeps its ID, and while
// any record points at it the file cannot be deleted: it is the evidence for what HR confirmed.
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const failure = (statusCode, message) => Object.assign(new Error(message), { statusCode });

/** Where each kind of record keeps the ID. */
export const EVIDENCE_FIELDS = [
  ["salaryTerms", (record) => [record.source?.personnelDocumentId, ...(record.earlierVersions || []).map((item) => item.source?.personnelDocumentId)]],
  ["leaveTerms", (record) => [record.document?.personnelDocumentId]],
  ["salaryDocuments", (record) => [record.personnelDocumentId, ...(record.history || []).map((item) => item.previous?.personnelDocumentId)]],
];

/** Throws 400 unless `documentId` is a document uploaded to this employee's file. Empty means none was used. */
export const requireEvidenceDocument = async (database, employeeId, documentId) => {
  if (!documentId) return;
  const found = ID.test(documentId) ? await database.collection("personnelDocuments").doc(documentId).get() : null;
  if (!found?.exists || found.data().employeeId !== employeeId) throw failure(400, "The source document was not found in this employee's file");
};

export const isEvidenceInUse = async (database, employeeId, documentId) => {
  for (const [name, idsOf] of EVIDENCE_FIELDS) {
    const snapshot = await database.collection(name).where("employeeId", "==", employeeId).get();
    if (snapshot.docs.some((doc) => idsOf(doc.data()).includes(documentId))) return true;
  }
  return false;
};
