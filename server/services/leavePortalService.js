// The employee's leave page: a private link sent to their company email, a one-time code sent to the same
// address, and a short session. Only hashes of the link, the code and the session are stored.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { LEAVE_TYPES } from "../utils/leavePolicy.js";
import { officialToday } from "../utils/officialTime.js";

export const CODE_MINUTES = 10;
export const MAX_CODE_ATTEMPTS = 5;
export const SESSION_MINUTES = 30;
export const MAX_CODES_PER_HOUR = 5;
// Wrong codes in a day before the page locks for a day, however many new codes were asked for.
export const MAX_FAILURES_PER_DAY = 15;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const EMPLOYEE_ID = /^[A-Za-z0-9_-]{1,64}$/;

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const failure = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });

// One answer whatever the reason, so nothing says whether a link, an account or an address exists.
export const CODE_REQUESTED = "If this link is valid, a code has been sent to the company email address on record. It works for 10 minutes.";
const badCode = () => failure(401, "The code is not valid or has expired. Ask for a new code.", "CODE_INVALID");
const noSession = () => failure(401, "Your session has ended. Open the link from your email and verify again.", "SESSION_ENDED");

const lastDayOf = (employee) => String(employee?.lastWorkingDate || "").slice(0, 10);

// Why this person may not use the leave page; empty when they may. Whether a link exists plays no part.
export const ineligibleReason = (employee, today = officialToday()) => {
  if (!employee) return "No employee record";
  if (employee.status === "Archived") return "Archived";
  if (employee.status !== "Active") return "Inactive";
  return lastDayOf(employee) && lastDayOf(employee) < today ? "Last Working Date Passed" : "";
};
export const eligible = (employee, today = officialToday()) => !ineligibleReason(employee, today);
// A send that never finished (a crashed server) stops blocking after this.
const SENDING_TIMEOUT = 2 * MINUTE;

export function createLeavePortal({ database, mail, submitLeave, linkBase, now = () => Date.now(), newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0") }) {
  const links = () => database.collection("leavePortalLinks");
  const challenges = () => database.collection("leavePortalChallenges");
  const sessions = () => database.collection("leavePortalSessions");
  const employees = () => database.collection("employees");
  const stamp = () => new Date(now()).toISOString();

  const audit = (action, employeeId, actor, extra = {}) => database.collection("leaveAuditLog").doc().set({
    action, employeeId, actor, at: stamp(), reason: "", ...extra,
  });

  const employeeOf = async (employeeId) => {
    const snapshot = await employees().doc(employeeId).get();
    return snapshot.exists ? { ...snapshot.data(), id: employeeId } : null;
  };

  // The link a token opens, only while it is the current one and its owner may still use it.
  const linkFor = async (tokenHash) => {
    const found = await links().where("tokenHash", "==", tokenHash).get();
    const link = found.docs[0]?.data();
    if (!link || link.revokedAt) return null;
    const employee = await employeeOf(link.employeeId);
    return eligible(employee, officialToday(new Date(now()))) ? { link, employee } : null;
  };

  const todayNow = () => officialToday(new Date(now()));
  // What HR sees: the state of the link, and separately whether the person may use the page.
  const describe = (employee, link) => {
    const reason = ineligibleReason(employee, todayNow());
    const state = !link ? "none" : link.revokedAt ? "revoked" : reason ? "disabled" : link.emailedAt ? "active" : "unsent";
    return { status: state, eligible: !reason, reason };
  };

  const status = async (employeeId) => {
    if (!EMPLOYEE_ID.test(String(employeeId))) throw failure(404, "Employee not found");
    const employee = await employeeOf(employeeId);
    if (!employee) throw failure(404, "Employee not found");
    const link = (await links().doc(employeeId).get()).data();
    const history = (await database.collection("leaveAuditLog").where("employeeId", "==", employeeId).get()).docs
      .map((doc) => doc.data()).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20);
    return {
      ...describe(employee, link),
      email: employee.email || "",
      createdAt: link?.createdAt || "", regeneratedAt: link?.regeneratedAt || "", revokedAt: link?.revokedAt || "",
      emailedAt: link?.emailedAt || "",
      history,
    };
  };

  // Every employee record, whatever its status, with its link.
  const list = async () => {
    const byId = new Map((await links().get()).docs.map((doc) => [doc.id, doc.data()]));
    return (await employees().get()).docs
      .map((doc) => {
        const employee = doc.data();
        const link = byId.get(doc.id);
        return { employeeId: doc.id, name: employee.name || "", email: employee.email || "", ...describe(employee, link), emailedAt: link?.emailedAt || "" };
      })
      .sort((a, b) => a.name.localeCompare(b.name) || a.employeeId.localeCompare(b.employeeId));
  };

  // Making a link and giving access are separate: a link can be made for any record, and the page checks
  // eligibility on every visit. A link is emailed only to someone who could use it. The link itself is
  // never stored or returned. A replacement takes over only once its email has been sent.
  const issue = async (employeeId, actor, origin, { regenerate, onlyUnsent = false }) => {
    if (!EMPLOYEE_ID.test(String(employeeId))) throw failure(404, "Employee not found");
    const employee = await employeeOf(employeeId);
    if (!employee) throw failure(404, "Employee not found");
    const reason = ineligibleReason(employee, todayNow());
    const sendable = !reason && Boolean(employee.email);
    if (regenerate && reason) throw failure(409, `A new link cannot be sent: ${reason}.`);
    if (regenerate && !employee.email) throw failure(409, "This employee has no company email address. Add it first.");
    const base = linkBase(origin);
    if (!base) throw failure(409, "The app's web address (APP_URL) is not configured on the server, so a link cannot be made.");
    const token = randomBytes(32).toString("base64url");
    const tokenHash = sha256(token);
    const reference = links().doc(employeeId);

    // Claimed in a transaction, so two clicks or two bulk runs cannot make two links at once.
    const previous = await database.runTransaction(async (transaction) => {
      const current = (await transaction.get(reference)).data();
      if (current?.sendingSince && now() - current.sendingSince < SENDING_TIMEOUT) throw failure(409, "A leave link is already being sent to this employee. Try again in a moment.", "LINK_BUSY");
      // The bulk run checks again here: another run may have sent or revoked it since it looked.
      if (onlyUnsent && (current?.emailedAt || current?.revokedAt)) throw failure(409, "Already has a link.", "LINK_BUSY");
      if (!regenerate && current && !current.revokedAt) throw failure(409, "This employee already has a leave link. Use Regenerate and Send.", onlyUnsent ? "LINK_BUSY" : undefined);
      const fresh = { employeeId, tokenHash, createdAt: current?.createdAt || stamp(), createdBy: current?.createdBy || actor, regeneratedAt: null, revokedAt: null, emailedAt: null };
      if (!sendable) transaction.set(reference, fresh);
      else if (!current) transaction.set(reference, { ...fresh, sendingSince: now() });
      else transaction.set(reference, { ...current, pendingTokenHash: tokenHash, sendingSince: now() });
      return current || null;
    });
    await audit(previous ? "link_regenerated" : "link_created", employeeId, actor);

    let emailed = false;
    let message = "";
    if (sendable) {
      try {
        // In the fragment, so the token is never sent to a web server or written to its logs.
        await mail.link({ to: employee.email, name: employee.name, link: `${base}/leave-request#t=${token}` });
        emailed = true;
      } catch (error) {
        console.error("Leave link email failed:", error.code || "error");
      }
      const applied = await database.runTransaction(async (transaction) => {
        const current = (await transaction.get(reference)).data();
        if (!current || (current.pendingTokenHash || current.tokenHash) !== tokenHash) return false;
        const { pendingTokenHash, sendingSince, ...kept } = current;
        // Revoked while the email was on its way: the new link stays off too.
        const revokedMeanwhile = current.revokedAt !== (previous?.revokedAt ?? null);
        if (!emailed || revokedMeanwhile) transaction.set(reference, kept);
        else transaction.set(reference, { ...kept, tokenHash, revokedAt: null, emailedAt: stamp(), regeneratedAt: previous ? stamp() : null });
        return emailed && !revokedMeanwhile;
      });
      await audit(emailed ? "email_sent" : "email_failed", employeeId, actor);
      if (!emailed) message = previous && !previous.revokedAt
        ? "The email could not be sent. The earlier link still works."
        : "The link was made but the email could not be sent. Check the email settings, then send it again.";
      else message = applied ? `The leave link was emailed to ${employee.email}.` : "The link was revoked while it was being sent, so it does not work.";
      emailed = applied;
    } else {
      message = `The link was made but not emailed: ${reason || "no company email address"}.`;
    }
    return { ...(await status(employeeId)), emailed, sendFailed: sendable && !emailed, message };
  };

  // The first roll-out: a link for every record that has none. Nothing already sent or revoked is touched.
  const createAll = async (actor, origin) => {
    if (!linkBase(origin)) throw failure(409, "The app's web address (APP_URL) is not configured on the server, so links cannot be made.");
    const rows = [];
    for (const person of await list()) {
      const { employeeId, name, reason } = person;
      const add = (outcome, message) => rows.push({ employeeId, name, reason, outcome, message });
      try {
        const link = (await links().doc(employeeId).get()).data();
        const canSend = !reason && Boolean(person.email);
        if (link?.revokedAt) add("skipped", "Has a revoked link. Use Regenerate and Send on the employee's page.");
        else if (link?.emailedAt) add("skipped", "Already has a link.");
        else if (link && !canSend) add("skipped", `Already made, not emailed: ${reason || "no company email address"}.`);
        else {
          const result = await issue(employeeId, actor, origin, { regenerate: Boolean(link), onlyUnsent: true });
          add(result.emailed ? "sent" : result.sendFailed ? "failed" : "made", result.message);
        }
      } catch (error) {
        if (!error.statusCode) console.error("Leave link could not be made:", error.code || "error");
        add(error.code === "LINK_BUSY" ? "skipped" : "failed", error.statusCode ? error.message : "The link could not be made.");
      }
    }
    const count = (outcome) => rows.filter((row) => row.outcome === outcome).length;
    return { total: rows.length, sent: count("sent"), made: count("made"), skipped: count("skipped"), failed: count("failed"), rows };
  };

  const revoke = async (employeeId, actor, reason = "") => {
    const link = EMPLOYEE_ID.test(String(employeeId)) ? (await links().doc(employeeId).get()).data() : null;
    if (!link || link.revokedAt) throw failure(409, "There is no active leave link to revoke.");
    await links().doc(employeeId).set({ ...link, revokedAt: stamp() });
    await audit("link_revoked", employeeId, actor, { reason: String(reason).trim().slice(0, 500) });
    return status(employeeId);
  };

  const requestCode = async (token) => {
    const answer = { message: CODE_REQUESTED };
    if (!TOKEN.test(String(token))) return answer;
    const tokenHash = sha256(token);
    const found = await linkFor(tokenHash);
    if (!found) return answer;
    const code = newCode();
    const reference = challenges().doc(found.employee.id);
    const send = await database.runTransaction(async (transaction) => {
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
    if (!send) return answer;
    try {
      await mail.code({ to: found.employee.email, name: found.employee.name, code, minutes: CODE_MINUTES });
      await audit("code_sent", found.employee.id, "Employee link");
    } catch (error) {
      console.error("Leave code email failed:", error.code || "error");
      await audit("email_failed", found.employee.id, "Employee link");
    }
    return answer;
  };

  const verify = async (token, code) => {
    if (!TOKEN.test(String(token)) || !/^\d{6}$/.test(String(code))) throw badCode();
    const tokenHash = sha256(token);
    const found = await linkFor(tokenHash);
    if (!found) throw badCode();
    const reference = challenges().doc(found.employee.id);
    // The count is written in the same transaction that checks it, so tries sent together are all counted.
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
      await audit("code_failed", found.employee.id, "Employee link");
      throw badCode();
    }
    const session = randomBytes(32).toString("base64url");
    await sessions().doc(sha256(session)).set({ employeeId: found.employee.id, tokenHash, verifiedAt: stamp(), expiresAt: now() + SESSION_MINUTES * MINUTE });
    await audit("code_verified", found.employee.id, "Employee link");
    return { session, expiresInMinutes: SESSION_MINUTES };
  };

  // Checked on every request: revoking, regenerating or leaving ends the session at once.
  const who = async (session) => {
    if (!TOKEN.test(String(session))) throw noSession();
    const record = (await sessions().doc(sha256(session)).get()).data();
    if (!record || record.expiresAt <= now()) throw noSession();
    const found = await linkFor(record.tokenHash);
    if (!found || found.employee.id !== record.employeeId) throw noSession();
    return { employee: found.employee, verifiedAt: record.verifiedAt };
  };

  // Only the employee's own name and requests: no salary, payroll or other HR detail.
  const overview = async (session) => {
    const { employee } = await who(session);
    const requests = (await database.collection("leaveRequests").where("employeeId", "==", employee.id).get()).docs
      .map((doc) => doc.data())
      .sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)))
      .map(({ leaveNumber = "", type, startDate, endDate, days, status: state, reason = "", createdAt = "" }) => ({ leaveNumber, type, startDate, endDate, days, status: state, reason, createdAt }));
    return { name: employee.name || "", today: todayNow(), lastWorkingDate: lastDayOf(employee), types: LEAVE_TYPES, requests };
  };

  const submit = async (session, body = {}) => {
    const { employee, verifiedAt } = await who(session);
    const today = officialToday(new Date(now()));
    const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
    if (!isDate(body.startDate) || !isDate(body.endDate)) throw failure(400, "Choose the first and last day of leave.");
    if (body.endDate < body.startDate) throw failure(400, "The last day cannot be before the first day.");
    const lastDay = lastDayOf(employee);
    if (lastDay && (body.startDate > lastDay || body.endDate > lastDay)) throw failure(400, `Leave cannot be after your last working date (${lastDay}).`);
    if (body.startDate <= today) throw failure(400, "Leave is requested before the day it starts. Choose a later first day, or speak to HR.");
    if (!LEAVE_TYPES.some((type) => type.name === body.type)) throw failure(400, "Choose Personal Leave or Cultural holiday.");
    const reason = String(body.reason ?? "").trim();
    if (!reason || reason.length > 2000) throw failure(400, "Give a reason of up to 2,000 characters.");
    const request = await submitLeave({
      employeeId: employee.id, type: body.type, startDate: body.startDate, endDate: body.endDate, reason,
      verification: { method: "email link and one-time code", verifiedAt, submittedAt: stamp() },
    });
    await audit("request_submitted", employee.id, "Employee link", { requestId: request.id, reason });
    return { leaveNumber: request.leaveNumber, status: request.status };
  };

  return { status, list, createAll, create: (id, actor, origin) => issue(id, actor, origin, { regenerate: false }), regenerate: (id, actor, origin) => issue(id, actor, origin, { regenerate: true }), revoke, requestCode, verify, overview, submit };
}
