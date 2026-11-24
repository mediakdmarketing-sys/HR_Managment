// Effective-dated monthly salary terms (Phase 2).
//
// One record says: "from <month> the employee's monthly salary is <amount> <currency>", with the
// document it came from. Rules:
//   - A term starts as a CANDIDATE (figures read from a signed letter, not yet approved by HR).
//     Nothing uses a candidate as the employee's salary.
//   - HR CONFIRMS a term once the figure is final. A confirmed term can no longer be edited; a
//     correction is a withdrawal (with a reason) plus a new term.
//   - A term takes effect from the FIRST DAY of its month. Part-month pay (for example a joiner or
//     a mid-month raise) is an open HR decision and is deliberately not calculated here.
//   - The employment contract is compared with the term. If they disagree (or the contract's
//     figure cannot be read) HR must see the difference and confirm with a written note; the
//     system never picks one of the two figures itself.
//   - Every change is also written to `salaryAuditLog` inside the same transaction.
// Existing contracts, payroll records and paid records are only ever READ here, never changed.
import { isValidMonth, datesInMonth } from "../../utils/payrollPeriod.js";

export const TERMS_COLLECTION = "salaryTerms";
export const AUDIT_COLLECTION = "salaryAuditLog";
const CONTRACTS = "employmentContracts";
const EMPLOYEES = "employees";
const PAYROLL = "payrollRecords";

export const SOURCE_TYPES = ["offerLetter", "employmentContract", "hrDecision"];
export const STATUSES = ["candidate", "confirmed", "withdrawn"];
export const MIN_NOTE_LENGTH = 10;
const MAX_AMOUNT = 100_000_000;
const ID = /^[A-Za-z0-9_-]{1,128}$/;

const failure = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });
const validDate = (value) => {
  const time = Date.parse(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};
const text = (value, max, label) => {
  const clean = String(value ?? "").replace(/\r\n/g, "\n").trim();
  if (clean.length > max) throw failure(400, `${label} must be ${max} characters or fewer`);
  return clean;
};

/** "40,000.00" -> 40000; anything that is not a plain money amount -> null. */
export const parseMoney = (value) => {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : null;
  const clean = String(value ?? "").trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Number(clean);
};

export const cleanTermInput = (input) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw failure(400, "Salary details are required");
  const allowed = ["effectiveFromMonth", "amount", "currency", "inclusiveOfAllowances", "source"];
  const unknown = Object.keys(input).filter((key) => !allowed.includes(key) && key !== "version");
  if (unknown.length) throw failure(400, `Unknown salary field: ${unknown[0]}`);

  if (!isValidMonth(input.effectiveFromMonth)) throw failure(400, "Choose the month the salary starts, as YYYY-MM");
  const amount = parseMoney(input.amount);
  if (amount === null || amount <= 0 || amount > MAX_AMOUNT) throw failure(400, "The salary must be a positive amount with at most two decimals");
  const currency = String(input.currency ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw failure(400, "The currency must be a 3-letter code such as LKR");
  const inclusive = input.inclusiveOfAllowances ?? null;
  if (inclusive !== null && typeof inclusive !== "boolean") throw failure(400, "State whether the salary includes allowances, or leave it unstated");

  const source = input.source;
  if (!source || typeof source !== "object" || Array.isArray(source)) throw failure(400, "Say which document this salary comes from");
  if (!SOURCE_TYPES.includes(source.type)) throw failure(400, "Choose the type of document this salary comes from");
  const cleanSource = {
    type: source.type,
    documentName: text(source.documentName, 150, "Document name"),
    documentDate: text(source.documentDate, 10, "Document date"),
    signedOn: text(source.signedOn, 10, "Signed date"),
    note: text(source.note, 500, "Source note"),
  };
  if (!cleanSource.documentName) throw failure(400, "Enter the name of the document this salary comes from");
  for (const field of ["documentDate", "signedOn"]) {
    if (cleanSource[field] && !validDate(cleanSource[field])) throw failure(400, `${field === "documentDate" ? "Document date" : "Signed date"} must be a valid date`);
  }
  return { effectiveFromMonth: input.effectiveFromMonth, amount, currency, inclusiveOfAllowances: inclusive, source: cleanSource };
};

const idOf = (employeeId, month) => `${employeeId}_${month}`;
const monthBounds = (month) => { const days = datesInMonth(month); return { first: days[0], last: days[days.length - 1] }; };

/** The facts of one contract that matter for comparison. */
const contractFacts = (doc) => {
  const data = doc.data();
  const contract = data.contract || {};
  return {
    contractId: doc.id,
    contractVersion: data.version ?? null,
    startDate: contract.startDate || "",
    endDate: contract.endDate || "",
    amountText: String(contract.salaryAmount ?? ""),
    amount: parseMoney(contract.salaryAmount),
    currency: String(contract.currency || "").toUpperCase(),
    updatedAt: data.updatedAt || "",
  };
};

/**
 * Compare a term with the employment contract(s) in force in its first month.
 *   no_contract  - HR has saved no contract covering that month (not a discrepancy)
 *   match        - every contract in force states the same amount and currency
 *   discrepancy  - a contract states a different amount or currency
 *   unreadable   - a contract's salary is empty or not a plain number
 */
export const compareWithContracts = (term, contracts) => {
  const { first, last } = monthBounds(term.effectiveFromMonth);
  const inForce = contracts
    .filter((contract) => (!contract.startDate || contract.startDate <= last) && (!contract.endDate || contract.endDate >= first))
    .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)) || String(a.updatedAt).localeCompare(String(b.updatedAt)));
  const rows = inForce.map((contract) => {
    let result = "match";
    if (contract.amount === null) result = "unreadable";
    else if (contract.amount !== term.amount || (contract.currency && contract.currency !== term.currency) || !contract.currency) result = "discrepancy";
    return { ...contract, result };
  });
  let outcome = "no_contract";
  if (rows.some((row) => row.result === "discrepancy")) outcome = "discrepancy";
  else if (rows.some((row) => row.result === "unreadable")) outcome = "unreadable";
  else if (rows.length) outcome = "match";
  return {
    outcome,
    termAmount: term.amount,
    termCurrency: term.currency,
    contracts: rows.map(({ updatedAt, ...row }) => row),
  };
};

// Identifies the saved contracts (id, version, written salary, currency) so a change is noticed.
const contractKey = (list) => JSON.stringify((list || []).map((c) => [c.contractId, c.contractVersion, c.amountText, c.currency]).sort());

/** What changed between the contracts HR confirmed against and the contracts saved now. */
const describeChanges = (before, after) => {
  const was = new Map((before || []).map((c) => [c.contractId, c]));
  const is = new Map((after || []).map((c) => [c.contractId, c]));
  const changes = [];
  for (const [contractId, now] of is) {
    const old = was.get(contractId);
    if (!old) changes.push({ contractId, kind: "added", before: null, after: { amountText: now.amountText, currency: now.currency } });
    else if (old.amountText !== now.amountText || old.currency !== now.currency || old.contractVersion !== now.contractVersion) {
      changes.push({ contractId, kind: "edited", before: { amountText: old.amountText, currency: old.currency }, after: { amountText: now.amountText, currency: now.currency } });
    }
  }
  for (const [contractId, old] of was) {
    if (!is.has(contractId)) changes.push({ contractId, kind: "removed", before: { amountText: old.amountText, currency: old.currency }, after: null });
  }
  return changes;
};

/**
 * Does a CONFIRMED term still stand against the contracts saved now? It is "disputed" when a
 * contract disagrees (or cannot be read) and HR has not acknowledged exactly that contract state:
 * either nobody acknowledged it, or a contract changed after the acknowledgement.
 */
export const standingOf = (term, contracts) => {
  if (term.status !== "confirmed") return null;
  const check = compareWithContracts(term, contracts);
  const seen = term.contractCheckAtConfirmation;
  const changed = contractKey(seen?.contracts) !== contractKey(check.contracts);
  const needs = check.outcome === "discrepancy" || check.outcome === "unreadable";
  const disputed = needs && (!seen?.acknowledged || changed);
  return {
    state: disputed ? "disputed" : "confirmed",
    reason: !disputed ? null : changed ? "contract_changed" : "not_acknowledged",
    changedSinceConfirmation: changed,
    confirmedAgainst: (seen?.contracts || []).map(({ contractId, contractVersion, amountText, currency, result }) => ({ contractId, contractVersion, amountText, currency, result })),
    changes: changed ? describeChanges(seen?.contracts, check.contracts) : [],
    check,
  };
};

/** The visible HR acknowledgement of a contract difference, with its earlier entries. */
export const acknowledgementOf = (term) => {
  if (term.status !== "confirmed") return null;
  const seen = term.contractCheckAtConfirmation || {};
  const acknowledged = Boolean(seen.acknowledged);
  return {
    required: acknowledged,
    acknowledged,
    kind: term.acknowledgementKind || "confirmation",
    by: acknowledged ? term.acknowledgedBy || term.confirmedBy || "" : "",
    at: acknowledged ? term.acknowledgedAt || term.confirmedAt || "" : "",
    note: acknowledged ? term.acknowledgementNote ?? term.confirmationNote ?? "" : "",
    contractOutcome: seen.outcome || "",
    contracts: seen.contracts || [],
    earlier: term.acknowledgementHistory || [],
  };
};

const summary = (term) => term && ({
  id: term.id, employeeId: term.employeeId, effectiveFromMonth: term.effectiveFromMonth, amount: term.amount,
  currency: term.currency, inclusiveOfAllowances: term.inclusiveOfAllowances, status: term.status, source: term.source, version: term.version,
});

export const createSalaryTermService = ({ database, now = () => new Date().toISOString() }) => {
  const terms = () => database.collection(TERMS_COLLECTION);
  const actor = (user) => user?.name || user?.email || "HR";
  const shape = (doc) => ({ id: doc.id, ...doc.data() });

  const requireEmployee = async (employeeId) => {
    if (typeof employeeId !== "string" || !ID.test(employeeId)) throw failure(400, "Choose an employee");
    const employee = await database.collection(EMPLOYEES).doc(employeeId).get();
    if (!employee.exists) throw failure(404, "The employee was not found");
    return employee;
  };

  const contractsOf = async (employeeId) => {
    const snapshot = await database.collection(CONTRACTS).where("partyType", "==", "employee").where("partyId", "==", employeeId).get();
    return snapshot.docs.map(contractFacts);
  };

  const termsOf = async (employeeId) => {
    const snapshot = await terms().where("employeeId", "==", employeeId).get();
    return snapshot.docs.map(shape).sort((a, b) => a.effectiveFromMonth.localeCompare(b.effectiveFromMonth));
  };

  const audit = (transaction, entry) => {
    transaction.set(database.collection(AUDIT_COLLECTION).doc(), JSON.parse(JSON.stringify({ ...entry, at: now() })));
  };

  const loadTerm = async (id) => {
    if (typeof id !== "string" || !ID.test(id)) throw failure(404, "The salary record was not found");
    return id;
  };

  // The salary audit log of one employee, oldest first (an equality filter only, so no index is needed).
  const historyOf = async (employeeId) => {
    const snapshot = await database.collection(AUDIT_COLLECTION).where("employeeId", "==", employeeId).get();
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  };

  /**
   * Everything HR needs to review one employee: all terms, each with its contract comparison, its
   * standing (confirmed or disputed after a contract change), its HR acknowledgement, and the audit history.
   */
  const listForEmployee = async (employeeId) => {
    await requireEmployee(employeeId);
    const [own, contracts, history] = await Promise.all([termsOf(employeeId), contractsOf(employeeId), historyOf(employeeId)]);
    return {
      employeeId,
      terms: own.map((term) => {
        const standing = standingOf(term, contracts);
        const standingView = standing && { ...standing };
        if (standingView) delete standingView.check;
        return {
          ...term,
          contractCheck: term.status === "withdrawn" ? null : compareWithContracts(term, contracts),
          standing: standing ? standingView : null,
          acknowledgement: acknowledgementOf(term),
        };
      }),
      history,
    };
  };

  const create = async (employeeId, input, user) => {
    await requireEmployee(employeeId);
    const details = cleanTermInput(input);
    const ref = terms().doc(idOf(employeeId, details.effectiveFromMonth));
    return database.runTransaction(async (transaction) => {
      const existing = await transaction.get(ref);
      const earlier = existing.exists ? existing.data() : null;
      if (earlier && earlier.status !== "withdrawn") {
        throw failure(409, `A ${earlier.status} salary already starts in ${details.effectiveFromMonth}. Edit it while it is a candidate, or withdraw it first.`);
      }
      const timestamp = now();
      const record = {
        employeeId, ...details, status: "candidate", version: (earlier?.version || 0) + 1,
        createdAt: timestamp, createdBy: actor(user), updatedAt: timestamp, updatedBy: actor(user),
        // A withdrawn term for the same month is kept, not overwritten.
        earlierVersions: earlier ? [...(earlier.earlierVersions || []), { ...earlier, earlierVersions: undefined }] : [],
      };
      transaction.set(ref, JSON.parse(JSON.stringify(record)));
      audit(transaction, { action: "salary.candidate.created", employeeId, termId: ref.id, effectiveFromMonth: details.effectiveFromMonth, amount: details.amount, currency: details.currency, source: details.source.type, by: actor(user) });
      return { id: ref.id, ...JSON.parse(JSON.stringify(record)) };
    });
  };

  // Only a candidate can be edited, and the month cannot move (a different month is a different term).
  const update = async (id, input, user) => {
    await loadTerm(id);
    const details = cleanTermInput(input);
    const ref = terms().doc(id);
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw failure(404, "The salary record was not found");
      const current = snapshot.data();
      if (current.status !== "candidate") throw failure(409, current.status === "confirmed"
        ? "A confirmed salary cannot be edited. Withdraw it with a reason and enter a new one."
        : "A withdrawn salary cannot be edited.");
      if (input.version !== current.version) throw failure(409, "This salary was changed by someone else. Close it, reopen it and make your change again.");
      if (details.effectiveFromMonth !== current.effectiveFromMonth) throw failure(400, "The start month cannot be changed. Withdraw this one and enter a new salary for the other month.");
      const record = { ...current, ...details, updatedAt: now(), updatedBy: actor(user), version: current.version + 1 };
      transaction.set(ref, JSON.parse(JSON.stringify(record)));
      audit(transaction, { action: "salary.candidate.edited", employeeId: current.employeeId, termId: id, effectiveFromMonth: current.effectiveFromMonth, amount: details.amount, currency: details.currency, by: actor(user) });
      return { id, ...JSON.parse(JSON.stringify(record)) };
    });
  };

  // HR confirms the figure is final. If the contract disagrees (or cannot be read) the request must
  // acknowledge that, with a written reason; what was shown is stored so a later contract change
  // is noticed.
  const confirm = async (id, { version, finalized, acknowledgeContractDifference, note } = {}, user) => {
    await loadTerm(id);
    if (finalized !== true) throw failure(400, "Confirm that this salary is final before saving it as confirmed");
    const ref = terms().doc(id);
    const first = await ref.get();
    if (!first.exists) throw failure(404, "The salary record was not found");
    const contracts = await contractsOf(first.data().employeeId);
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw failure(404, "The salary record was not found");
      const current = snapshot.data();
      if (current.status === "confirmed") throw failure(409, "This salary is already confirmed.");
      if (current.status !== "candidate") throw failure(409, "A withdrawn salary cannot be confirmed.");
      if (version !== current.version) throw failure(409, "This salary was changed by someone else. Close it, reopen it and try again.");
      const check = compareWithContracts(current, contracts);
      const needsAcknowledgement = check.outcome === "discrepancy" || check.outcome === "unreadable";
      const reason = text(note, 500, "Note");
      if (needsAcknowledgement) {
        if (acknowledgeContractDifference !== true || reason.length < MIN_NOTE_LENGTH) {
          throw failure(409, check.outcome === "discrepancy"
            ? "The saved employment contract states a different salary. Review the difference, then confirm it with a note explaining which figure is correct."
            : "The saved employment contract's salary could not be read. Review it, then confirm with a note.", { contractCheck: check, code: "CONTRACT_CONFIRMATION_REQUIRED" });
        }
      }
      const timestamp = now();
      const record = {
        ...current, status: "confirmed", confirmedAt: timestamp, confirmedBy: actor(user), confirmationNote: reason,
        // The visible HR acknowledgement of a contract difference (only when there was one).
        ...(needsAcknowledgement ? { acknowledgementKind: "confirmation", acknowledgedAt: timestamp, acknowledgedBy: actor(user), acknowledgementNote: reason } : {}),
        // What HR was shown when confirming. A later change to any of these contracts re-opens the question.
        contractCheckAtConfirmation: {
          outcome: check.outcome, acknowledged: needsAcknowledgement,
          contracts: check.contracts.map(({ contractId, contractVersion, amountText, currency, result }) => ({ contractId, contractVersion, amountText, currency, result })),
        },
        updatedAt: timestamp, updatedBy: actor(user), version: current.version + 1,
      };
      transaction.set(ref, JSON.parse(JSON.stringify(record)));
      audit(transaction, { action: "salary.confirmed", employeeId: current.employeeId, termId: id, effectiveFromMonth: current.effectiveFromMonth, amount: current.amount, currency: current.currency, contractOutcome: check.outcome, acknowledged: needsAcknowledgement, by: actor(user) });
      return { id, ...JSON.parse(JSON.stringify(record)), contractCheck: check };
    });
  };

  // A confirmed salary whose contract changed afterwards is "disputed". HR can review the new
  // difference and confirm it again, with a note, without withdrawing the salary: the amount,
  // currency, month and original confirmation stay as they are; the new acknowledgement is added
  // and the earlier one is kept in the term's history.
  const reconfirm = async (id, { version, acknowledgeContractDifference, note } = {}, user) => {
    await loadTerm(id);
    const ref = terms().doc(id);
    const first = await ref.get();
    if (!first.exists) throw failure(404, "The salary record was not found");
    const contracts = await contractsOf(first.data().employeeId);
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw failure(404, "The salary record was not found");
      const current = snapshot.data();
      if (current.status !== "confirmed") throw failure(409, "Only a confirmed salary can be confirmed again. Confirm a candidate with the normal Confirm button.");
      if (version !== current.version) throw failure(409, "This salary was changed by someone else. Close it, reopen it and try again.");
      const standing = standingOf(current, contracts);
      if (standing.state !== "disputed") {
        throw failure(409, "The saved contract agrees with what HR already confirmed, so there is nothing to confirm again.", { code: "NOTHING_TO_RECONFIRM" });
      }
      const reason = text(note, 500, "Note");
      if (acknowledgeContractDifference !== true || reason.length < MIN_NOTE_LENGTH) {
        throw failure(409, "Review the changed contract, tick that you have reviewed it, and write a note (at least 10 characters) saying why this salary is still correct.",
          { contractCheck: standing.check, code: "CONTRACT_RECONFIRMATION_REQUIRED" });
      }
      const timestamp = now();
      const earlier = acknowledgementOf(current);
      const record = {
        ...current,
        acknowledgementKind: "reconfirmation", acknowledgedAt: timestamp, acknowledgedBy: actor(user), acknowledgementNote: reason,
        acknowledgementHistory: [
          ...(current.acknowledgementHistory || []),
          ...(earlier.acknowledged ? [{ kind: earlier.kind, at: earlier.at, by: earlier.by, note: earlier.note, contractOutcome: earlier.contractOutcome, contracts: earlier.contracts }] : []),
        ],
        contractCheckAtConfirmation: {
          outcome: standing.check.outcome, acknowledged: true,
          contracts: standing.check.contracts.map(({ contractId, contractVersion, amountText, currency, result }) => ({ contractId, contractVersion, amountText, currency, result })),
        },
        updatedAt: timestamp, updatedBy: actor(user), version: current.version + 1,
      };
      transaction.set(ref, JSON.parse(JSON.stringify(record)));
      audit(transaction, {
        action: "salary.reconfirmed", employeeId: current.employeeId, termId: id, effectiveFromMonth: current.effectiveFromMonth, amount: current.amount, currency: current.currency,
        previousOutcome: current.contractCheckAtConfirmation?.outcome || "", contractOutcome: standing.check.outcome, reason: standing.reason,
        changedContracts: standing.changes.map(({ contractId, kind }) => ({ contractId, kind })), note: reason, by: actor(user),
      });
      return { id, ...JSON.parse(JSON.stringify(record)), contractCheck: standing.check, acknowledgement: acknowledgementOf(record) };
    });
  };

  const withdraw = async (id, { version, reason } = {}, user) => {
    await loadTerm(id);
    const why = text(reason, 500, "Reason");
    if (why.length < MIN_NOTE_LENGTH) throw failure(400, "Give a reason of at least 10 characters");
    const ref = terms().doc(id);
    const first = await ref.get();
    if (!first.exists) throw failure(404, "The salary record was not found");
    const paid = first.data().status === "confirmed"
      ? (await database.collection(PAYROLL).where("employeeId", "==", first.data().employeeId).get()).docs
        .map((doc) => doc.data()).filter((record) => record.paymentStatus === "Paid" && String(record.period) >= first.data().effectiveFromMonth)
      : [];
    if (paid.length) throw failure(409, "Payroll for this employee has already been paid from this month onward, so this salary cannot be withdrawn.");
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw failure(404, "The salary record was not found");
      const current = snapshot.data();
      if (current.status === "withdrawn") throw failure(409, "This salary is already withdrawn.");
      if (version !== current.version) throw failure(409, "This salary was changed by someone else. Close it, reopen it and try again.");
      const timestamp = now();
      const record = { ...current, status: "withdrawn", withdrawnAt: timestamp, withdrawnBy: actor(user), withdrawalReason: why, updatedAt: timestamp, updatedBy: actor(user), version: current.version + 1 };
      transaction.set(ref, JSON.parse(JSON.stringify(record)));
      audit(transaction, { action: "salary.withdrawn", employeeId: current.employeeId, termId: id, effectiveFromMonth: current.effectiveFromMonth, previousStatus: current.status, by: actor(user) });
      return { id, ...JSON.parse(JSON.stringify(record)) };
    });
  };

  /**
   * Which salary applies to an employee in a month? Never guesses:
   *   confirmed             - the governing term is confirmed and the contract check still stands
   *   pending_confirmation  - the governing term is only a candidate (no salary is selected)
   *   discrepancy           - the contract now differs from what HR confirmed against (or from the term)
   *   missing               - no term starts on or before that month
   * The governing term is the latest non-withdrawn one starting on or before the month; if that one
   * is not confirmed the answer is NOT an older confirmed term.
   */
  const resolve = async (employeeId, month) => {
    await requireEmployee(employeeId);
    if (!isValidMonth(month)) throw failure(400, "Choose the month as YYYY-MM");
    const [own, contracts] = await Promise.all([termsOf(employeeId), contractsOf(employeeId)]);
    const governing = own.filter((term) => term.status !== "withdrawn" && term.effectiveFromMonth <= month).at(-1);
    if (!governing) return { employeeId, month, status: "missing", amount: null, currency: null, term: null, message: "No salary has been entered for this month." };
    if (governing.status === "candidate") {
      return { employeeId, month, status: "pending_confirmation", amount: null, currency: null, term: summary(governing), message: "The salary for this month is only a candidate. HR must confirm it before it is used." };
    }
    const standing = standingOf(governing, contracts);
    const check = standing.check;
    if (standing.state === "disputed") {
      const changedAfter = standing.reason === "contract_changed";
      return { employeeId, month, status: "discrepancy", amount: null, currency: null, term: summary(governing), contractCheck: check, disputeReason: standing.reason, contractChanges: standing.changes,
        message: changedAfter ? "A saved employment contract changed after HR confirmed this salary and now disagrees with it. HR must review the change and confirm again." : "The saved employment contract disagrees with this salary and HR has not confirmed that difference. Review and confirm it again." };
    }
    return { employeeId, month, status: "confirmed", amount: governing.amount, currency: governing.currency, term: summary(governing), contractCheck: check, message: "" };
  };

  return { listForEmployee, create, update, confirm, reconfirm, withdraw, resolve };
};
