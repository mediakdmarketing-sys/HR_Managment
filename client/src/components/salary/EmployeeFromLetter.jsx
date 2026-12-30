// HR reviews what the letter says about the employee beside what the record holds, ticks what to save and
// gives a reason. Nothing is ticked for a value that already exists, and replacing one is confirmed first.
import { useState } from "react";
import { updateUser } from "../../api/userApi";
import { confirmAction } from "../../utils/confirm";
import { employeeFields } from "../../utils/offerLetter";
import { fieldClassName } from "../attendance/shared";

export default function EmployeeFromLetter({ employee, document, conflicts, onSaved }) {
  const [chosen, setChosen] = useState({});
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState({ error: "", done: "" });
  const [busy, setBusy] = useState(false);
  if (!employee) return null;
  const fields = employeeFields(document, employee, conflicts);
  if (!fields.length) return null;
  // A letter addressed to somebody else never writes to this employee.
  const blocked = document.nameCheck === "differs";
  const isChosen = (item) => !item.same && (chosen[item.field] ?? !item.current);
  const selected = blocked ? [] : fields.filter(isChosen);
  const datesChosen = selected.some((item) => item.field === "joiningDate");

  const save = async () => {
    const replaced = selected.filter((item) => item.differs);
    if (replaced.length && !(await confirmAction(
      replaced.map((item) => `${item.label}: "${item.current}" becomes "${item.found}".`).join(" "),
      { title: "Replace existing employee details?", confirmLabel: "Replace" },
    ))) return;
    setBusy(true); setMessage({ error: "", done: "" });
    try {
      const values = Object.fromEntries(selected.map((item) => [item.field, item.found]));
      const payload = { ...values };
      if (datesChosen) {
        payload.joiningDateSource = {
          type: document.category === "Employment Contract" ? "employment_contract" : "offer_letter",
          reference: (document.facts.reference || document.fileName).slice(0, 200),
          documentDate: document.facts.issueDate, signedOn: document.facts.signedOn || "", reason: reason.trim(),
        };
      }
      await updateUser(employee.id, payload);
      setChosen({});
      setMessage({ error: "", done: "Saved to the employee record." });
      onSaved?.(values);
    } catch (error) {
      setMessage({ error: error.response?.data?.message || "The employee details could not be saved.", done: "" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl bg-slate-50 p-3" data-testid="letter-employee">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Employee details to review</p>
      <ul className="mt-1 space-y-1">
        {fields.map((item) => (
          <li key={item.field}>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={isChosen(item)} disabled={item.same || blocked} onChange={(event) => setChosen((value) => ({ ...value, [item.field]: event.target.checked }))} />
              <span>{item.label}: <strong>{item.found}</strong>
                <span className="text-xs text-slate-500">{item.same ? " · already saved" : item.current ? ` · record has "${item.current}"` : " · record is empty"}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {blocked && <p className="mt-2 text-xs font-medium text-red-700">The letter is addressed to someone else, so nothing from it can be saved here.</p>}
      {datesChosen && (
        <label className="mt-2 block text-xs font-semibold text-slate-600">Reason for setting the joining date (at least 10 characters)
          <input type="text" className={fieldClassName} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
        </label>
      )}
      <button type="button" disabled={busy || !selected.length || (datesChosen && reason.trim().length < 10)} onClick={save} className="mt-2 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Save ticked details to the employee</button>
      {message.error && <p role="alert" className="mt-1 text-xs font-medium text-red-700">{message.error}</p>}
      {message.done && <p role="status" className="mt-1 text-xs font-medium text-emerald-700">{message.done}</p>}
    </div>
  );
}
