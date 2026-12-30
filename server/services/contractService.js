// Contract forms: the details HR fills in for an employee or a recruitment candidate, saved so
// they can be edited and printed again. The company's agreement wording lives in the client
// (letters/contractStandard.js); "terms" holds anything HR adds to it.

const COLLECTION = "employmentContracts";
// Renewals are stored apart from original contracts: a renewal continues an employment, so its start date is
// never a joining date. Salary checks read both.
export const RENEWALS_COLLECTION = "contractRenewals";
const AUDIT_COLLECTION = "contractAuditLog";
const MIN_REASON_LENGTH = 10;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const PARTY_COLLECTIONS = { employee: "employees", candidate: "recruitmentCandidates" };
export const CONTRACT_TYPES = ["Full-time", "Part-time", "Contract", "Internship"];

// Allowed fields and their maximum length.
const FIELDS = {
  date: 10, referenceNo: 80, title: 10, fullName: 120, address: 500, nationalId: 40, email: 200, phone: 40,
  designation: 150, department: 100, reportingTo: 120, contractType: 20, startDate: 10, endDate: 10,
  currency: 3, salaryAmount: 20, salaryWords: 200, paymentDay: 20, workDays: 100, workHours: 150,
  terms: 20000, signatoryName: 120, signatoryTitle: 120,
  // The company's full agreement: which layout it prints with and what fills it.
  format: 20, agreementDate: 10, duties: 8000, probationPeriod: 80, leavePolicy: 2000, noticePeriod: 80, includedClauses: 200,
  initialSalaryAmount: 20, initialSalaryWords: 200, salaryChangeMonth: 7,
  referee1Name: 120, referee1Position: 120, referee1Company: 150, referee1Relation: 120, referee1Email: 200, referee1Phone: 40,
  referee2Name: 120, referee2Position: 120, referee2Company: 150, referee2Relation: 120, referee2Email: 200, referee2Phone: 40,
};
const DATE_FIELDS = ["date", "startDate", "endDate", "agreementDate"];

const failure = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const validDate = (value) => {
  const time = Date.parse(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};

export const cleanContract = (input) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw failure(400, "Contract details are required");
  const unknown = Object.keys(input).filter((key) => !(key in FIELDS));
  if (unknown.length) throw failure(400, `Unknown contract field: ${unknown[0]}`);
  const contract = {};
  for (const [field, max] of Object.entries(FIELDS)) {
    const value = String(input[field] ?? "").replace(/\r\n/g, "\n").trim();
    if (value.length > max) throw failure(400, `${field} must be ${max} characters or fewer`);
    contract[field] = value;
  }
  if (!contract.fullName) throw failure(400, "Full name is required");
  for (const field of DATE_FIELDS) {
    if (contract[field] && !validDate(contract[field])) throw failure(400, `${field} must be a valid date`);
  }
  if (contract.startDate && contract.endDate && contract.endDate < contract.startDate) {
    throw failure(400, "The end date cannot be before the start date");
  }
  if (contract.contractType && !CONTRACT_TYPES.includes(contract.contractType)) throw failure(400, "Choose a listed contract type");
  if (contract.salaryAmount && !/^\d[\d,]*(\.\d{1,2})?$/.test(contract.salaryAmount)) throw failure(400, "Salary must be a number");
  return contract;
};

// A contract's salary is used by payroll checks, so setting or changing it needs the password typed again, and
// the old and new figures are kept with who, when and why. "40,000" and "40000" are the same figure.
const salaryOf = (contract) => {
  const amount = String(contract?.salaryAmount ?? "").replace(/,/g, "").trim();
  return amount ? { amount: Number(amount), currency: contract.currency || "" } : null;
};
const sameSalary = (before, after) => JSON.stringify(salaryOf(before)) === JSON.stringify(salaryOf(after));
const requirePassword = (passwordRecent) => {
  if (!passwordRecent) throw Object.assign(failure(403, "Please confirm your password to change a contract's salary."), { code: "REAUTH_REQUIRED" });
};

export const createContractService = ({ database, now = () => new Date().toISOString(), snapshot: takeSnapshot }) => {
  const collection = () => database.collection(COLLECTION);
  const renewals = () => database.collection(RENEWALS_COLLECTION);
  const actor = (user) => user?.name || user?.email || "HR";
  const shape = (isRenewal) => (doc) => ({ id: doc.id, ...doc.data(), isRenewal });

  const list = async () => {
    const [originals, renewed] = await Promise.all([collection().get(), renewals().get()]);
    return [...originals.docs.map(shape(false)), ...renewed.docs.map(shape(true))].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  };

  const salaryAudit = (transaction, { contractId, record, before, reason }) => transaction.set(database.collection(AUDIT_COLLECTION).doc(), {
    action: before ? "contract.salaryChanged" : "contract.salarySet", contractId, partyType: record.partyType, partyId: record.partyId,
    before: salaryOf(before), after: salaryOf(record.contract), reason, by: record.updatedBy, at: record.updatedAt,
  });

  const create = async ({ partyType, partyId, contract, isRenewal = false, assets }, user, { passwordRecent = false } = {}) => {
    const partyCollection = PARTY_COLLECTIONS[partyType];
    if (!partyCollection || typeof partyId !== "string" || !ID.test(partyId)) {
      throw failure(400, "Choose the employee or candidate this contract is for");
    }
    if (typeof isRenewal !== "boolean") throw failure(400, "Say whether this is a contract renewal");
    if (isRenewal && partyType !== "employee") throw failure(400, "Only an employee contract can be a renewal");
    const details = cleanContract(contract);
    const party = await database.collection(partyCollection).doc(partyId).get();
    if (!party.exists) throw failure(404, `The ${partyType} was not found`);
    if (salaryOf(details)) requirePassword(passwordRecent);
    const timestamp = now();
    const snapshot = takeSnapshot ? await takeSnapshot(assets, user) : undefined;
    const record = { partyType, partyId, contract: details, ...(snapshot ? { snapshot } : {}), createdAt: timestamp, createdBy: actor(user), updatedAt: timestamp, updatedBy: actor(user), version: 1 };
    const ref = (isRenewal ? renewals() : collection()).doc();
    await database.runTransaction(async (transaction) => {
      transaction.set(ref, record);
      if (salaryOf(details)) salaryAudit(transaction, { contractId: ref.id, record, before: null, reason: "New contract" });
    });
    return { id: ref.id, ...record, isRenewal };
  };

  // Which of the two stores holds a contract: read inside the transaction.
  const locate = async (transaction, id) => {
    const original = await transaction.get(collection().doc(id));
    if (original.exists) return { isRenewal: false, ref: collection().doc(id), snapshot: original };
    const renewal = await transaction.get(renewals().doc(id));
    if (renewal.exists) return { isRenewal: true, ref: renewals().doc(id), snapshot: renewal };
    throw failure(404, "The contract was not found");
  };

  // `version` stops one HR user silently overwriting another's newer save.
  const update = async (id, { contract, version, salaryReason, assets }, user, { passwordRecent = false } = {}) => {
    if (typeof id !== "string" || !ID.test(id)) throw failure(404, "The contract was not found");
    const details = cleanContract(contract);
    const look = takeSnapshot ? await takeSnapshot(assets, user) : undefined;
    return database.runTransaction(async (transaction) => {
      const { ref, snapshot, isRenewal } = await locate(transaction, id);
      const current = snapshot.data();
      if (version !== current.version) throw failure(409, "This contract was changed by someone else. Close it, reopen it and make your change again.");
      // The earlier look is kept beside the earlier version number.
      const earlier = current.snapshot ? { snapshotHistory: [...(current.snapshotHistory || []), { ...current.snapshot, version: current.version }].slice(-20) } : {};
      const record = { ...current, contract: details, ...(look ? { snapshot: look, ...earlier } : {}), updatedAt: now(), updatedBy: actor(user), version: current.version + 1 };
      if (!sameSalary(current.contract, details)) {
        requirePassword(passwordRecent);
        const why = String(salaryReason ?? "").trim();
        if (why.length < MIN_REASON_LENGTH || why.length > 500) throw failure(400, "Give a reason of 10 to 500 characters for changing the salary");
        salaryAudit(transaction, { contractId: id, record, before: current.contract, reason: why });
      }
      transaction.set(ref, record);
      return { id, ...record, isRenewal };
    });
  };

  // HR moves an employee contract between "original" and "renewal". The document keeps its ID and contents;
  // who, when and why are kept on it and in the contract audit log.
  const setRenewal = async (id, { isRenewal, version, reason } = {}, user) => {
    if (typeof id !== "string" || !ID.test(id)) throw failure(404, "The contract was not found");
    if (typeof isRenewal !== "boolean") throw failure(400, "Say whether this is a contract renewal");
    const why = String(reason ?? "").trim();
    if (why.length < MIN_REASON_LENGTH || why.length > 500) throw failure(400, "Give a reason of 10 to 500 characters");
    return database.runTransaction(async (transaction) => {
      const found = await locate(transaction, id);
      const current = found.snapshot.data();
      if (current.partyType !== "employee") throw failure(400, "Only an employee contract can be a renewal");
      if (version !== current.version) throw failure(409, "This contract was changed by someone else. Close it, reopen it and try again.");
      if (found.isRenewal === isRenewal) throw failure(409, isRenewal ? "This contract is already a renewal." : "This contract is already an original contract.");
      const timestamp = now();
      const change = { isRenewal, reason: why, by: actor(user), at: timestamp };
      const record = { ...current, renewalHistory: [...(current.renewalHistory || []), change], updatedAt: timestamp, updatedBy: actor(user), version: current.version + 1 };
      transaction.set((isRenewal ? renewals() : collection()).doc(id), record);
      transaction.delete(found.ref);
      transaction.set(database.collection(AUDIT_COLLECTION).doc(), { action: isRenewal ? "contract.movedToRenewals" : "contract.movedToOriginals", contractId: id, employeeId: current.partyId, ...change });
      return { id, ...record, isRenewal };
    });
  };

  return { list, create, update, setRenewal };
};
