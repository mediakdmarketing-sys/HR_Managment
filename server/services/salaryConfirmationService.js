// Salary confirmation before payment. HR makes a statement from the saved payroll, emails the employee a
// private link, and the employee confirms it or reports an issue after a one-time code sent to the same
// company email. Only hashes of the link, the code and the session are stored.
//
// An answer never changes payroll or attendance. It only holds payment while it is waiting or disputed,
// and it stops counting as soon as the payroll is saved again.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { statementProblem } from "../utils/salaryStatement.js";

export const CONFIRMATIONS = "salaryConfirmations";
export const AUDIT = "salaryConfirmationAuditLog";
export const STATUS = {
  draft: "Draft",
  pending: "Pending Employee Confirmation",
  confirmed: "Confirmed by Employee",
  disputed: "Disputed by Employee",
  review: "Under HR Review",
  resolved: "Resolved",
  ready: "Ready for Finalization",
};
export const LINK_DAYS = 7;
export const CODE_MINUTES = 10;
export const SESSION_MINUTES = 30;
export const MAX_CODE_ATTEMPTS = 5;
export const MAX_CODES_PER_HOUR = 5;
export const MAX_FAILURES_PER_DAY = 15;
export const CODE_REQUESTED = "If this link is valid, a code has been sent to the company email address on record. It works for 10 minutes.";
export const OUTDATED = "The payroll was saved again after this statement was made. Make a new statement and send it again.";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const failure = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const badCode = () => failure(401, "The code is not valid or has expired. Ask for a new code.", "CODE_INVALID");
const noSession = () => failure(401, "Your session has ended. Open the link from your email and verify again.", "SESSION_ENDED");

const outdatedFor = (confirmation, record) => Boolean(confirmation) && confirmation.recordUpdatedAt !== String(record?.updatedAt || "");

/** Why this month may not be paid because of its confirmation; "" when nothing stands in the way. */
export const confirmationHold = (confirmation, record) => {
  if (!confirmation || record?.paymentStatus === "Paid") return "";
  const { status } = confirmation;
  if (status === STATUS.pending) return "The employee has not answered the salary confirmation yet. Wait for the answer or cancel the request.";
  if (status === STATUS.disputed || status === STATUS.review) return "The employee disputed this salary. Review and resolve the dispute first.";
  if ([STATUS.confirmed, STATUS.resolved, STATUS.ready].includes(status) && outdatedFor(confirmation, record)) return OUTDATED;
  return "";
};

/** What the payroll list shows for one employee's month. */
export const confirmationSummary = (confirmation, record) => (confirmation
  ? { status: confirmation.status, outdated: record?.paymentStatus !== "Paid" && outdatedFor(confirmation, record) }
  : null);

export function createSalaryConfirmation({ database, source, mail, linkBase, now = () => Date.now(), newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0") }) {
  const confirmations = () => database.collection(CONFIRMATIONS);
  const challenges = () => database.collection("salaryConfirmationChallenges");
  const sessions = () => database.collection("salaryConfirmationSessions");
  const stamp = () => new Date(now()).toISOString();
  const key = (employeeId, period) => {
    if (!ID.test(String(employeeId)) || !PERIOD.test(String(period))) throw failure(404, "Not found");
    return `${employeeId}_${period}`;
  };
  const audit = (action, confirmation, by, note = "") => database.collection(AUDIT).doc().set({
    action, employeeId: confirmation.employeeId, period: confirmation.period, version: confirmation.version, status: confirmation.status, by, at: stamp(), note,
  });
  const read = async (id) => (await confirmations().doc(id).get()).data() || null;
  // What leaves the server: never the token hashes.
  const shown = (confirmation, record) => {
    if (!confirmation) return null;
    const { tokenHash, ...rest } = confirmation;
    return { ...rest, outdated: record?.paymentStatus !== "Paid" && outdatedFor(confirmation, record), expired: confirmation.status === STATUS.pending && confirmation.expiresAt <= now() };
  };
  const historyOf = async (employeeId, period) => (await database.collection(AUDIT).where("employeeId", "==", employeeId).get()).docs
    .map((doc) => doc.data())
    .filter((entry) => entry.period === period)
    .sort((a, b) => b.at.localeCompare(a.at));

  // A change of status, checked and written in one transaction.
  const change = (id, from, work) => database.runTransaction(async (transaction) => {
    const reference = confirmations().doc(id);
    const current = (await transaction.get(reference)).data() || null;
    if (!current) throw failure(404, "There is no statement for this month.");
    if (!from.includes(current.status)) throw failure(409, `This is not possible while the statement is "${current.status}".`);
    const next = { ...current, ...work(current), updatedAt: stamp() };
    transaction.set(reference, next);
    return next;
  });

  const view = async (employeeId, period) => {
    const id = key(employeeId, period);
    const [{ record }, confirmation, history] = await Promise.all([source(employeeId, period), read(id), historyOf(employeeId, period)]);
    return { confirmation: shown(confirmation, record), history, problem: statementProblem(record) };
  };

  // A new statement from the saved payroll. It replaces the earlier one, whose link stops working.
  const generate = async (employeeId, period, actor) => {
    const id = key(employeeId, period);
    const { record, statement, hold } = await source(employeeId, period);
    const problem = statementProblem(record) || hold;
    if (problem) throw failure(409, problem);
    const previous = await read(id);
    if (previous?.status === STATUS.pending) throw failure(409, "A statement is waiting for the employee. Cancel that request first.");
    if (previous && [STATUS.disputed, STATUS.review].includes(previous.status)) throw failure(409, "Resolve the dispute before making a new statement.");
    const next = {
      employeeId, period, version: (previous?.version || 0) + 1, status: STATUS.draft, statement,
      recordUpdatedAt: String(record.updatedAt || ""), createdAt: stamp(), createdBy: actor, updatedAt: stamp(),
      tokenHash: "", sentAt: "", expiresAt: 0, response: null, resolution: null,
    };
    await confirmations().doc(id).set(next);
    await audit("generated", next, actor);
    return view(employeeId, period);
  };

  const send = async (employeeId, period, actor, origin) => {
    const id = key(employeeId, period);
    const [{ record, employee, hold }, current] = await Promise.all([source(employeeId, period), read(id)]);
    if (!current) throw failure(409, "Make the statement first.");
    const expired = current.status === STATUS.pending && current.expiresAt <= now();
    if (current.status !== STATUS.draft && !expired) throw failure(409, `This is not possible while the statement is "${current.status}".`);
    if (statementProblem(record) || hold) throw failure(409, statementProblem(record) || hold);
    if (outdatedFor(current, record)) throw failure(409, OUTDATED);
    if (employee?.status === "Archived") throw failure(409, "This employee is archived, so nothing is sent to them.");
    if (!employee?.email) throw failure(409, "This employee has no company email address. Add it first.");
    const base = linkBase(origin);
    if (!base) throw failure(409, "The app's web address (APP_URL) is not configured on the server, so a link cannot be made.");
    const token = randomBytes(32).toString("base64url");
    const expiresAt = now() + LINK_DAYS * DAY;
    try {
      // In the fragment, so the token is never sent to a web server or written to its logs.
      await mail.link({ to: employee.email, name: employee.name, period, link: `${base}/salary-confirmation#t=${token}`, days: LINK_DAYS });
    } catch (error) {
      console.error("Salary confirmation email failed:", error.code || "error");
      await audit("email_failed", current, actor);
      throw failure(502, "The email could not be sent. Check the email settings and try again.");
    }
    const next = await change(id, [current.status], () => ({ status: STATUS.pending, tokenHash: sha256(token), sentAt: stamp(), sentBy: actor, expiresAt }));
    await audit("sent", next, actor);
    return view(employeeId, period);
  };

  // HR's own steps. `from` is the statuses each one may start from.
  const steps = {
    cancel: { from: [STATUS.pending], to: STATUS.draft, fields: () => ({ tokenHash: "", expiresAt: 0 }) },
    startReview: { from: [STATUS.disputed], to: STATUS.review },
    resolve: { from: [STATUS.review], to: STATUS.resolved, needsNote: true },
    markReady: { from: [STATUS.confirmed, STATUS.resolved], to: STATUS.ready },
  };
  const act = async (employeeId, period, action, actor, note = "") => {
    const step = steps[action];
    if (!step) throw failure(400, "Unknown action");
    const text = String(note ?? "").trim();
    if (step.needsNote && (text.length < 10 || text.length > 1000)) throw failure(400, "Say what was checked or changed (10 to 1,000 characters).");
    const id = key(employeeId, period);
    const { record } = await source(employeeId, period);
    if (record?.paymentStatus === "Paid") throw failure(409, "This month is already paid.");
    const next = await change(id, step.from, (current) => {
      if (action === "markReady" && outdatedFor(current, record)) throw failure(409, OUTDATED);
      return {
        status: step.to,
        ...(step.fields?.() || {}),
        ...(action === "resolve" ? { resolution: { note: text, by: actor, at: stamp() } } : {}),
      };
    });
    await audit(action, next, actor, text);
    return view(employeeId, period);
  };

  // ----- The employee's side -----

  const linkFor = async (tokenHash) => {
    const found = await confirmations().where("tokenHash", "==", tokenHash).get();
    const confirmation = found.docs[0]?.data();
    if (!confirmation || confirmation.expiresAt <= now()) return null;
    const { employee, record } = await source(confirmation.employeeId, confirmation.period, { statement: false });
    return employee && employee.status !== "Archived" ? { confirmation, employee, record, id: `${confirmation.employeeId}_${confirmation.period}` } : null;
  };

  const requestCode = async (token) => {
    const answer = { message: CODE_REQUESTED };
    if (!TOKEN.test(String(token))) return answer;
    const tokenHash = sha256(token);
    const found = await linkFor(tokenHash);
    if (!found) return answer;
    const code = newCode();
    const reference = challenges().doc(found.id);
    const send_ = await database.runTransaction(async (transaction) => {
      const current = (await transaction.get(reference)).data() || {};
      const time = now();
      const recent = (current.sentAt || []).filter((at) => time - at < HOUR);
      if ((current.lockedUntil || 0) > time || recent.length >= MAX_CODES_PER_HOUR || (recent.length && time - recent.at(-1) < MINUTE)) return false;
      transaction.set(reference, {
        tokenHash, codeHash: sha256(`${tokenHash}:${code}`), expiresAt: time + CODE_MINUTES * MINUTE, attempts: 0,
        sentAt: [...recent, time], failedAt: current.failedAt || [], lockedUntil: 0,
      });
      return true;
    });
    if (!send_) return answer;
    try {
      await mail.code({ to: found.employee.email, name: found.employee.name, code, minutes: CODE_MINUTES });
    } catch (error) {
      console.error("Salary confirmation code email failed:", error.code || "error");
    }
    return answer;
  };

  const verify = async (token, code) => {
    if (!TOKEN.test(String(token)) || !/^\d{6}$/.test(String(code))) throw badCode();
    const tokenHash = sha256(token);
    const found = await linkFor(tokenHash);
    if (!found) throw badCode();
    const reference = challenges().doc(found.id);
    const accepted = await database.runTransaction(async (transaction) => {
      const current = (await transaction.get(reference)).data();
      const time = now();
      if (!current?.codeHash || current.tokenHash !== tokenHash || current.expiresAt <= time || current.attempts >= MAX_CODE_ATTEMPTS || current.lockedUntil > time) return false;
      if (timingSafeEqual(Buffer.from(current.codeHash), Buffer.from(sha256(`${tokenHash}:${code}`)))) {
        transaction.set(reference, { ...current, codeHash: "", attempts: 0 });
        return true;
      }
      const failedAt = [...(current.failedAt || []).filter((at) => time - at < DAY), time];
      transaction.set(reference, { ...current, attempts: current.attempts + 1, failedAt, lockedUntil: failedAt.length >= MAX_FAILURES_PER_DAY ? time + DAY : 0 });
      return false;
    });
    if (!accepted) {
      await audit("code_failed", found.confirmation, "Employee link");
      throw badCode();
    }
    const session = randomBytes(32).toString("base64url");
    await sessions().doc(sha256(session)).set({ id: found.id, tokenHash, verifiedAt: stamp(), expiresAt: now() + SESSION_MINUTES * MINUTE });
    await audit("code_verified", found.confirmation, "Employee link");
    return { session, expiresInMinutes: SESSION_MINUTES };
  };

  // Checked on every request: cancelling or replacing the statement ends the session at once.
  const who = async (session) => {
    if (!TOKEN.test(String(session))) throw noSession();
    const record = (await sessions().doc(sha256(session)).get()).data();
    if (!record || record.expiresAt <= now()) throw noSession();
    const found = await linkFor(record.tokenHash);
    if (!found || found.id !== record.id) throw noSession();
    return { ...found, verifiedAt: record.verifiedAt };
  };

  const overview = async (session) => {
    const { confirmation, record } = await who(session);
    const { status, statement, response, resolution } = confirmation;
    return {
      status, statement,
      response: response && { decision: response.decision, comment: response.comment, at: response.at },
      resolution: resolution && { note: resolution.note, at: resolution.at },
      outdated: outdatedFor(confirmation, record),
      canRespond: status === STATUS.pending && !outdatedFor(confirmation, record),
    };
  };

  const respond = async (session, body = {}) => {
    const { confirmation, employee, record, id, verifiedAt } = await who(session);
    if (!["confirm", "dispute"].includes(body.decision)) throw failure(400, "Choose Confirm or Report an issue.");
    const comment = String(body.comment ?? "").trim();
    if (body.decision === "dispute" && (comment.length < 5 || comment.length > 2000)) throw failure(400, "Say what is wrong (5 to 2,000 characters).");
    if (outdatedFor(confirmation, record)) throw failure(409, "HR has changed this payroll since the statement was sent. A new statement will follow.");
    const next = await change(id, [STATUS.pending], () => ({
      status: body.decision === "confirm" ? STATUS.confirmed : STATUS.disputed,
      response: { decision: body.decision, comment: body.decision === "dispute" ? comment : "", by: employee.name || employee.id, employeeId: employee.id, at: stamp(), method: "email link and one-time code", verifiedAt },
    }));
    await audit(body.decision === "confirm" ? "confirmed_by_employee" : "disputed_by_employee", next, employee.name || employee.id, next.response.comment);
    return { status: next.status };
  };

  return { view, generate, send, act, requestCode, verify, overview, respond };
}
