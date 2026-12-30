import { flagPayrollReview } from "./payrollReviewFlags.js";
import { isSystemMonth } from "../utils/payrollPeriod.js";
// Full Day Rate and increment, per employee, by the month they start. HR only (enforced by the route, which
// also requires the password again for a change). A record is never edited or removed: a change adds a new one,
// and the audit entry keeps the previous and new values, who changed them, when and why.
//
// The saved Full Day Rate already INCLUDES the increment (confirmed 2026-12-24): the increment is recorded and
// shown, never added on top. No rate is ever assumed; without one, pay for a hand-entered month is "Rate not set".
import { isValidMonth } from "../utils/payrollPeriod.js";
import { fromCents, toCents } from "../utils/money.js";

export const PAY_RATES_COLLECTION = "payRates";
export const PAY_RATE_AUDIT_COLLECTION = "salaryAuditLog";
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_CENTS = 1_000_000_000n;
const MIN_REASON_LENGTH = 10;
const failure = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const amount = (value, label, { positive = false } = {}) => {
  let cents;
  try {
    cents = toCents(value);
  } catch {
    throw failure(400, `${label} must be a number with at most two decimals`);
  }
  if (positive && cents <= 0n) throw failure(400, `${label} must be more than zero`);
  if (cents > MAX_CENTS) throw failure(400, `${label} is too large`);
  return Number(fromCents(cents));
};

/** The rate in force in a month: the latest start month that is not after it; the newest entry of that month. */
export const rateOn = (rates, period) => (rates || [])
  .filter((rate) => rate.effectiveFromMonth <= period)
  .sort((a, b) => a.effectiveFromMonth.localeCompare(b.effectiveFromMonth) || String(a.createdAt).localeCompare(String(b.createdAt)))
  .at(-1) || null;

export const createPayRateService = ({ database, now = () => new Date().toISOString() }) => {
  const collection = (name) => database.collection(name);
  const ratesOf = async (employeeId, read = (query) => query.get()) =>
    (await read(collection(PAY_RATES_COLLECTION).where("employeeId", "==", employeeId))).docs.map((doc) => ({ ...doc.data(), id: doc.id }));

  const requireEmployee = async (employeeId) => {
    if (!ID.test(String(employeeId || "")) || !(await collection("employees").doc(employeeId).get()).exists) throw failure(404, "Employee not found");
  };

  const list = async (employeeId) => {
    await requireEmployee(employeeId);
    const rates = await ratesOf(employeeId);
    rates.sort((a, b) => b.effectiveFromMonth.localeCompare(a.effectiveFromMonth) || String(b.createdAt).localeCompare(String(a.createdAt)));
    return { rates };
  };

  const save = async (employeeId, body = {}, user) => {
    await requireEmployee(employeeId);
    if (!isValidMonth(body.effectiveFromMonth)) throw failure(400, "Choose the month the rate starts, as YYYY-MM");
    const fullDayRate = amount(body.fullDayRate, "Full Day Rate", { positive: true });
    const blank = body.increment === undefined || body.increment === null || String(body.increment).trim() === "";
    const increment = blank ? 0 : amount(body.increment, "Increment");
    const reason = String(body.reason || "").trim();
    if (reason.length < MIN_REASON_LENGTH || reason.length > 500) throw failure(400, "Give a reason of 10 to 500 characters");

    const timestamp = now();
    const by = user?.name || user?.email || "HR";
    const ref = collection(PAY_RATES_COLLECTION).doc();
    const record = { employeeId, effectiveFromMonth: body.effectiveFromMonth, fullDayRate, increment, currency: "LKR", reason, createdAt: timestamp, createdBy: by };
    await database.runTransaction(async (transaction) => {
      const previous = rateOn(await ratesOf(employeeId, (query) => transaction.get(query)), body.effectiveFromMonth);
      const values = (rate) => (rate ? { effectiveFromMonth: rate.effectiveFromMonth, fullDayRate: rate.fullDayRate, increment: rate.increment } : null);
      transaction.set(ref, record);
      transaction.set(collection(PAY_RATE_AUDIT_COLLECTION).doc(), {
        action: "payRate.saved", employeeId, rateId: ref.id, effectiveFromMonth: record.effectiveFromMonth,
        before: values(previous), after: values(record), reason, by, byId: user?.id || user?.uid || "", at: timestamp,
      });
    });
    // R1: an unpaid saved month priced at another rate must be reviewed before it can be paid.
    const rates = await ratesOf(employeeId);
    await flagPayrollReview(database, {
      employeeId, from: record.effectiveFromMonth, kind: "rate", by,
      affects: (saved) => saved.source !== "system" && !isSystemMonth(saved.period) && Number(saved.fullDayRate) !== Number(rateOn(rates, saved.period)?.fullDayRate),
    });
    return { ...record, id: ref.id };
  };

  return { list, save, ratesOf };
};
