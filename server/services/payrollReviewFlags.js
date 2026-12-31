// A saved, unpaid payroll whose attendance, leave, salary or rate changed stays "review required" until
// HR opens it, checks the latest figures and saves it again - even if the change is later undone.
// Only the flag is written: no figure is recalculated here, and a Paid record is never touched.
const WORDS = { attendance: "Attendance", leave: "Leave", salary: "Salary", rate: "Full Day Rate", holiday: "Company holidays" };
const KEPT = 20;

export const reviewReason = (changes) => {
  const words = [...new Set(changes.map((change) => WORDS[change.kind]))];
  return `${words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1).toLowerCase()}` : words[0]} changed`;
};

const flagged = (record, { kind, by, at }) => {
  const prior = record.recalculationRequired;
  const changes = [...(prior?.changes || []), { kind, at, by }].slice(-KEPT);
  return { ...record, recalculationRequired: { at, by, reason: reviewReason(changes), changes } };
};

/**
 * Marks the unpaid saved payrolls of one employee for the given `months`, or for every month from `from`
 * on. `affects(record)` can narrow it. Returns the months marked.
 */
export const flagPayrollReview = async (database, { employeeId, months, from, kind, by = "HR", affects = () => true, now = () => new Date().toISOString() }) => {
  const records = database.collection("payrollRecords");
  const wanted = (record) => record.paymentStatus !== "Paid" && (months ? months.includes(record.period) : record.period >= from) && affects(record);
  const found = (await records.where("employeeId", "==", employeeId).get()).docs.map((doc) => doc.data()).filter(wanted);
  const marked = [];
  for (const { period } of found) {
    const reference = records.doc(`${employeeId}_${period}`);
    await database.runTransaction(async (transaction) => {
      const current = (await transaction.get(reference)).data();
      if (!current || !wanted(current)) return;
      transaction.set(reference, flagged(current, { kind, by, at: now() }));
      marked.push(period);
    });
  }
  return marked;
};
