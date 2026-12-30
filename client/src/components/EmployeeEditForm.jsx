import { EmployeePhotoEditor } from "./EmployeePhotoField";
import { useEffect, useState } from "react";
import { Loader2, LockKeyhole } from "lucide-react";
import { toast } from "../utils/toast";
import {
  getAccountNumber,
  getEmployeeOptions,
  getUserById,
  updateUser,
} from "../api/userApi";
import PasswordConfirmDialog from "./PasswordConfirmDialog";
import {
  EMPLOYMENT_COUNTRIES,
  OTHER_BANK,
  bankOptions,
  isEmployeeBankDetailsComplete,
} from "../utils/bank";
import { isReauthRequired } from "../utils/reauth";
import { Loading } from "./ui/Loader";
import LoadError from "./ui/LoadError";
import { canonicalDepartment, departmentOptions } from "../utils/departments";
import JoiningDateSourceFields from "./JoiningDateSourceFields";
import { emptySource, validateJoiningDateSource } from "../utils/joiningDateSource";
import { userToday } from "../utils/userTime.js";

// Which dropdown option a saved bank name belongs to; unknown names are "Others".
const bankChoiceFor = (bankName, banks) => (!bankName ? "" : banks.includes(bankName) ? bankName : OTHER_BANK);

// Optional details used to pre-fill offer and service letters.
const letterFields = [
  ["title", "Title", "select"],
  ["designation", "Designation", "text"],
  ["nationalId", "National ID card no.", "text"],
  ["joiningDate", "Joining date", "date"],
  ["lastWorkingDate", "Last working day", "date"],
  ["address", "Address", "textarea"],
  ["city", "City", "text"],
  ["country", "Country", "text"],
];
const TITLES = ["Mr.", "Ms.", "Mrs.", "Miss", "Dr."];

const editableFields = [
  ["name", "Name", "text"],
  ["email", "Company Email", "email"],
  ["personalEmail", "Personal email", "email"],
  ["phone", "Phone number", "tel"],
  ["dateOfBirth", "Date of birth", "date"],
];
// Existing employees may not have these yet, so they are not required.
const optionalFields = ["personalEmail", "phone", "dateOfBirth"];

// The employee edit form, used in the Edit popup on Employee Management and on the edit page.
export default function EmployeeEditForm({ id, onSaved, onCancel }) {
  const [form, setForm] = useState(null);
  const [options, setOptions] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [bankChoice, setBankChoice] = useState("");
  // The account number stays masked until HR re-enters their password.
  const [accountUnlocked, setAccountUnlocked] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [confirmFor, setConfirmFor] = useState(null);
  // A changed, set or cleared joining date needs its source (3A.2); an unchanged one does not.
  const [originalJoiningDate, setOriginalJoiningDate] = useState("");
  const [joiningSource, setJoiningSource] = useState(emptySource());
  const [showSourceErrors, setShowSourceErrors] = useState(false);
  const joiningDateChanged = Boolean(form) && String(form.joiningDate ?? "") !== originalJoiningDate;

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    Promise.all([getUserById(id), getEmployeeOptions()])
      .then(([employeeResponse, optionsResponse]) => {
        setForm(employeeResponse.data.data);
        setOriginalJoiningDate(String(employeeResponse.data.data.joiningDate ?? ""));
        setBankChoice(bankChoiceFor(
          employeeResponse.data.data.bankName,
          bankOptions(
            employeeResponse.data.data.countryCode,
            optionsResponse.data.data.banksByCountry?.[employeeResponse.data.data.countryCode],
          ),
        ));
        setOptions(optionsResponse.data.data);
      })
      .catch((requestError) =>
        setError(requestError.response?.data?.message || "Unable to load employee."),
      );
  }, [id, attempt]);

  const updateField = (event) => {
    const { name, value, type } = event.target;
    if (name === "countryCode") {
      const country = options?.countries?.find((item) => item.code === value)
        || EMPLOYMENT_COUNTRIES.find((item) => item.code === value);
      const nextBanks = bankOptions(
        value,
        options?.banksByCountry?.[value],
      );
      setBankChoice(bankChoiceFor(form?.bankName || "", nextBanks));
      setForm((current) => ({
        ...current,
        countryCode: value,
        countryOfEmployment: country?.name || "",
        ifscCode: value === "IN" ? current.ifscCode || "" : "",
      }));
      return;
    }
    setForm((current) => ({
      ...current,
      [name]: type === "number" ? (value === "" ? "" : Number(value)) : value,
    }));
  };

  const chooseBank = (event) => {
    const choice = event.target.value;
    setBankChoice(choice);
    // "Others" starts empty so HR types the bank name; a listed bank is saved as-is.
    setForm((current) => ({
      ...current,
      bankName: choice === OTHER_BANK
        ? (banks.includes(current.bankName) ? "" : current.bankName || "")
        : choice,
    }));
  };

  const banks = bankOptions(
    form?.countryCode,
    options?.banksByCountry?.[form?.countryCode],
  );

  // A stored department that differs from a listed one only by capital letters or spacing ("seo",
  // "web  development") is shown as that listed department. The stored value itself is not touched
  // unless HR picks a department, so saving without changing it keeps it exactly as it was.
  const shownDepartment = canonicalDepartment(form?.department, options?.departments || []) ?? form?.department ?? "";

  const selectFields = {
    // The same list the Add form offers ("Employee" plus the roles in use), and the employee's own role (QA B-18).
    role: ["Role", [...new Set(["Employee", ...(options?.roles || []), form?.role].filter(Boolean))]],
    // The standard departments, then ones already in use, and the employee's own value so an older
    // department is shown (and kept) rather than blanked.
    department: ["Department", departmentOptions([...(options?.departments || []), form?.department])],
    status: ["Status", options?.statuses || []],
    assignedTeamLead: [
      "Assigned team lead",
      ["Not assigned", ...(options?.assignedTeamLeads || [])],
    ],
  };

  const loadAccountNumber = async () => {
    const response = await getAccountNumber(id);
    setForm((current) => ({ ...current, accountNumber: response.data.data.accountNumber }));
    setAccountUnlocked(true);
  };

  const unlockAccountNumber = async () => {
    setIsUnlocking(true);
    try {
      await loadAccountNumber();
    } catch (requestError) {
      if (isReauthRequired(requestError)) setConfirmFor("unlock");
      else setError(requestError.response?.data?.message || "Unable to load the account number.");
    } finally {
      setIsUnlocking(false);
    }
  };

  const submit = async () => {
    setSaving(true);
    setError("");
    const payload = { ...form };
    delete payload.id;
    delete payload.createdAt;
    delete payload.accountNumberMasked;
    delete payload.uid;
    delete payload.isAuthenticationLinked;
    // A typed name that matches a listed bank (ignoring case) is saved with the listed spelling.
    const typedBank = String(payload.bankName || "").trim().toLowerCase();
    payload.bankName = banks.find((bank) => bank.toLowerCase() === typedBank) || payload.bankName;
    // Only send the account number when it was unlocked (and so possibly changed).
    if (!accountUnlocked) delete payload.accountNumber;
    // The joining date's source travels with the change (and only with a change).
    if (joiningDateChanged) {
      const checked = validateJoiningDateSource(joiningSource, { mode: "edit" });
      if (!checked.ok) {
        setShowSourceErrors(true);
        setError(checked.error);
        setSaving(false);
        return;
      }
      payload.joiningDateSource = checked.value;
    }

    try {
      await updateUser(id, payload);
      toast.success("Employee updated successfully", { theme: "dark" });
      onSaved?.();
    } catch (requestError) {
      // The password confirmation is only valid for a few minutes; ask again, then retry.
      if (isReauthRequired(requestError)) setConfirmFor("save");
      else setError(requestError.response?.data?.message || "Unable to update employee.");
    } finally {
      setSaving(false);
    }
  };

  const save = (event) => {
    event.preventDefault();
    if (!saving) submit();
  };

  return (
    <>
          {error && form && <p role="alert" className="alert alert-error mb-4">{error}</p>}
          {error && !form && <LoadError message={error} onRetry={() => { setError(""); setAttempt((count) => count + 1); }} />}
          {form ? (
            <div className="@container">
            <form onSubmit={save} className="grid gap-5 sm:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4" aria-label="Edit employee">
              <div className="col-span-full">
                <EmployeePhotoEditor employeeId={id} name={form.name} />
              </div>
              {[
                ...editableFields.slice(0, 2),
                ["role", ...selectFields.role, "select"],
                ["department", ...selectFields.department, "select"],
                ["status", ...selectFields.status, "select"],
                ["assignedTeamLead", ...selectFields.assignedTeamLead, "select"],
                ...editableFields.slice(2),
              ].map(([key, label, type, inputType]) => (
                <label key={key} className="text-sm font-semibold text-slate-700">
                  {label}
                  {inputType === "select" ? (
                    <select
                      required
                      name={key}
                      value={key === "department" ? shownDepartment : form[key] ?? ""}
                      onChange={updateField}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                    >
                      <option value="">Select {label.toLowerCase()}</option>
                      {type.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      required={!optionalFields.includes(key)}
                      max={key === "dateOfBirth" ? userToday() : undefined}
                      placeholder={key === "phone" ? "+94 77 123 4567" : undefined}
                      name={key}
                      type={type}
                      value={form[key] ?? ""}
                      onChange={updateField}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                    />
                  )}
                </label>
              ))}
              <div className="border-t border-slate-200 pt-5 col-span-full">
                <h2 className="text-lg font-bold text-slate-800">Letter details</h2>
                <p className="mt-1 text-sm text-slate-500">Optional. Used to pre-fill offer and service letters.</p>
              </div>
              {letterFields.map(([key, label, type]) => (
                <label key={key} className={`text-sm font-semibold text-slate-700 ${type === "textarea" ? "col-span-full" : ""}`}>
                  {label}
                  {type === "select" ? (
                    <select
                      name={key}
                      value={form[key] ?? ""}
                      onChange={updateField}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                    >
                      <option value="">Not set</option>
                      {TITLES.map((option) => (
                        <option key={option}>{option}</option>
                      ))}
                    </select>
                  ) : type === "textarea" ? (
                    <textarea
                      name={key}
                      rows={3}
                      value={form[key] ?? ""}
                      onChange={updateField}
                      placeholder="Street, city, country (one line per row)"
                      className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                    />
                  ) : (
                    <input
                      name={key}
                      type={type}
                      value={form[key] ?? ""}
                      onChange={updateField}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                    />
                  )}
                </label>
              ))}
              {joiningDateChanged && (
                <JoiningDateSourceFields
                  mode="edit"
                  value={joiningSource}
                  onChange={setJoiningSource}
                  showErrors={showSourceErrors}
                  title={form.joiningDate ? "Source of the new joining date" : "Source for clearing the joining date"}
                  note="The joining date is changing. Name the document it comes from and say why; the change is recorded with who made it and when."
                />
              )}
              <label className="text-sm font-semibold text-slate-700">
                {form.countryCode === "IN" ? "PIN code" : "Postal code"}
                <input
                  inputMode="numeric"
                  maxLength={form.countryCode === "IN" ? 6 : 12}
                  name={form.countryCode === "IN" ? "pinCode" : "postalCode"}
                  value={form.countryCode === "IN" ? form.pinCode ?? "" : form.postalCode ?? ""}
                  onChange={updateField}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                />
              </label>
              {/* Personal email, phone number and date of birth are in the main list above: one field each (QA B-5). */}
              <div className="border-t border-slate-200 pt-5 col-span-full">
                <h2 className="text-lg font-bold text-slate-800">Bank details</h2>
                <p className="mt-1 text-sm text-slate-500">Bank information is stored separately from salary currency and payroll settings.</p>
                {!isEmployeeBankDetailsComplete(form) && (
                  <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                    Bank details are incomplete. Complete the required fields for this employee's country.
                  </p>
                )}
              </div>
              <label className="text-sm font-semibold text-slate-700">
                Country of employment
                <select
                  name="countryCode"
                  value={form.countryCode || ""}
                  onChange={updateField}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                >
                  <option value="">Not set</option>
                  {(options?.countries || EMPLOYMENT_COUNTRIES).map((country) => (
                    <option key={country.code} value={country.code}>{country.name}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm font-semibold text-slate-700">
                Bank name
                <select
                  value={bankChoice}
                  onChange={chooseBank}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                >
                  <option value="">Not set</option>
                  {[...banks, OTHER_BANK].map((bank) => (
                    <option key={bank}>{bank}</option>
                  ))}
                </select>
              </label>
              {bankChoice === OTHER_BANK && (
                <label className="text-sm font-semibold text-slate-700">
                  Other bank name
                  <input
                    required
                    autoFocus
                    name="bankName"
                    maxLength={80}
                    value={form.bankName ?? ""}
                    onChange={updateField}
                    placeholder="Enter the bank name"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                  />
                </label>
              )}
              <label className="text-sm font-semibold text-slate-700">
                Account holder name
                <input
                  maxLength={120}
                  name="accountHolderName"
                  value={form.accountHolderName ?? ""}
                  onChange={updateField}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                />
              </label>
              <label className="text-sm font-semibold text-slate-700">
                Bank branch
                <input
                  maxLength={100}
                  name="bankBranch"
                  value={form.bankBranch ?? ""}
                  onChange={updateField}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                />
              </label>
              <label className="text-sm font-semibold text-slate-700">
                Bank code
                <input
                  maxLength={20}
                  name="bankCode"
                  value={form.bankCode ?? ""}
                  onChange={updateField}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                />
              </label>
              <label className="text-sm font-semibold text-slate-700">
                Branch code
                <input
                  maxLength={20}
                  name="bankBranchCode"
                  value={form.bankBranchCode ?? ""}
                  onChange={updateField}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                />
              </label>
              <label className="text-sm font-semibold text-slate-700">
                MICR code
                <input
                  maxLength={20}
                  name="micrCode"
                  value={form.micrCode ?? ""}
                  onChange={updateField}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                />
              </label>
              {form.countryCode === "IN" && (
                <label className="text-sm font-semibold text-slate-700">
                  IFSC code
                  <input
                    maxLength={11}
                    name="ifscCode"
                    value={form.ifscCode ?? ""}
                    onChange={updateField}
                    placeholder="e.g. HDFC0001234"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                  />
                </label>
              )}
              <div className={`text-sm font-semibold text-slate-700 ${bankChoice === OTHER_BANK ? "col-span-full" : ""}`}>
                <label htmlFor="accountNumber">Account number</label>
                {accountUnlocked ? (
                  <input
                    id="accountNumber"
                    name="accountNumber"
                    inputMode="numeric"
                    autoComplete="off"
                    pattern="[0-9 \-]{6,24}"
                    title="6 to 20 digits"
                    value={form.accountNumber ?? ""}
                    onChange={updateField}
                    placeholder="e.g. 1234567890"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal tracking-wide outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
                  />
                ) : (
                  <div className="mt-1 flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2">
                    <span className="font-mono font-normal tracking-wider text-slate-600">
                      {form.accountNumberMasked || "Not set"}
                    </span>
                    <button
                      id="accountNumber"
                      type="button"
                      onClick={unlockAccountNumber}
                      disabled={isUnlocking}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-teal-700 transition hover:bg-teal-50"
                    >
                      {isUnlocking ? <Loader2 className="animate-spin" size={14} /> : <LockKeyhole size={14} />}
                      {form.accountNumberMasked ? "Unlock to edit" : "Unlock to add"}
                    </button>
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-3 col-span-full">
                <button type="button" data-dismiss onClick={onCancel} disabled={saving} className="rounded-xl px-5 py-3 font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50">
                  Cancel
                </button>
                <button disabled={saving} type="submit" className="rounded-xl bg-teal-700 px-5 py-3 font-semibold text-white hover:bg-teal-800 disabled:opacity-50">
                  {saving ? "Saving..." : "Save changes"}
                </button>
              </div>
            </form>
            </div>
          ) : !error ? (
            <Loading variant="rows" label="Loading employee…" />
          ) : null}
      {confirmFor && (
        <PasswordConfirmDialog
          description={
            confirmFor === "save"
              ? "Your password confirmation has expired. Re-enter it to save the account number."
              : "Re-enter your password to view and edit this account number."
          }
          onClose={() => setConfirmFor(null)}
          onConfirmed={async () => {
            const action = confirmFor;
            setConfirmFor(null);
            if (action === "save") await submit();
            else await loadAccountNumber();
          }}
        />
      )}
    </>
  );
}
