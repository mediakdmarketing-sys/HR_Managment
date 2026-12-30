// The mail accounts: the main one and further ones. Which one automatic recruitment email is sent
// from, each one's incoming server, and which HR users may open its mailbox.
// Passwords are only ever sent to the server; it never sends one back.
import { useCallback, useEffect, useState } from "react";
import { AtSign, Plus } from "lucide-react";
import {
  activateSendingAccount,
  addSendingAccount,
  getSendingAccounts,
  removeSendingAccount,
  startMicrosoftSignIn,
  testSendingAccount,
  updateSendingAccount,
} from "../api/recruitmentApi";
import { getMailboxUsers } from "../api/mailboxApi";
import { getUser } from "../utils/auth";
import { confirmAction } from "../utils/confirm";
import { toast } from "../utils/toast";
import Button from "./ui/Button";
import { Loading } from "./ui/Loader";

const BLANK = { label: "", senderName: "", companyName: "", user: "", password: "", host: "smtp.gmail.com", port: 465, secure: true, imapHost: "imap.gmail.com", imapPort: 993, imapSecure: true };
const messageOf = (error, fallback) => error.response?.data?.message || fallback;
const fieldClass = "mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal text-slate-800 outline-none focus:border-teal-500";

const AccountForm = ({ account, users, canAssign, microsoftAvailable, busy, onSave, onCancel }) => {
  const [draft, setDraft] = useState(() => (account
    ? {
      auth: account.auth || "password", label: account.label, senderName: account.senderName || "", companyName: account.companyName || "", user: account.user, password: "", host: account.host, port: account.port, secure: account.secure,
      imapHost: account.imapHost || "", imapPort: account.imapPort || 993, imapSecure: account.imapSecure !== false, userIds: account.userIds || [],
    }
    : { ...BLANK, auth: "password", userIds: canAssign && getUser()?.id ? [getUser().id] : [] }));
  const microsoft = draft.auth === "microsoft";
  const allow = (id) => (event) => setDraft((current) => ({
    ...current, userIds: event.target.checked ? [...current.userIds, id] : current.userIds.filter((item) => item !== id),
  }));
  const set = (key) => (event) => setDraft((current) => ({ ...current, [key]: event.target.type === "checkbox" ? event.target.checked : event.target.value }));
  const submit = (event) => {
    event.preventDefault();
    // Who may open the mailbox is sent only by someone allowed to change it.
    const { userIds, ...details } = draft;
    const access = canAssign ? { userIds } : {};
    // Microsoft 365 has fixed servers and no password: the server fills them in.
    if (microsoft) return onSave({ auth: "microsoft", label: draft.label, senderName: draft.senderName, companyName: draft.companyName, user: draft.user, ...access });
    return onSave({ ...details, ...access, port: Number(draft.port), imapPort: Number(draft.imapPort) });
  };

  return (
    <form onSubmit={submit} data-testid="sending-account-form" className="space-y-3 rounded-xl border border-slate-200 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {(microsoftAvailable || microsoft) && (
          <label className="block text-xs font-semibold text-slate-600 sm:col-span-2">Sign-in method
            <select value={draft.auth} onChange={set("auth")} className={fieldClass}>
              <option value="password">Password (most providers)</option>
              <option value="microsoft">Microsoft 365 sign-in</option>
            </select>
          </label>
        )}
        <label className="block text-xs font-semibold text-slate-600">Account name
          <input required maxLength={60} value={draft.label} onChange={set("label")} placeholder="e.g. Careers mailbox" className={fieldClass} />
        </label>
        <label className="block text-xs font-semibold text-slate-600">Account email address
          <input required type="email" autoComplete="off" value={draft.user} onChange={set("user")} className={fieldClass} />
        </label>
        <label className="block text-xs font-semibold text-slate-600">Sender name (shown in the From line)
          <input maxLength={80} value={draft.senderName} onChange={set("senderName")} placeholder="Blank = KD Marketing Group HR" className={fieldClass} />
        </label>
        <label className="block text-xs font-semibold text-slate-600">Company name (signs standard emails from this mailbox)
          <input maxLength={120} value={draft.companyName} onChange={set("companyName")} placeholder="Blank = the company on Letter Templates" className={fieldClass} />
        </label>
        {!microsoft && (<>
        <label className="block text-xs font-semibold text-slate-600">App password
          <input type="password" autoComplete="new-password" required={!account} value={draft.password} onChange={set("password")}
            placeholder={account ? "Leave blank to keep the saved one" : "Password for this mailbox"} className={fieldClass} />
        </label>
        <label className="block text-xs font-semibold text-slate-600">Outgoing (SMTP) server
          <input required value={draft.host} onChange={set("host")} className={fieldClass} />
        </label>
        <label className="block text-xs font-semibold text-slate-600">Outgoing server port
          <input required type="number" min={1} max={65535} value={draft.port} onChange={set("port")} className={fieldClass} />
        </label>
        <label className="flex items-center gap-2 self-end pb-2 text-xs text-slate-600">
          <input type="checkbox" checked={draft.secure} onChange={set("secure")} className="h-4 w-4 accent-teal-700" />
          SSL / TLS (port 465). Untick for STARTTLS (port 587).
        </label>
        <label className="block text-xs font-semibold text-slate-600">Incoming (IMAP) server
          <input value={draft.imapHost} onChange={set("imapHost")} placeholder="Leave blank to send only" className={fieldClass} />
        </label>
        <label className="block text-xs font-semibold text-slate-600">Incoming server port
          <input type="number" min={1} max={65535} value={draft.imapPort} onChange={set("imapPort")} className={fieldClass} />
        </label>
        <label className="flex items-center gap-2 self-end pb-2 text-xs text-slate-600">
          <input type="checkbox" checked={draft.imapSecure} onChange={set("imapSecure")} className="h-4 w-4 accent-teal-700" />
          SSL / TLS for incoming mail (port 993)
        </label>
        </>)}
      </div>
      {microsoft && <p className="text-xs text-slate-500">No password is needed. Save the account, then press "Connect Microsoft 365" and sign in as this address.</p>}
      {!canAssign && <p className="text-xs text-slate-500">A mailbox administrator chooses who may open this mailbox.</p>}
      {canAssign && users.length > 0 && (
        <fieldset className="rounded-xl border border-slate-200 p-3">
          <legend className="px-1 text-xs font-semibold text-slate-600">Who may open this mailbox</legend>
          <div className="flex flex-wrap gap-3">
            {users.map((user) => (
              <label key={user.id} className="flex items-center gap-1.5 text-xs text-slate-700">
                <input type="checkbox" checked={draft.userIds.includes(user.id)} onChange={allow(user.id)} className="h-4 w-4 accent-teal-700" />
                {user.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button type="submit" size="sm" disabled={busy}>{account ? "Save account" : "Add account"}</Button>
      </div>
    </form>
  );
};

const SendingAccounts = ({ refreshKey = 0 }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // null: no form; "new": adding; otherwise the id being edited.
  const [editing, setEditing] = useState(null);
  const [users, setUsers] = useState([]);

  useEffect(() => {
    getMailboxUsers()
      .then((response) => setUsers(Array.isArray(response.data?.data) ? response.data.data.filter((user) => user?.id) : []))
      .catch(() => setUsers([]));
  }, []);

  const load = useCallback(() => getSendingAccounts()
    .then((response) => {
      if (!Array.isArray(response.data.data?.accounts)) return setError("The sending accounts could not be loaded.");
      setData(response.data.data);
      return setError("");
    })
    .catch((requestError) => setError(messageOf(requestError, "The sending accounts could not be loaded."))), []);

  useEffect(() => { load(); }, [load, refreshKey]);

  // Runs one change and shows the server's answer. Returns true when it worked.
  const run = async (request, fallback) => {
    setBusy(true);
    try {
      const response = await request();
      if (response.data.data?.accounts) setData(response.data.data);
      // Sending working but incoming failing is a warning, not a success and not a failure.
      if (response.data.data?.incoming?.ok === false) toast.warn(response.data.message);
      else toast.success(response.data.message);
      return true;
    } catch (requestError) {
      toast.error(messageOf(requestError, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async (values) => {
    const ok = await run(
      () => (editing === "new" ? addSendingAccount(values) : updateSendingAccount(editing, values)),
      "The account could not be saved.",
    );
    if (ok) setEditing(null);
  };

  const use = async (account) => {
    const agreed = await confirmAction(
      `Invitations, reminders, replies and bulk emails will be sent from ${account.user}. The account is signed in to first; nothing changes if that fails.`,
      { title: `Send from "${account.label}"?`, confirmLabel: "Use this account" },
    );
    if (agreed) await run(() => activateSendingAccount(account.id), "The account could not be selected.");
  };

  // Leaves the app for Microsoft's sign-in page, which returns to /oauth/microsoft.
  const connect = async (account) => {
    setBusy(true);
    try {
      const response = await startMicrosoftSignIn(account.id);
      window.location.assign(response.data.data.url);
    } catch (requestError) {
      toast.error(messageOf(requestError, "The Microsoft sign-in could not be started."));
      setBusy(false);
    }
  };
  const ready = (account) => (account.auth === "microsoft" ? account.connected : account.passwordReadable);

  const remove = async (account) => {
    const agreed = await confirmAction(
      `${account.user} and its saved password are removed from this system. Emails already sent are not affected.`,
      { title: `Remove "${account.label}"?`, confirmLabel: "Remove account", tone: "danger" },
    );
    if (agreed) await run(() => removeSendingAccount(account.id), "The account could not be removed.");
  };

  return (
    <section aria-label="Sending accounts" className="rounded-2xl border border-slate-200/70 bg-white p-6 shadow-sm">
      <div className="mb-4 flex items-start gap-2.5 border-b border-slate-100 pb-3">
        <AtSign className="h-5 w-5 shrink-0 text-teal-700" aria-hidden="true" />
        <div>
          <h3 className="text-base font-bold text-slate-800">Sending accounts</h3>
          <p className="text-xs leading-5 text-slate-500">Each account can also receive: open it under Recruitment → Mailboxes.</p>
          <p className="text-xs leading-5 text-slate-500">
            Automatic recruitment email is sent from the account in use, and replies to it arrive in the main recruitment inbox. Password-reset email is not affected.
          </p>
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {!data && !error && <Loading label="Loading accounts…" />}

      {data && (
        <div className="space-y-3">
          {data.accounts.map((account) => (
            <div key={account.id} data-testid="sending-account" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">
                  {account.label}
                  {account.active && <span className="chip-green rounded-full px-2.5 py-0.5 text-[11px] font-semibold">In use</span>}
                </p>
                <p className="break-all text-xs text-slate-500">{account.user || "No address saved"}{account.host ? ` · ${account.host}:${account.port}` : ""}</p>
                {account.auth === "microsoft" && (
                  <p className="text-xs text-slate-500">{account.connected ? "Connected to Microsoft 365" : "Not connected to Microsoft 365 yet"}</p>
                )}
                {account.auth !== "microsoft" && !account.passwordReadable && (
                  <p className="text-xs text-red-600">
                    {account.main ? "No password saved yet. Set it under outgoing email below." : "The saved password cannot be read. Edit the account and enter it again."}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {account.auth === "microsoft" && data.microsoftAvailable && data.canAssignUsers !== false && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => connect(account)}>{account.connected ? "Reconnect Microsoft 365" : "Connect Microsoft 365"}</Button>
                )}
                {!account.active && <Button size="sm" disabled={busy || !ready(account)} onClick={() => use(account)}>Use this account</Button>}
                <Button size="sm" variant="secondary" disabled={busy || !ready(account)}
                  onClick={() => run(() => testSendingAccount(account.id), "The account could not be tested.")}>Test</Button>
                {!account.main && <Button size="sm" variant="secondary" disabled={busy} onClick={() => setEditing(account.id)}>Edit</Button>}
                {!account.main && !account.active && <Button size="sm" variant="secondary" disabled={busy} onClick={() => remove(account)}>Remove</Button>}
              </div>
            </div>
          ))}

          {editing && (
            <AccountForm key={editing} account={data.accounts.find((account) => account.id === editing)} users={users} canAssign={data.canAssignUsers !== false} microsoftAvailable={data.microsoftAvailable === true} busy={busy} onSave={save} onCancel={() => setEditing(null)} />
          )}
          {!editing && data.accounts.length < data.maxAccounts && (
            <Button size="sm" variant="secondary" onClick={() => setEditing("new")}><Plus size={14} aria-hidden="true" /> Add account</Button>
          )}
        </div>
      )}
    </section>
  );
};

export default SendingAccounts;
