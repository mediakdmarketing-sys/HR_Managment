// Giving and removing HR access (Settings > Security). The new person chooses their own password from
// an emailed link, so nobody else ever knows it. Every active HR user is told, in the app and by email.
import { randomBytes } from "node:crypto";
import { employeeEmailIndexId, isActiveHrRecord, normalizeEmployeeEmail } from "../utils/employeeDirectory.js";
import { HR_PERMISSIONS } from "../utils/permissions.js";

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const newPassword = () => `${randomBytes(24).toString("base64url")}a7`;

export const createHrAccessService = ({ database, auth, mail, audit, deleteField, now = () => new Date().toISOString() }) => {
  const employees = () => database.collection("employees");
  const all = async () => (await employees().get()).docs.map((doc) => ({ ...doc.data(), id: doc.id }));
  const limited = (user) => Array.isArray(user?.permissions);

  // One notice each to every active HR user. A failed notice never undoes the change it reports.
  const tellHr = async ({ key, title, message, employeeId }) => {
    const hr = (await all()).filter(isActiveHrRecord);
    let emailFailed = 0;
    await Promise.all(hr.map(async (person) => {
      try {
        await database.collection("notifications").doc(`hr-access_${key}_${person.id}`).set({
          recipientEmployeeId: person.id, type: "hr_access", title, message, employeeId, isRead: false, createdAt: now(),
        });
      } catch (error) {
        console.error("HR access notification failed:", error.code || "error");
      }
      try {
        await mail.notice({ to: person.email, name: person.name, title, message });
      } catch (error) {
        emailFailed += 1;
        console.error("HR access notice email failed:", error.code || "error");
      }
    }));
    return emailFailed;
  };

  const list = async () => (await all())
    .filter((person) => person.role === "HR")
    .map((person) => ({
      id: person.id, name: person.name || "", email: person.email || "", status: person.status || "",
      hasLogin: Boolean(person.uid), awaitingFirstSignIn: person.hrFirstSignInNoticePending === true,
      permissions: limited(person) ? person.permissions : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // `base` is this app's own address, for the link in the email.
  const grant = async (body, actor, base) => {
    const name = String(body?.name || "").trim();
    const email = normalizeEmployeeEmail(body?.email);
    if (!name || name.length > 120) throw fail(400, "Enter the person's name.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw fail(400, "Enter a valid email address.");
    // null means full access; a list limits the account to those areas.
    const permissions = body?.permissions === null ? null : body?.permissions;
    if (permissions !== null && (!Array.isArray(permissions) || permissions.some((item) => !Object.hasOwn(HR_PERMISSIONS, item)))) {
      throw fail(400, "Choose what this person may do.");
    }
    if (limited(actor) && (permissions === null || permissions.some((item) => !actor.permissions.includes(item)))) {
      throw fail(403, "You can only give access that your own account has.");
    }
    if (!(await mail.ready()) || !base) throw fail(503, "Email is not set up, so the invitation cannot be sent. Nothing was changed.");

    const matches = (await all()).filter((person) => normalizeEmployeeEmail(person.email) === email);
    if (matches.length > 1) throw fail(409, "More than one employee record uses this email. Fix that first.");
    const record = matches[0];
    if (record && record.status !== "Active") throw fail(409, "This person's employee record is not active.");

    let account = await auth.getUserByEmail(email).catch((error) => {
      if (error.code === "auth/user-not-found") return null;
      throw error;
    });
    if (record?.role === "HR" && record.uid && account && !account.disabled && record.uid === account.uid) {
      throw fail(409, "This person already has HR access.");
    }
    if (account) {
      // Whoever made this sign-in may know its password (anyone can register an address), so it is
      // replaced and every session ended: only the emailed link gets in.
      await auth.updateUser(account.uid, { password: newPassword(), disabled: false, displayName: name });
      await auth.revokeRefreshTokens(account.uid);
    } else {
      account = await auth.createUser({ email, password: newPassword(), displayName: name });
    }

    const changes = { role: "HR", status: "Active", uid: account.uid, hrFirstSignInNoticePending: true, mustChangePassword: false };
    let id = record?.id;
    if (record) {
      await employees().doc(id).update({ ...changes, permissions: permissions === null ? deleteField() : permissions });
    } else {
      const reference = employees().doc();
      id = reference.id;
      await reference.set({ name, email, department: "Human Resources", countryCode: "LK", createdAt: now(), ...changes, ...(permissions === null ? {} : { permissions }) });
      await database.collection("employeeEmailIndexes").doc(employeeEmailIndexId(email)).set({ employeeId: id });
    }
    await audit({ action: "HR_ACCESS_GRANTED", employeeId: id, performedBy: actor.name || actor.email, details: { permissions: permissions ?? "full" } });

    let inviteSent = true;
    try {
      const code = new URL(await auth.generatePasswordResetLink(email)).searchParams.get("oobCode");
      await mail.invite({ to: email, name, link: `${base}/reset-password?mode=resetPassword&oobCode=${encodeURIComponent(code)}`, loginLink: `${base}/login` });
    } catch (error) {
      inviteSent = false;
      console.error("HR invitation email failed:", error.code || "error");
    }
    const emailFailed = await tellHr({
      key: `granted_${id}_${Date.now()}`, employeeId: id, title: "HR access given",
      message: `${actor.name || actor.email} gave HR access to ${record?.name || name} (${email}).`,
    });
    return { id, inviteSent, emailFailed };
  };

  const remove = async (id, actor) => {
    const reference = employees().doc(id);
    const snapshot = await reference.get();
    const person = snapshot.exists ? snapshot.data() : null;
    if (person?.role !== "HR") throw fail(404, "This person does not have HR access.");
    if (id === actor.id) throw fail(409, "You cannot remove your own access.");
    if (limited(actor) && !limited(person)) throw fail(403, "Your account cannot remove someone with full access.");

    // The role goes first: the server refuses them from this moment even if the next step fails.
    await reference.update({ role: "Employee", permissions: deleteField(), hrFirstSignInNoticePending: deleteField() });
    if (person.uid) {
      await auth.updateUser(person.uid, { disabled: true });
      await auth.revokeRefreshTokens(person.uid);
    }
    await audit({ action: "HR_ACCESS_REMOVED", employeeId: id, performedBy: actor.name || actor.email });
    const emailFailed = await tellHr({
      key: `removed_${id}_${Date.now()}`, employeeId: id, title: "HR access removed",
      message: `${actor.name || actor.email} removed HR access from ${person.name || person.email}.`,
    });
    return { id, emailFailed };
  };

  // Called at sign-in: tells HR the first time a newly added person gets in.
  const noticeFirstSignIn = async (person) => {
    if (person?.hrFirstSignInNoticePending !== true) return;
    await employees().doc(person.id).update({ hrFirstSignInNoticePending: deleteField() });
    await tellHr({
      key: `first-sign-in_${person.id}_${Date.now()}`, employeeId: person.id, title: "New HR user signed in",
      message: `${person.name || person.email} signed in for the first time with HR access.`,
    });
  };

  return { list, grant, remove, noticeFirstSignIn };
};
