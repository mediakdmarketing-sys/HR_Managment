// Extra holidays the company declares (beside the three fixed ones in utils/leaveEntitlement.js).
// Paid like the fixed ones: to employees who have completed 3 months by that day.
import { firestore } from "../config/firebase.js";
import { flagPayrollReview } from "./payrollReviewFlags.js";
import { isValidAttendanceDate } from "../utils/attendanceValidation.js";
import { isSundayDate } from "../utils/officialTime.js";
import { CUTOVER_MONTH } from "../utils/payrollPeriod.js";
import { COMPANY_LEAVE_TERMS } from "../utils/leaveEntitlement.js";

export const companyHolidays = firestore.collection("companyHolidays");
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });

/** { "YYYY-MM-DD": name } from a snapshot of the collection. */
export const companyDaysFrom = (snapshot) => Object.fromEntries(snapshot.docs.map((doc) => [doc.id, String(doc.data().name || "Company holiday")]));

export const listCompanyHolidays = async () => ({
  holidays: (await companyHolidays.get()).docs.map((doc) => ({ date: doc.id, name: doc.data().name || "" })).sort((a, b) => a.date.localeCompare(b.date)),
  fixed: COMPANY_LEAVE_TERMS[0].fixedHolidays,
});

// Saved, unpaid payrolls of that month must be checked and saved again. Paid ones are never touched.
const flagMonth = async (date, by) => {
  const month = date.slice(0, 7);
  const database = { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) };
  const saved = await firestore.collection("payrollRecords").where("period", "==", month).get();
  for (const doc of saved.docs) {
    await flagPayrollReview(database, { employeeId: doc.data().employeeId, months: [month], kind: "holiday", by });
  }
};

export const addCompanyHoliday = async ({ date, name } = {}, actor) => {
  const title = String(name || "").trim();
  if (!isValidAttendanceDate(date)) throw fail(400, "Choose a date.");
  if (date.slice(0, 7) < CUTOVER_MONTH) throw fail(400, `Company holidays can be added from ${CUTOVER_MONTH}.`);
  if (isSundayDate(date)) throw fail(400, "Sunday is not a working day, so it needs no holiday.");
  if (title.length < 2 || title.length > 80) throw fail(400, "Give the holiday a name of 2 to 80 characters.");
  const reference = companyHolidays.doc(date);
  await firestore.runTransaction(async (transaction) => {
    if ((await transaction.get(reference)).exists) throw fail(409, `${date} is already a company holiday.`);
    transaction.create(reference, { name: title, createdAt: new Date().toISOString(), createdBy: { id: actor.id, name: actor.name || "" } });
  });
  await flagMonth(date, actor.name || actor.id);
  return { date, name: title };
};

export const removeCompanyHoliday = async (date, actor) => {
  if (!isValidAttendanceDate(date)) throw fail(400, "Choose a date.");
  const reference = companyHolidays.doc(date);
  await firestore.runTransaction(async (transaction) => {
    if (!(await transaction.get(reference)).exists) throw fail(404, "That company holiday was not found.");
    transaction.delete(reference);
  });
  await flagMonth(date, actor.name || actor.id);
  return { date };
};
