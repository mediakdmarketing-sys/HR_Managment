// Who has HR access, and (for accounts allowed to manage it) adding and removing people.
import { useCallback, useEffect, useState } from "react";
import { UserRound } from "lucide-react";
import { getHrAccess, giveHrAccess, removeHrAccess } from "../../api/hrAccessApi";
import { errorMessage } from "../../utils/friendlyMessage";
import { isReauthRequired } from "../../utils/reauth";
import PasswordConfirmDialog from "../PasswordConfirmDialog";
import Button from "../ui/Button";
import { Loading } from "../ui/Loader";
import { Group, Row } from "./SettingsParts";

const EMPTY = { name: "", email: "", full: false, areas: [] };
const inputClass = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800";

export default function HrAccessSection() {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ text: "", bad: false });
  // The change waiting for the password to be typed again.
  const [waiting, setWaiting] = useState(null);

  const load = useCallback(() => getHrAccess()
    .then((response) => setData(response.data.data))
    .catch((error) => setMessage({ text: errorMessage(error, "The list could not be loaded."), bad: true })), []);
  useEffect(() => { load(); }, [load]);

  const run = async (action) => {
    setBusy(true);
    setMessage({ text: "", bad: false });
    try {
      const text = await action();
      setMessage({ text, bad: false });
      await load();
    } catch (error) {
      if (isReauthRequired(error)) setWaiting(() => action);
      else setMessage({ text: errorMessage(error, "The change could not be made."), bad: true });
    } finally {
      setBusy(false);
    }
  };

  const submit = (event) => {
    event.preventDefault();
    run(async () => {
      const { data: answer } = await giveHrAccess({ name: form.name, email: form.email, permissions: form.full ? null : form.areas });
      setForm(EMPTY);
      return answer.data.inviteSent
        ? "Access given. We emailed them a link to set their password."
        : "Access given, but the invitation email failed. Ask them to use “Forgot Password?” on the sign-in page.";
    });
  };

  const remove = (person) => {
    if (!window.confirm(`Remove HR access from ${person.name || person.email}? They are signed out and cannot sign in.`)) return;
    run(async () => {
      await removeHrAccess(person.id);
      return "Access removed.";
    });
  };

  const toggle = (key) => setForm((current) => ({ ...current, areas: current.areas.includes(key) ? current.areas.filter((item) => item !== key) : [...current.areas, key] }));

  return (
    <>
      <Group title="HR access">
        {!data && !message.text && <div className="p-4"><Loading /></div>}
        {data?.people.map((person) => (
          <Row
            key={person.id}
            icon={UserRound}
            title={person.name || person.email}
            description={`${person.email} · ${person.permissions ? "Limited access" : "Full access"}${!person.hasLogin ? " · No sign-in yet" : person.awaitingFirstSignIn ? " · Not signed in yet" : ""}${person.status !== "Active" ? ` · ${person.status}` : ""}`}
          >
            {data.canManage && person.id !== data.me && <Button variant="secondary" disabled={busy} onClick={() => remove(person)}>Remove</Button>}
          </Row>
        ))}
        {data && !data.canManage && <p className="px-4 py-3.5 text-xs text-slate-500">Your account cannot add or remove HR access.</p>}
        {data?.canManage && (
          <form onSubmit={submit} className="space-y-3 px-4 py-4" aria-label="Add HR access">
            <p className="text-sm font-semibold text-slate-800">Add HR access</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-slate-600">Name
                <input required maxLength={120} className={`mt-1 ${inputClass}`} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
              </label>
              <label className="text-xs font-semibold text-slate-600">Company email
                <input required type="email" maxLength={254} className={`mt-1 ${inputClass}`} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
              </label>
            </div>
            <fieldset className="space-y-2 text-sm text-slate-700">
              <legend className="mb-1 text-xs font-semibold text-slate-600">What may they do?</legend>
              {data.canGiveFullAccess && (
                <label className="flex items-center gap-2"><input type="checkbox" checked={form.full} onChange={(event) => setForm({ ...form, full: event.target.checked })} />Full access</label>
              )}
              {!form.full && data.areas.map((area) => (
                <label key={area.key} className="flex items-center gap-2"><input type="checkbox" checked={form.areas.includes(area.key)} onChange={() => toggle(area.key)} />{area.label[0].toUpperCase() + area.label.slice(1)}</label>
              ))}
              {!form.full && <p className="text-xs text-slate-500">With nothing ticked they can use the everyday HR pages only.</p>}
            </fieldset>
            <Button type="submit" disabled={busy}>{busy ? "Please wait…" : "Give access"}</Button>
          </form>
        )}
        {message.text && <p role={message.bad ? "alert" : "status"} className={`alert m-3 ${message.bad ? "alert-error" : "alert-success"}`}>{message.text}</p>}
      </Group>
      {waiting && (
        <PasswordConfirmDialog
          description="Changing who has HR access needs your password."
          onClose={() => setWaiting(null)}
          onConfirmed={async () => { const action = waiting; setWaiting(null); await run(action); }}
        />
      )}
    </>
  );
}
